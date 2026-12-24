/**
 * 世界引擎（V1）：地图、位置、行动值、回合。
 *
 * 纯文件状态，不依赖宿主：
 *   <world>/map.json        地点与道路
 *   <world>/presence.json   谁在哪
 *   <world>/turns/<id>.json 当天的回合（AP、位置、slotKey、开合）
 *   <world>/shops.json      米价、库存、邮票价
 *   <world>/settings.json   每回合 AP、每天零花、每天吃几袋
 *   <world>/ledger.jsonl    账（永不删）
 *   <world>/events.jsonl    事件（可压缩）
 *   <world>/applied.jsonl   幂等账：started / done / failed / indeterminate
 *   <home>/status.json      { rice, money, stamps, lastSettle }
 *   <home>/inbox.jsonl      收到的话与信
 *
 * 模型只提交动作，规则和数据都在这里。
 */
import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { appendLine, compactJsonl, readJson, readJsonl, writeJson, writeTextAtomic } from './io.mjs';
// T11.5：这个世界的路径形状从 layout 推导一次（见 worldPathsFromDir），不在这里拼
import { worldPathsFromDir, rosterFile } from '../plugin/lib/layout.mjs';
import { addPromise, closePromise, openPromises, sweepPromises } from './promises.mjs';
import { addToBag, bagSummary, canAddToBag, loadWorldItems, normalizeInventory, takeFromBag } from '../plugin/lib/items.mjs';

const DEFAULT_AP = 10;
const DEFAULT_RICE_PRICE = 5;
const DEFAULT_STAMP_PRICE = 2;
const DEFAULT_ALLOWANCE = 50;
/** 房租（元/天，T2.4）。按「当日钟数 ÷ 计划钟数」折算后收。 */
const DEFAULT_RENT_PER_DAY = 3;
const MAX_QTY = 5;

/**
 * 经济参数的缺省值（T16 / D-50）。
 *
 * **唯一真相是 `<world>/settings.json` 的 `economy` 段**；`shops.json` 只留库存与商品目录，
 * 它的 `price` 退化成 `economy` 的投影（见 `resolveEconomy`）。这里只是「什么都没配」时的兜底。
 *
 * `allowance` 从 10 提到 50 是二阶**唯一有意的破坏性变更**（二阶 §7.2）：
 * 一天三拍吃 3 袋米要 15 元、房租 3 元，原来的 10 元零花连饭钱都不够，
 * 每天净亏 8 元——那不是经济，是慢性破产。
 */
export const ECONOMY_DEFAULTS = Object.freeze({
    allowance: DEFAULT_ALLOWANCE,
    ricePrice: DEFAULT_RICE_PRICE,
    stampPrice: DEFAULT_STAMP_PRICE,
    rentPerDay: DEFAULT_RENT_PER_DAY,
    mealsPerTurn: 1,
    ap: DEFAULT_AP,
    riceStock: 30,
    stampStock: 50,
});

/** 每个经济字段的取值范围（`clampEconomy` 用；超范围夹住，不报错——配置错误不该让世界停摆）。 */
export const ECONOMY_RANGES = Object.freeze({
    allowance: [0, 10000],
    ricePrice: [1, 100],
    stampPrice: [1, 100],
    rentPerDay: [0, 100],
    mealsPerTurn: [0, 5],
    ap: [1, 50],
    riceStock: [1, 999],
    stampStock: [1, 999],
});

/** 城主钱包的初始形状（T17 / D-51）。 */
const CITY_SEED = Object.freeze({ schemaVersion: 1, balance: 0 });

/** 对账容差：小于一分钱当相等（房租折算会出小数）。 */
const CITY_EPSILON = 0.01;
/**
 * 回合类型。
 *   slot     节奏表给的（行动）回合：满 AP，能改世界
 *   user     主人说话 / 手动唤醒：AP 0，只读，不计入世界轮次
 *   summary  日结钟的**总结回合**：开回合、占一轮，但只能总结与写日记，不能动世界
 *   manual   城主小钟（T2.6）：主人手动点一次，**只给一个人**、发行动值，
 *            但**不结算**——它不是世界的一天过去，是「我现在想看她过一轮」
 *
 * AP 只从节奏表来——不然「跟她说句话」就成了免费行动力，回合制的稀缺性直接归零。
 * manual 是例外但不破坏这条：它有每日配额（默认 3），而且不结算，烧不出「多过一天」。
 *
 * 关于 summary（2026-12-05 定）：日结钟**是开回合的**，只是这个回合里所有居民
 * 只能做每日总结、写日记，不许出门买卖说话寄信。所以它不是「不开回合」，
 * 也不是「世界回合」——是第三种。以前把「钟不开回合」当成约束是理解错了。
 */
const TURN_KINDS = new Set(['slot', 'user', 'summary', 'manual']);
/** 只有 slot 能做的动作（wait 只烧行动值、不动世界，所以不拦）。 */
const WRITE_ACTIONS = new Set(['go', 'buy', 'talk', 'letter', 'give', 'to-lord']);
/** summary 回合额外也不许做的：这些不是「改世界」，但同样不属于「今天总结一下」。 */
const SUMMARY_ACTIONS = new Set(['go', 'buy', 'talk', 'letter', 'give', 'to-lord', 'wait']);
/**
 * 会改世界、因而需要幂等保护的动作。只读动作（state / look / map / mail）不记，
 * 它们重放一次没有副作用，记了反而会用旧快照盖掉当下的真实状态。
 */
const TRACKED_ACTIONS = new Set(['go', 'buy', 'talk', 'letter', 'give', 'to-lord', 'wait', 'end', 'end_turn']);
/**
 * 纯只读动作：不 openTurn、不落盘。
 *
 * act() 以前一律先 openTurn，于是 world state（原生 world 工具与 MCP 都 POST /v1/world）
 * 会凭空开一个 AP 0 的 user 回合、写一条 turn/open 事件——世界没变，盘上却多了一个
 * 回合，00:10 编年史还会把这一天当成有活动。这些动作直接答：state/map/ledger 原样只读，
 * look 用 peekTurn 看现状（没有回合就按 user / AP 0 报，与 state() 同口径）。
 */
const READ_ONLY_ACTIONS = new Set(['state', 'map', 'ledger', 'look', 'bag']);
const HOUSE_ROOM = '我们家';
const SHOP_ROOM = '食堂';

/** 日志上限：超过 1 万行就压缩，只留最近 3 天。账本 `ledger.jsonl` 不在其列。 */
const LOG_MAX_LINES = 10000;
const LOG_MAX_AGE_DAYS = 3;
/** 压缩最多一小时跑一次：它要读完整个文件，别放在热路径上。 */
const COMPACT_INTERVAL_MS = 60 * 60 * 1000;

/** 幂等窗口：同一个 action_id 在 24h 内重放返回旧结果，过期后可以当新动作。 */
const ACTION_TTL_MS = 24 * 60 * 60 * 1000;

const today = (now = new Date()) => new Intl.DateTimeFormat('sv-SE').format(now);

// ═══════════════════════════════════════════════════════════════════════════
// 模块级：经济参数、城主钱包、吃米与日结（T15–T18）
//
// 这一段**故意不挂在引擎实例上**。原因只有一个：结算有两个写入方——
// 网关里的引擎（模型自己 end/wait）和插件里的超时收尾（`waitTurnClosed`）。
// 两边是两个进程，谁都不能调对方的内存；以前插件直接写 `closedAt` 绕过引擎，
// 于是「她超时的那一拍，米不扣、租不收」，一天三拍漏一拍账就少一笔，
// 而 G2 只比 city 与 ledger，看不出这个洞（二阶 §0-3）。
//
// 所以结算逻辑落成一组**只认 worldDir + homeOf 的纯文件函数**，引擎与插件都调它，
// 只有一份实现。`lint-layout` 仍然通过（路径都来自 `worldPathsFromDir` / `join(worldDir, …)`）。
// ═══════════════════════════════════════════════════════════════════════════

/** 世界级文件路径；`worldDir` 不是 `<root>/worlds/<w>` 形状时退回按目录拼（单测直接给临时目录）。 */
function worldFileOf(worldDir, name) {
    const paths = worldPathsFromDir(worldDir);
    return paths ? paths.file(name) : join(worldDir, name);
}

/**
 * 只读：某人的账本流水（Plan A，2026-12-20）。
 * 只取「他自己花的/收到的」——这是她核对自己余额的依据，不是别人的账。
 * `postage` 是买邮票的镜像行（钱只扣一次），这里跳过，避免重复算成两笔。
 */
export function ledgerRowsForAgent(worldDir, agentId, limit = 20) {
    const rows = [];
    for (const entry of readJsonl(worldFileOf(worldDir, 'ledger.jsonl'))) {
        if (!entry || typeof entry !== 'object')
            continue;
        let delta = 0;
        let text = '';
        if (entry.kind === 'allowance' && entry.agent === agentId) {
            delta = Number(entry.amount) || 0;
            text = entry.once ? '一次性零花' : '零花';
        }
        else if (entry.kind === 'rent' && entry.agent === agentId) {
            delta = -(Number(entry.amount) || 0);
            text = '房租';
        }
        else if (entry.kind === 'buy' && entry.agent === agentId) {
            delta = -(Number(entry.cost) || 0);
            const what = entry.item === 'rice' ? '买米' : entry.item === 'stamp' ? '买邮票' : `买${entry.item ?? '东西'}`;
            text = `${what} ${Number(entry.qty) || 1} ${entry.item === 'rice' ? '袋' : entry.item === 'stamp' ? '张' : ''}`.trim();
        }
        else if (entry.kind === 'give' && entry.agent === agentId) {
            if (entry.item === 'money') {
                delta = -(Number(entry.amount) || 0);
                text = `给 ${entry.to} 的钱`;
            }
            else {
                text = `给 ${entry.to} 的米 ${Number(entry.qty) || 0} 袋`;
            }
        }
        else if (entry.kind === 'give' && entry.to === agentId && entry.item === 'money') {
            delta = Number(entry.amount) || 0;
            text = `${entry.agent} 给的钱`;
        }
        else if (entry.kind === 'give' && entry.to === agentId && entry.item === 'rice') {
            text = `${entry.agent} 给的米 ${Number(entry.qty) || 0} 袋`;
        }
        else {
            continue;
        }
        rows.push({ at: entry.at ?? null, kind: entry.kind, text, delta: Math.round(delta * 100) / 100 });
    }
    return rows.slice(-limit);
}

/** 一句话版：最近 `limit` 条（只含自己的）。没有记录返回空串。 */
export function ledgerBriefForAgent(worldDir, agentId, limit = 6) {
    const rows = ledgerRowsForAgent(worldDir, agentId, limit);
    if (!rows.length)
        return '';
    return rows.map((row) => {
        if (!row.delta)
            return row.text;
        return `${row.text} ${row.delta > 0 ? '+' : '-'}${Math.abs(row.delta)}`;
    }).join('；');
}

function homeFileOf(worldDir, homeOf, id, name) {
    const paths = worldPathsFromDir(worldDir);
    if (paths)
        return paths.homeFile(id, name);
    return join(homeOf(id), ...name.split('/'));
}

/** `settings.json` 原样读（不补种、不写盘）。 */
export function readWorldSettingsRaw(worldDir) {
    return readJson(worldFileOf(worldDir, 'settings.json')) ?? {};
}

/** 取第一个能当数字用的值。`undefined` / `null` / 空串 / NaN 都跳过。 */
function pickNumber(...values) {
    for (const value of values) {
        if (value === undefined || value === null || value === '')
            continue;
        const n = Number(value);
        if (Number.isFinite(n))
            return n;
    }
    return undefined;
}

/**
 * 把任意一份经济补丁夹进合法范围。
 *
 * 只处理认识的键；不认识的键**原样丢弃**——经济参数是配置，不是自由格式，
 * 留一个 `mealsPerDay` 在里面只会让下一个人以为它还有效。
 */
export function clampEconomy(patch = {}) {
    const out = {};
    for (const [key, range] of Object.entries(ECONOMY_RANGES)) {
        const n = pickNumber(patch?.[key]);
        if (n === undefined)
            continue;
        out[key] = Math.min(range[1], Math.max(range[0], n));
    }
    return out;
}

/**
 * 生效中的经济参数（T16 / D-50）。
 *
 * 优先级：`settings.json` 的 `economy` 段 → 老的扁平键（`allowance` / `ap` / `rentPerDay` /
 * `mealsPerDay`，兼容旧世界）→ `shops.json` 里现有的价格（价格没配过时以货架为准，
 * 这样「改价目表」和「改经济参数」不会打架）→ `ECONOMY_DEFAULTS`。
 *
 * 库存上限**不**从货架当前库存推——那是「还剩多少」，不是「能补到多少」。
 */
export function resolveEconomy(worldDir) {
    const raw = readWorldSettingsRaw(worldDir);
    const econ = (raw && typeof raw.economy === 'object' && raw.economy) ? raw.economy : {};
    const shops = readJson(worldFileOf(worldDir, 'shops.json')) ?? {};
    const items = shops['rice-shop']?.items ?? {};
    /**
     * 老的扁平 `allowance` 只有**改过**才认。
     *
     * 一阶世界里 `allowance: 10` 是当年的缺省值，不是谁选的 10——一天三拍吃 3 袋米要 15 元，
     * 10 元连饭钱都不够。所以「等于旧默认值」按没配处理，直接升到新的 50；
     * 真改过的（0、7、20…）一律尊重，不覆盖。
     */
    const legacyAllowance = pickNumber(raw.allowance);
    const allowance = pickNumber(
        econ.allowance,
        legacyAllowance === 10 ? undefined : legacyAllowance,
        ECONOMY_DEFAULTS.allowance,
    );
    const merged = {
        allowance,
        ricePrice: pickNumber(econ.ricePrice, items.rice?.price, ECONOMY_DEFAULTS.ricePrice),
        stampPrice: pickNumber(econ.stampPrice, items.stamp?.price, ECONOMY_DEFAULTS.stampPrice),
        rentPerDay: pickNumber(econ.rentPerDay, raw.rentPerDay, ECONOMY_DEFAULTS.rentPerDay),
        // 老的 `mealsPerDay` 只在没有新键时兜底读一次；写回只写 `mealsPerTurn`。
        mealsPerTurn: pickNumber(econ.mealsPerTurn, raw.mealsPerTurn, raw.mealsPerDay, ECONOMY_DEFAULTS.mealsPerTurn),
        ap: pickNumber(econ.ap, raw.ap, ECONOMY_DEFAULTS.ap),
        riceStock: pickNumber(econ.riceStock, ECONOMY_DEFAULTS.riceStock),
        stampStock: pickNumber(econ.stampStock, ECONOMY_DEFAULTS.stampStock),
    };
    return { ...merged, ...clampEconomy(merged) };
}

/** 经济参数里「已经从扁平键搬进 `economy` 段」的那几个旧名字。 */
const LEGACY_ECONOMY_KEYS = Object.freeze([
    'allowance', 'ap', 'rentPerDay', 'mealsPerDay', 'mealsPerTurn',
    'ricePrice', 'stampPrice', 'riceStock', 'stampStock',
]);

/**
 * 把老世界的扁平经济键**摊平一次**进 `economy` 段，然后删掉旧键。
 *
 * 幂等：已经有 `economy` 段就直接返回 false，不动盘。只做一次，之后 economy 是唯一真相
 * （留着两套口径，下一个人永远不知道该信哪个）。
 */
export function migrateEconomyShape(worldDir) {
    const raw = readWorldSettingsRaw(worldDir);
    if (raw.economy && typeof raw.economy === 'object')
        return false;
    const next = { ...raw, economy: resolveEconomy(worldDir) };
    for (const key of LEGACY_ECONOMY_KEYS)
        delete next[key];
    writeJson(worldFileOf(worldDir, 'settings.json'), next);
    return true;
}

/**
 * 引擎用的整份设置：`settings.json` 的扁平键 + 经济参数摊平。
 *
 * 摊平是**故意的**：`cfg.allowance` / `cfg.ap` / `cfg.rentPerDay` 这些读法在插件、
 * 脚本和 422 个单测里到处都是，换成 `cfg.economy.allowance` 等于全仓库翻一遍，
 * 而收益只是「看起来更整齐」。新代码请用 `resolveEconomy()`。
 */
export function resolveWorldSettings(worldDir) {
    const raw = readWorldSettingsRaw(worldDir);
    const economy = resolveEconomy(worldDir);
    return {
        ...raw,
        ...economy,
        // 老的死配置：只在没给新键时留着，免得老世界的脚本读不到
        ...(raw.mealsPerDay !== undefined && raw.mealsPerTurn === undefined ? { mealsPerTurn: economy.mealsPerTurn } : {}),
        beatTimes: Array.isArray(raw.beatTimes) ? raw.beatTimes : [],
    };
}

/**
 * 写经济参数：**只写 `economy` 段**，并把老的扁平键就地删掉。
 *
 * 删旧键不是洁癖：留着 `allowance: 10` 而 `economy.allowance` 是 50，下一个人读代码时
 * 永远不知道该信哪个。写入口收口在这里（T16 的并发口径）。
 */
export function updateEconomy(worldDir, patch = {}) {
    const raw = readWorldSettingsRaw(worldDir);
    const clean = clampEconomy(patch);
    const economy = { ...(raw.economy && typeof raw.economy === 'object' ? raw.economy : {}), ...clean };
    const next = { ...raw, economy };
    for (const key of ['allowance', 'ap', 'rentPerDay', 'mealsPerDay', 'mealsPerTurn', 'ricePrice', 'stampPrice', 'riceStock', 'stampStock'])
        delete next[key];
    writeJson(worldFileOf(worldDir, 'settings.json'), next);
    return { ok: true, economy: resolveEconomy(worldDir), changed: clean };
}

/** 改货架：库存与商品目录（价格不在这里改，见 `updateEconomy`）。 */
export function updateShops(worldDir, patch = {}) {
    const file = worldFileOf(worldDir, 'shops.json');
    const shops = readJson(file) ?? {};
    for (const [item, change] of Object.entries(patch ?? {})) {
        const entry = shops['rice-shop']?.items?.[item];
        if (!entry || !change || typeof change !== 'object')
            continue;
        const stock = pickNumber(change.stock);
        if (stock !== undefined)
            entry.stock = Math.max(0, Math.min(999, Math.round(stock)));
    }
    writeJson(file, shops);
    return { ok: true, shops };
}

// ---------- 城主钱包（T17 / D-51） ----------

/** `<world>/city.json`。 */
export function cityFile(worldDir) {
    return worldFileOf(worldDir, 'city.json');
}

export function readCity(worldDir) {
    const raw = readJson(cityFile(worldDir));
    if (!raw || typeof raw !== 'object')
        return { ...CITY_SEED, updatedAt: undefined };
    return {
        schemaVersion: Number.isFinite(raw.schemaVersion) ? raw.schemaVersion : 1,
        balance: Number.isFinite(raw.balance) ? raw.balance : 0,
        updatedAt: raw.updatedAt,
    };
}

/** 账本里所有进城收入之和（G2 的右半边）。 */
export function cityLedgerSum(worldDir) {
    let sum = 0;
    for (const record of readJsonl(worldFileOf(worldDir, 'ledger.jsonl'))) {
        if (!record || record.to !== 'city')
            continue;
        const amount = Number(record.amount ?? record.cost ?? 0);
        if (Number.isFinite(amount))
            sum += amount;
    }
    return Math.round(sum * 100) / 100;
}

/**
 * 第一次见到这个世界时把 `city.json` 建出来，**余额直接取账本合计**。
 *
 * 为什么不是从 0 开始：一阶的房租早就在写 `to:'city'` 了（`world.mjs` 的 `settle`），
 * 只是当年没有钱包文件。从 0 起步等于把历史收入全丢掉，于是**每个老世界一上线就报
 * `city:reconcile` 偏差**——而且永远修不好（D-51 说对账只报不修）。
 * 账本是唯一原始凭证，`balance` 是它的缓存：第一次建缓存，就从凭证抄一遍。
 */
export function ensureCity(worldDir) {
    if (existsSync(cityFile(worldDir)))
        return readCity(worldDir);
    const city = { schemaVersion: 1, balance: cityLedgerSum(worldDir), updatedAt: new Date().toISOString() };
    writeJson(cityFile(worldDir), city);
    return city;
}

function saveCity(worldDir, city) {
    writeJson(cityFile(worldDir), { ...city, schemaVersion: 1, updatedAt: new Date().toISOString() });
}

/**
 * 城主进账：**先记 ledger，再改 balance**。
 *
 * 顺序不能倒：ledger 是唯一可复算的原始凭证，`balance` 是它的缓存。
 * 中途崩掉时宁可「ledger 多一行、balance 少一笔」（对账能查出来、能补），
 * 也不要「balance 多一笔、ledger 里查不到」（凭空多钱，永远对不上）。
 *
 * 城主**只收不发**（D-26 不变）：不开放发钱/救济/奖励，所以没有 debit。
 */
export function creditCity(worldDir, { agent, amount, kind, extra = {} } = {}) {
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0)
        return { ok: false, error: 'BAD_AMOUNT' };
    const entry = { kind, agent, amount: value, to: 'city', ...extra };
    appendLine(worldFileOf(worldDir, 'ledger.jsonl'), entry);
    const city = addCityBalance(worldDir, value);
    return { ok: true, balance: city.balance, entry };
}

/**
 * 只改余额，不写账本。
 *
 * 给「账本那一行已经由调用方按自己的形状写好」的场合用（买米、房租）：
 * 一次消费只该有一条 `to:'city'` 的账，写两条等于城主收了两遍钱。
 */
export function addCityBalance(worldDir, amount) {
    const value = Number(amount);
    // 注意：这里**不**调 `ensureCity`。`ensureCity` 在文件缺失时会从账本抄余额，
    // 而调用方（买米 / 房租 / 邮资）都是**先写账本那一行再改余额**——
    // 在这里补建就会把刚写的那一行算两遍（test 里当场翻倍成 23）。
    // 建文件的责任在 `ensure()`：世界第一次被碰就把钱包建出来，早于任何一笔收入。
    const city = readCity(worldDir);
    if (!Number.isFinite(value) || value === 0)
        return city;
    city.balance = Math.round((city.balance + value) * 100) / 100;
    saveCity(worldDir, city);
    return city;
}

/**
 * 全量对账：`balance === Σ ledger[to === 'city']`（G2 的判据）。
 *
 * **只报不修。** 自动改会把「账错了」变成「账对」——那是把警报器拆掉，
 * 不是把火灭了。偏差走 `/health` 的 faults 与控制台红字。
 */
export function reconcileCity(worldDir) {
    const city = ensureCity(worldDir);
    const sum = cityLedgerSum(worldDir);
    const drift = Math.round((city.balance - sum) * 100) / 100;
    return {
        ok: Math.abs(drift) <= CITY_EPSILON,
        balance: city.balance,
        ledgerSum: sum,
        drift,
    };
}

// ---------- 吃米 / 日结（T15 / D-49） ----------

const statusFileOf = (worldDir, homeOf, id) => homeFileOf(worldDir, homeOf, id, 'status.json');

export function readStatusOf(worldDir, homeOf, id) {
    return readJson(statusFileOf(worldDir, homeOf, id)) ?? { rice: 0, money: 0, stamps: 0, lastSettle: today() };
}

export function saveStatusOf(worldDir, homeOf, id, value) {
    writeJson(statusFileOf(worldDir, homeOf, id), value);
}

/** 这个回合吃不吃米：`slot` 与 `manual` 吃（`manual` 也是「过一轮日子」）。 */
export const eatsMeal = (turn) => Boolean(turn) && (turn.kind === 'slot' || turn.kind === 'manual');

/** 这个回合触不触发日结：`slot` 与 `summary`。`manual` 不触发（只跑小钟的那天不交租）。 */
export const settlesDaily = (turn) => Boolean(turn) && (turn.kind === 'slot' || turn.kind === 'summary');

/**
 * 吃一顿：−`mealsPerTurn` 袋，**扣到 0 为止，不记负**。
 *
 * 幂等靠 `turn.meal` 标记：同一个回合关两次（模型 end 之后超时收尾又跑一遍）
 * 不会吃两顿。`action_id` 那条幂等账是第二道兜底。
 *
 * 米 0 时**仍然可以行动**（06 §1 明确不做硬失败）：饿是状态，不是禁用。
 * `hungry` 事件同一天只记一条——`status.hungryDay` 就是那个去重键，
 * 它比每次去翻 events.jsonl 便宜，也不会因为日志压缩而丢。
 */
export function eatMeal({ worldDir, homeOf, agent, turn, economy }) {
    if (!turn)
        return { ok: false, error: 'NO_TURN' };
    if (turn.meal)
        return { ok: true, skipped: 'ALREADY_EATEN', meal: turn.meal };
    const cfg = economy ?? resolveEconomy(worldDir);
    const want = Math.max(0, Math.round(cfg.mealsPerTurn));
    const s = readStatusOf(worldDir, homeOf, agent);
    const eaten = Math.min(Math.max(0, Number(s.rice) || 0), want);
    s.rice = Math.max(0, (Number(s.rice) || 0) - eaten);
    const day = turn.day ?? today();
    const hungry = want > eaten;
    const meal = { at: new Date().toISOString(), want, eaten, rice: s.rice };
    if (hungry) {
        meal.hungry = true;
        if (s.hungryDay !== day) {
            s.hungryDay = day;
            appendLine(worldFileOf(worldDir, 'events.jsonl'), { kind: 'hungry', agent, rice: s.rice, day });
        }
    }
    saveStatusOf(worldDir, homeOf, agent, s);
    turn.meal = meal;
    return { ok: true, meal, rice: s.rice };
}

/** 这一天这个人真正跑过几拍（房租的分子）。读不到名册就退回 1：宁可少收，别按满额收。 */
export function countRanBeats(worldDir, day, agent) {
    const paths = worldPathsFromDir(worldDir);
    const root = paths ? paths.root : dirname(dirname(worldDir));
    const world = paths ? paths.world : basename(worldDir);
    const roster = readJson(rosterFile(root, world, day));
    if (!roster || !roster.beats || typeof roster.beats !== 'object')
        return 1;
    let ran = 0;
    for (const beat of Object.values(roster.beats)) {
        if (!beat || (beat.kind !== 'slot' && beat.kind !== 'manual'))
            continue;
        const entry = beat.entries ? beat.entries[agent] : undefined;
        if (entry && entry.status === 'ran')
            ran += 1;
    }
    return ran > 0 ? ran : 1;
}

/** 这一天的房租：满额按「跑过的拍 ÷ 计划拍」折。没配节奏表就不收（引擎不瞎收）。 */
export function rentOfDay(worldDir, { day, agent, economy }) {
    const cfg = economy ?? resolveEconomy(worldDir);
    const perDay = Number(cfg.rentPerDay);
    if (!Number.isFinite(perDay) || perDay <= 0)
        return 0;
    const settings = readWorldSettingsRaw(worldDir);
    const planned = Array.isArray(settings.beatTimes) ? settings.beatTimes.length : 0;
    if (planned <= 0)
        return 0;
    const ran = countRanBeats(worldDir, day, agent);
    if (ran <= 0)
        return 0;
    const ratio = Math.min(1, ran / planned);
    return Math.round(perDay * ratio * 100) / 100;
}

/**
 * 日结：发零花、收房租、扫承诺到期。
 *
 * 幂等键是 `status.lastSettle`（天）：同一天关几个回合只结一次。
 * **不再吃米**——米已经按回合在 `eatMeal` 里吃了（T15b），两边都吃等于一天吃两遍。
 */
export function settleDaily({ worldDir, homeOf, agent, day = today(), economy, city = true } = {}) {
    const s = readStatusOf(worldDir, homeOf, agent);
    if (s.lastSettle === day)
        return { ok: true, skipped: 'ALREADY_SETTLED', status: s };
    const cfg = economy ?? resolveEconomy(worldDir);
    // T74：按人零花。agent.json 里显式写了 allowance 就用它（0 也是有效值：不发），
    // 没写/写坏了就回落到世界默认 economy.allowance。
    let allowance = Number(cfg.allowance);
    let allowanceSource = 'world';
    try {
        const meta = readJson(homeFileOf(worldDir, homeOf, agent, 'agent.json')) ?? {};
        if (meta.allowance !== undefined && meta.allowance !== null && meta.allowance !== '') {
            const own = Number(meta.allowance);
            if (Number.isFinite(own) && own >= 0) {
                allowance = own;
                allowanceSource = 'agent';
            }
        }
    }
    catch { /* 读不到 agent.json 就按世界默认发 */ }
    if (Number.isFinite(allowance) && allowance > 0) {
        s.money = Math.round((s.money + allowance) * 100) / 100;
        appendLine(worldFileOf(worldDir, 'ledger.jsonl'), { kind: 'allowance', agent, amount: allowance, days: 1 });
    }
    const rent = rentOfDay(worldDir, { day, agent, economy: cfg });
    if (rent > 0) {
        // 钱不够就欠着——先记负数，别静默免掉（免掉等于房租不存在）
        s.money = Math.round((s.money - rent) * 100) / 100;
        appendLine(worldFileOf(worldDir, 'ledger.jsonl'), { kind: 'rent', agent, amount: rent, to: 'city', day });
        // T17：房租进城。账本那一行上面已经写了（带 `to:'city'`），这里只动余额，
        // 不然 city 会收两遍。
        if (city)
            addCityBalance(worldDir, rent);
        appendLine(worldFileOf(worldDir, 'events.jsonl'), { kind: 'rent', agent, amount: rent });
    }
    s.lastSettle = day;
    saveStatusOf(worldDir, homeOf, agent, s);
    // T4.4：到期没做的承诺记一次失信。挂在日结上——它本来就是「跨天」的唯一时刻。
    // T27：`to:'me'` 是她自己的便条，不是欠别人的债，扫描时跳过。
    try {
        for (const item of sweepPromises(homeOf(agent), { today: day })) {
            if (item.to === 'me')
                continue;
            appendLine(worldFileOf(worldDir, 'events.jsonl'), { kind: 'broken-promise', agent, to: item.to, what: item.what, due: item.due });
        }
    }
    catch { /* 承诺出问题不该挡住结算 */ }
    return { ok: true, status: s, allowance, allowanceSource, rent };
}

/**
 * T74：一次性发放零花（城主手动给钱，不是日结）。
 *
 * 不改 `lastSettle`（不影响当天的日结）；直接加 `status.money`，写一条
 * `kind:'allowance'` 的账（`once:true`，`ledgerRowsForAgent` 会显示成「一次性零花」）。
 * 金额由调用方（路由层）校验范围；这里只拒绝非正数。
 */
export function grantAllowance({ worldDir, homeOf, agent, amount, note } = {}) {
    const value = Math.round(Number(amount) * 100) / 100;
    if (!Number.isFinite(value) || value <= 0)
        return { ok: false, error: 'BAD_AMOUNT' };
    const s = readStatusOf(worldDir, homeOf, agent);
    s.money = Math.round(((Number(s.money) || 0) + value) * 100) / 100;
    appendLine(worldFileOf(worldDir, 'ledger.jsonl'), {
        kind: 'allowance', agent, amount: value, once: true,
        ...(note ? { note: String(note).slice(0, 120) } : {}),
    });
    saveStatusOf(worldDir, homeOf, agent, s);
    return { ok: true, amount: value, money: s.money };
}

/**
 * 关一个回合并结账（T15a）。
 *
 * 这是**唯一**的收尾实现：引擎的 `act('end')` 与插件的超时收尾都走这里。
 * 以前插件自己写 `closedAt`，于是超时那一拍米不扣、租不收（二阶 §0-3）。
 *
 * @returns {{ok: boolean, closed: boolean, alreadyClosed?: boolean, meal?: object, settled?: object}}
 */
export function closeTurnOnDisk({ worldDir, homeOf, agent, reason = 'model' }) {
    const paths = worldPathsFromDir(worldDir);
    // lint-layout-ignore: 引擎与插件都可能被指向任意临时目录（单测直接给临时目录），推不出时按目录拼
    const file = paths ? paths.turnFile(agent) : join(worldDir, 'turns', `${agent}.json`);
    const turn = readJson(file);
    if (!turn)
        return { ok: false, error: 'NO_TURN', closed: false };
    if (turn.closedAt)
        return { ok: true, closed: false, alreadyClosed: true, closedAt: turn.closedAt, reason: turn.closeReason };
    turn.closedAt = new Date().toISOString();
    turn.closeReason = reason;
    const economy = resolveEconomy(worldDir);
    let meal;
    if (eatsMeal(turn))
        meal = eatMeal({ worldDir, homeOf, agent, turn, economy });
    writeJson(file, turn);
    appendLine(worldFileOf(worldDir, 'events.jsonl'), {
        kind: 'turn/close', agent, reason, ap: turn.ap, slotKey: turn.slotKey,
        ...(meal?.meal ? { meal: meal.meal.eaten } : {}),
    });
    let settled;
    if (settlesDaily(turn))
        settled = settleDaily({ worldDir, homeOf, agent, day: turn.day ?? today(), economy });
    return { ok: true, closed: true, reason, meal: meal?.meal, settled };
}

/**
 * 每日补货（T16）：把货架补到 `riceStock` / `stampStock`。
 *
 * 现状是**只减不补**，卖空即永久缺货——那不是经济，是耗材。
 * `0` 表示不补货（夹取范围下界是 1，所以真要「不补」得把库存上限设成 1，
 * 或者干脆把 `rentPerDay` 那一套关掉——这里不做额外开关，少一个口径少一个坑）。
 */
export function restockShops({ worldDir, economy } = {}) {
    const cfg = economy ?? resolveEconomy(worldDir);
    const file = worldFileOf(worldDir, 'shops.json');
    const shops = readJson(file);
    if (!shops || !shops['rice-shop']?.items)
        return { ok: true, skipped: 'NO_SHOPS', restocked: [] };
    const restocked = [];
    for (const [item, capKey] of [['rice', 'riceStock'], ['stamp', 'stampStock']]) {
        const entry = shops['rice-shop'].items[item];
        if (!entry)
            continue;
        const cap = Math.max(0, Math.round(Number(cfg[capKey]) || 0));
        const before = Number(entry.stock) || 0;
        if (cap <= before)
            continue;
        entry.stock = cap;
        restocked.push({ item, from: before, to: cap });
        appendLine(worldFileOf(worldDir, 'events.jsonl'), { kind: 'restock', item, to: cap, from: before });
    }
    if (restocked.length)
        writeJson(file, shops);
    return { ok: true, restocked };
}

export function createWorldEngine({ worldDir, agents, homeOf }) {
    // 这个世界的路径一律从 layout 推导（worldDir 必须是 `<root>/worlds/<w>` 的形状，
    // 推不出才退回按目录拼——单测里有时会直接给一个临时目录）
    const paths = worldPathsFromDir(worldDir);
    const worldFile = (name) => (paths ? paths.file(name) : join(worldDir, name));
    const homePath = (id, name) => (paths ? paths.homeFile(id, name) : join(homeOf(id), ...name.split('/')));
    const mapFile = worldFile('map.json');
    const presenceFile = worldFile('presence.json');
    const shopsFile = worldFile('shops.json');
    const settingsFile = worldFile('settings.json');
    // lint-layout-ignore: 引擎可以被指向任何目录（单测直接给临时目录），推不出时按目录拼
    const turnsDir = paths ? paths.turnsDir() : join(worldDir, 'turns');
    const ledgerFile = worldFile('ledger.jsonl');
    const eventsFile = worldFile('events.jsonl');
    const appliedFile = worldFile('applied.jsonl');

    let lastCompact = 0;

    // T4.5c：同一拍（回合开始的分钟）里，同一对人、同一地点只记一条 `encounter`。
    // 一次跑腿里来回两趟不会刷出十条；重启后同一分钟的极端重复不管（收益不值一次读盘）。
    const encounterKeys = new Map();

    // ---------- 种子 ----------

    /**
     * 补种：缺什么建什么，**已有的不动**。
     *
     * 以前每次进来都无条件 `writeJson(presenceFile, presence)`，于是每个 GET 状态
     * 都在改盘上的 mtime。现在只有真补了新居民或新资源才写。
     */
    function ensure() {
        let touched = false;
        if (!existsSync(mapFile)) {
            const places = agents().map((id) => ({ id: `home-${id}`, name: `${id} 的家`, kind: 'home', agent: id, room: HOUSE_ROOM }));
            places.push(
                { id: 'rice-shop', name: '粮店', kind: 'shop', room: SHOP_ROOM },
                { id: 'studio', name: '画室', kind: 'workplace', room: '画室' },
                { id: 'dock', name: '码头', kind: 'scenery', room: '码头' },
            );
            const roads = [];
            const link = (a, b, ap) => {
                roads.push({ from: a, to: b, ap });
                roads.push({ from: b, to: a, ap });
            };
            for (const place of places.filter((p) => p.kind === 'home')) {
                link(place.id, 'rice-shop', 2);
                link(place.id, 'studio', 1);
                link(place.id, 'dock', 3);
            }
            link('rice-shop', 'studio', 2);
            link('rice-shop', 'dock', 2);
            writeJson(mapFile, { start: places[0]?.id, places, roads });
        }
        if (!existsSync(shopsFile)) {
            writeJson(shopsFile, {
                'rice-shop': {
                    name: '粮店',
                    items: {
                        rice: { name: '米', price: DEFAULT_RICE_PRICE, stock: 30 },
                        stamp: { name: '邮票', price: DEFAULT_STAMP_PRICE, stock: 50 },
                    },
                },
            });
        }
        if (!existsSync(settingsFile)) {
            // T16：经济参数从这一版起收在 `economy` 段里（唯一真相）。
            writeJson(settingsFile, { economy: { ...ECONOMY_DEFAULTS } });
        }
        else {
            // 老世界：第一次见到时把扁平键摊平一次（幂等，之后不动盘）。
            migrateEconomyShape(worldDir);
        }
        const presence = readJson(presenceFile) ?? {};
        const map = readJson(mapFile);
        const seedMoney = resolveEconomy(worldDir).allowance;
        for (const id of agents()) {
            if (!presence[id]) {
                const home = (map?.places ?? []).find((p) => p.kind === 'home' && p.agent === id);
                if (home) {
                    presence[id] = { place: home.id, at: new Date().toISOString() };
                    touched = true;
                }
            }
            const statusFile = homePath(id, 'status.json');
            if (!existsSync(statusFile)) {
                writeJson(statusFile, { rice: 3, money: seedMoney, stamps: 1, lastSettle: today() });
                touched = true;
            }
        }
        if (touched)
            writeJson(presenceFile, presence);
        // T17：钱包文件在这里建，**早于任何一笔收入**。
        // 放到 `addCityBalance` 里建会双计（账本那一行已经先写了），见那里的注释。
        try {
            ensureCity(worldDir);
        }
        catch { /* 建不出来就让对账报出来，别在这里炸 */ }
    }

    // ---------- 读 ----------

    const map = () => readJson(mapFile);
    const presence = () => readJson(presenceFile) ?? {};
    const shops = () => readJson(shopsFile) ?? {};
    /**
     * 生效中的设置：`settings.json` 的扁平键 + 摊平后的经济参数（见 `resolveWorldSettings`）。
     *
     * `beatTimes` 仍然由插件写（引擎不认识节奏表），其余经济键都走 `economy` 段。
     */
    const settings = () => resolveWorldSettings(worldDir);
    const place = (id) => (map()?.places ?? []).find((p) => p.id === id);
    const statusFile = (id) => homePath(id, 'status.json');
    const status = (id) => readJson(statusFile(id)) ?? { rice: 0, money: 0, stamps: 0, lastSettle: today() };
    const saveStatus = (id, value) => writeJson(statusFile(id), value);
    const neighbors = (id) => (map()?.roads ?? []).filter((r) => r.from === id).map((r) => ({ place: r.to, ap: r.ap }));
    const whoIsAt = (placeId) => Object.entries(presence()).filter(([, p]) => p.place === placeId).map(([id]) => id);
    const turnFile = (id) => (paths ? paths.turnFile(id) : join(turnsDir, `${id}.json`));

    /**
     * 取今天还开着的回合，**纯读**。
     *
     * 只认**今天开的**：文件里的 day 必须是今天，而且 openedAt 也要在今天。
     * 之前只看 `turn.day === today()`，但 day 是开回合那天写死的——一个 12-03 01:16
     * 开了没关的回合，到 12-03 深夜仍然算「开着」，于是聊天时她照样满 AP。
     *
     * 另外，超过一个回合最长寿命（3 分钟 + 余量）还没关的，一律当僵尸回合丢掉：
     * 进程被杀、模型挂住、宿主重启都会留下这种文件，它们不该继续发行动力。
     * 丢的时候**只判不写**——收尾落盘留给写路径（`openTurn` / `act`）。
     */
    const TURN_STALE_MS = 30 * 60 * 1000;

    // ---------- I 系列：文档驱动的商品 / 背包 ----------
    // 商品定义在 `<world>/items.json`（见 docs/44-商品与道具.md）；背包在 `<home>/inventory.json`。
    // 米/邮票仍走 status 里的 rice/stamps 老字段，不进背包，老世界不受影响。
    function worldItems() {
        return loadWorldItems(worldDir);
    }

    function readBag(id) {
        try {
            return normalizeInventory(readJson(homePath(id, 'inventory.json')));
        }
        catch {
            return normalizeInventory(undefined);
        }
    }

    function writeBag(id, inventory) {
        writeJson(homePath(id, 'inventory.json'), normalizeInventory(inventory));
    }

    function bagState(id) {
        const summary = bagSummary(readBag(id), worldItems().items);
        return { ok: true, capacity: summary.capacity, used: summary.used, items: summary.items };
    }

    /** 某商店的货架：shops.json 的库存/价格 + items.json 里挂到这个店的新商品。 */
    function shopCatalog(shopId = 'rice-shop') {
        const base = shops()[shopId]?.items ?? {};
        const merged = { ...base };
        for (const item of worldItems().items) {
            if (item.shop !== shopId || merged[item.id])
                continue;
            merged[item.id] = { name: item.name, price: item.price, stock: item.stock };
        }
        return merged;
    }

    function peekTurn(id) {
        const turn = readJson(turnFile(id));
        if (!turn || turn.closedAt || turn.day !== today())
            return undefined;
        const opened = Date.parse(turn.openedAt ?? '');
        if (Number.isFinite(opened) && Date.now() - opened > TURN_STALE_MS)
            return undefined;
        return turn;
    }

    /** 僵尸/隔夜回合的收尾：只在写路径里调用。 */
    function closeStaleTurn(id) {
        const turn = readJson(turnFile(id));
        if (!turn || turn.closedAt)
            return false;
        const opened = Date.parse(turn.openedAt ?? '');
        const stale = (Number.isFinite(opened) && Date.now() - opened > TURN_STALE_MS) || turn.day !== today();
        if (!stale)
            return false;
        turn.closedAt = new Date().toISOString();
        turn.closeReason = 'stale';
        writeJson(turnFile(id), turn);
        logEvent({ kind: 'turn/close', agent: id, reason: 'stale', ap: turn.ap });
        return true;
    }

    /** 回合的幂等键：调度器给的是「哪天@哪个钟点」，也可以显式传。 */
    function slotKeyOf(options = {}) {
        if (typeof options.slotKey === 'string' && options.slotKey.trim())
            return options.slotKey.trim();
        if (typeof options.slot === 'string' && options.slot.trim())
            return `${today()}@${options.slot.trim()}`;
        return undefined;
    }

    /**
     * 开回合。
     *
     * 节奏表（插件侧 runSlot）会**先写好** turns/<id>.json 再叫醒，所以这里读到什么就是什么：
     * kind 和 ap 由调度器决定，引擎不擅自加满。
     *
     * 没有回合文件时默认按 user（AP 0）开——这是**默认安全**：
     * 从聊天框直接说话、或者任何没经过调度器的路径，都不该白拿行动力。
     * 需要世界回合的调用方（测试、手动跑一轮）显式传 { kind: 'slot', ap }。
     *
     * 同一个 `slotKey` 的回合关掉之后不允许重开（T1.3）：返回的回合带
     * `refused: 'SLOT_DONE'`，`act()` 把它翻成 `TURN_CLOSED`。否则重试一次唤醒，
     * 同一个时间点就能白拿第二份满 AP。
     */
    function openTurn(id, options = {}) {
        ensure();
        const key = slotKeyOf(options);
        const previous = readJson(turnFile(id));
        if (key && previous && previous.closedAt && previous.slotKey === key) {
            return { ...previous, refused: 'SLOT_DONE' };
        }
        closeStaleTurn(id);
        const existing = peekTurn(id);
        if (existing) {
            // 老文件没有 kind：一律当 slot，保持对旧世界的兼容
            if (existing.kind === undefined)
                existing.kind = 'slot';
            if (key && !existing.slotKey)
                existing.slotKey = key;
            // 对话回合是临时的、只读的：真正的世界回合来了就顶掉它。
            // 反方向不成立——slot 回合不会被一次聊天降级。
            // summary（总结回合）同理：它也是一次性的，被 slot 顶掉是对的。
            if (existing.kind === 'user' && options.kind === 'slot') {
                existing.kind = 'slot';
                existing.ap = Number.isFinite(options.ap) ? options.ap : settings().ap;
                existing.slot = options.slot;
                existing.slotKey = key;
                existing.openedAt = new Date().toISOString();
                saveTurn(existing);
                return existing;
            }
            return existing;
        }
        const kind = TURN_KINDS.has(options.kind) ? options.kind : 'user';
        // AP 只发给**能行动**的回合：slot 和 manual。
        // user / summary 烧不到行动力——总结回合是「今天到此为止，记一笔」，
        // 不是又给一轮免费行动。
        const ap = kind === 'slot' || kind === 'manual'
            ? (Number.isFinite(options.ap) ? options.ap : settings().ap)
            : 0;
        const turn = {
            id,
            day: today(),
            kind,
            ap,
            openedAt: new Date().toISOString(),
            // 地图可能还没种（openTurn 允许在 ensure 之前被调用）
            place: presence()[id]?.place ?? map()?.start,
        };
        if (key)
            turn.slotKey = key;
        writeJson(turnFile(id), turn);
        logEvent({ kind: 'turn/open', agent: id, place: turn.place, ap: turn.ap, turnKind: turn.kind, slotKey: turn.slotKey });
        // 开回合**不结账**（T2.4）：所有费用统一在 closeTurn 里算。
        // 以前开拍就吃米发零花，等于「开了就算过完一天」，回合没走完也照样结了。
        return turn;
    }

    function saveTurn(turn) {
        writeJson(turnFile(turn.id), turn);
    }
    /**
     * 关回合 —— **所有费用都在这里结**（T2.4，2026-12-06 定）。
     *
     * 以前结算是「开回合时」做的：一开拍就吃米、发零花、扣房租。那样有两个问题：
     *   1. 回合没走完（进程被杀、模型挂住）也照样结了一次账，等于「开了就算过完一天」；
     *   2. 结算点散在 openTurn 的几条分支里，漏一条就少结一次（上一轮就真的漏了
     *      「复用已开回合」那条路径）。
     * 现在统一收到这里：**回合真正收尾的那一刻**才算账，一个出口，不可能漏。
     *
     * `settle()` 自己按 `lastSettle` 去重，所以同一天关几次回合也只结一次。
     */
    function closeTurn(turn, reason) {
        const economy = resolveEconomy(worldDir);
        // T15b：**先吃这一顿，再按天日结**。两件事分开，是因为幂等键不同——
        // 吃米按回合（`turn.meal`），日结按天（`status.lastSettle`）。
        // 以前合成一个 `settle()`，于是米只能按天算：同一个钟点重试一次就被吞掉，
        // 一天三拍里超时的那一拍米也不扣（二阶 §0-1、§0-3）。
        const meal = eatsMeal(turn)
            ? eatMeal({ worldDir, homeOf, agent: turn.id, turn, economy })
            : undefined;
        turn.closedAt = new Date().toISOString();
        turn.closeReason = reason;
        saveTurn(turn);
        logEvent({
            kind: 'turn/close', agent: turn.id, reason, ap: turn.ap, slotKey: turn.slotKey,
            ...(meal?.meal ? { meal: meal.meal.eaten } : {}),
        });
        if (settlesDaily(turn))
            settleDaily({ worldDir, homeOf, agent: turn.id, day: turn.day ?? today(), economy });
        return { ok: true, turnEnd: true, reason, ap: turn.ap, ...(meal?.meal ? { meal: meal.meal } : {}) };
    }

    // ---------- 每天结算 / 房租（T2.4 → T15 拆分） ----------

    /**
     * 日结的引擎入口（**兼容保留**）。
     *
     * T15b 之后「吃米」已经拆到 `eatMeal`（按回合），这里只剩「按天」那一半。
     * 还留着这个名字，是因为 `engine.settle` 在脚本和单测里有调用点；
     * 新代码请直接用模块级的 `settleDaily`。
     */
    function settle(id) {
        return settleDaily({ worldDir, homeOf, agent: id, day: today() });
    }

    // ---------- 日志 ----------

    function logEvent(event) {
        appendLine(eventsFile, event);
    }

    /**
     * T4.5c：先在场的人**次日**从检查点知道「有人来过」。
     *
     * 为什么不是同轮告知：她的回合已经结束了，那一刻她「不在场」；要同轮知道就得
     * 让先关的回合重新打开或加一个待办队列，那是把简单问题做成状态机。
     * 次日知道和信件「下一轮才看到」是同一条规矩：异步世界、延迟信息。
     *
     * 只记**当拍在场**的见证人，不扩散；`encounter` 不是唤醒理由、不增减 AP、不进 `speech/`。
     * 关系投影忽略它（`arrive` 已经算过一次「见过」，再算就双计）。
     *
     * 去重键是「谁 | 谁 | 哪儿 | 哪一拍（回合开始的分钟）」：一次跑腿里来回两趟、
     * 或者重试一次，都只留一条；换了一拍再遇见，那是新的偶遇，该记。
     */
    function logEncounter(arriver, witnesses, place, turn) {
        if (!Array.isArray(witnesses) || !witnesses.length || !place)
            return;
        const at = new Date();
        const beat = String(turn && turn.openedAt ? turn.openedAt : '').slice(0, 16)
            || at.toISOString().slice(0, 16);
        for (const witness of witnesses) {
            if (!witness || witness === arriver)
                continue;
            const key = `${arriver}|${witness}|${place}|${beat}`;
            if (encounterKeys.has(key))
                continue;
            encounterKeys.set(key, at.getTime());
            logEvent({ kind: 'encounter', a: arriver, b: witness, place, at: at.toISOString() });
        }
        // 只留最近两分钟：同一拍里的重复已经拦住了，更老的键不可能再撞上。
        if (encounterKeys.size > 200) {
            for (const [key, stamp] of encounterKeys) {
                if (at.getTime() - stamp > 2 * 60 * 1000)
                    encounterKeys.delete(key);
            }
        }
    }

    /** 压缩：事件与幂等账；超过 1 万行或最老一条超过 3 天才动。记账本不动。 */
    function compactLogs(options = {}) {
        const force = options === true || (options && options.force === true);
        if (!force && Date.now() - lastCompact < COMPACT_INTERVAL_MS)
            return { ok: true, skipped: true };
        lastCompact = Date.now();
        const events = compactJsonl(eventsFile, { maxLines: LOG_MAX_LINES, maxAgeDays: LOG_MAX_AGE_DAYS });
        const applied = compactJsonl(appliedFile, { maxLines: LOG_MAX_LINES, maxAgeDays: LOG_MAX_AGE_DAYS });
        return { ok: true, events, applied };
    }

    // ---------- 幂等（T1.1） ----------

    /**
     * 同一 `action_id` 只生效一次。
     *
     * 三态：`started`（落盘后、执行前）、`done`（带结果）、`failed`（带错误）。
     * 为什么要有 `started`：模型调工具可能超时重试，宿主也可能在动作执行到一半时重启。
     *   - 有 `done` → 直接回放那条结果，世界不再改第二次；
     *   - 有 `started` 但没终态 → `INDETERMINATE`，因为世界到底改没改**不知道**，
     *     假装成功会让钱凭空多出来，假装失败会让她把同一件事做两遍。
     *   - 有 `failed` → 允许用同一个 id 重试（它没改世界）。
     * `recover()` 在进程启动时把遗留的 `started` 一次性标成 `indeterminate`。
     */
    function appliedIndex() {
        const index = new Map();
        for (const record of readJsonl(appliedFile)) {
            if (!record || !record.action_id)
                continue;
            index.set(record.action_id, record);
        }
        return index;
    }

    function recordApplied(entry) {
        appendLine(appliedFile, entry);
    }

    /**
     * 启动时的崩溃恢复：遗留的 `started` 一律标成 `indeterminate`。
     *
     * 只在启动时跑（网关启动、世界启动）。运行中不去猜：一个正在执行的动作
     * 本来就有一条 `started`，那不算崩溃。
     */
    function recover() {
        const index = appliedIndex();
        const days = (record) => {
            const at = Date.parse(record.at ?? '');
            return Number.isFinite(at) ? (Date.now() - at) / 86400000 : 0;
        };
        const fixed = [];
        for (const [actionId, record] of index) {
            if (record.state !== 'started' || days(record) > LOG_MAX_AGE_DAYS)
                continue;
            recordApplied({
                action_id: actionId,
                agent: record.agent,
                action: record.action,
                state: 'indeterminate',
                recoveredAt: new Date().toISOString(),
                hint: '动作开始时进程退出过，世界可能改了一半；核对后用新的 action_id 重试',
            });
            fixed.push({ action_id: actionId, agent: record.agent, action: record.action });
        }
        return { ok: true, recovered: fixed.length, records: fixed };
    }

    /** 查一个 action_id 的历史；过期的当没有（24h 窗口）。 */
    function appliedOf(actionId) {
        if (!actionId)
            return undefined;
        const record = appliedIndex().get(actionId);
        if (!record)
            return undefined;
        const at = Date.parse(record.at ?? record.recoveredAt ?? '');
        if (Number.isFinite(at) && Date.now() - at > ACTION_TTL_MS)
            return undefined;
        return record;
    }

    // ---------- 动作 ----------

    /**
     * 当前是不是一个「能改世界」的回合。
     *
     * `slot` 和 `manual` 算。`user`（跟主人说话）和 `summary`（日结总结）都不算——
     * 以前这里写的是 `kind !== 'user'`，加了 summary 之后会把总结回合误判成世界回合，
     * 于是「写个日记」也能出门买东西。改成**白名单**。
     *
     * manual（城主小钟）为什么算：它就是「主人现在想看她们过一轮」，当然要能出门买卖。
     */
    const isWorldTurn = (turn) => turn.kind === 'slot' || turn.kind === 'manual';

    /**
     * 这个回合算不算「过了一天」，要日结（发零花、交租）。
     *
     * - `user` 不算：那只是跟主人说了句话，不该提前发钱。
     * - `summary` 算：日结总结本来就是一天的收尾，账就该在这里结。
     * - `manual` **不算**（T2.6）：城主小钟是手动多看一轮，不是又过了一天。
     *   要是它日结，主人多点几次就能凭空变出零花——那比「多聊两句拿 AP」更糟。
     *
     * **注意（T15 之后）**：`manual` 虽然不日结，但它**吃米**（`eatsMeal`）——
     * 「过了一轮日子」就该吃饭，这是两个不同的判据，以前混成一个 `isLivingTurn`，
     * 于是「summary 吃、manual 不吃」正好反了（二阶 §0-2）。
     */
    const isLivingTurn = (turn) => settlesDaily(turn);

    /**
     * 看状态：**只读**，一个字节都不落盘。
     *
     * 以前它顺手 `openTurn()` + `settle()`，于是「控制台刷新一下」「冒烟探测一下」
     * 就在 `turns/` 里留下一个回合、甚至提前发零花——那是 bug，不是特性（T1.4）。
     * 现在没有开着的回合就按 user / AP 0 报，和真正开一个 user 回合看到的完全一致。
     */
    function state(id) {
        // ensure() 是**幂等补种**：只在缺 map/shops/settings/presence/status 时写，
        // 一个建好的世界它一个字节都不落。留在这里是为了新世界第一次被看时就有地图，
        // 而不是等第一个动作才「凭空出现」。——它以前顺手做的 openTurn/settle 才是 bug。
        ensure();
        const turn = peekTurn(id);
        const s = status(id);
        const here = presence()[id]?.place ?? turn?.place;
        const at = here ? place(here) : undefined;
        return {
            ok: true,
            agent: id,
            place: at
                ? { id: at.id, name: at.name, kind: at.kind }
                : { id: here ?? null, name: here ?? null, kind: 'unknown' },
            ap: turn?.ap ?? 0,
            turnKind: turn ? (turn.kind ?? 'slot') : 'user',
            ...(turn?.slotKey ? { slotKey: turn.slotKey } : {}),
            rice: s.rice,
            money: s.money,
            stamps: s.stamps,
            bag: bagState(id).items,
            hungry: s.rice <= 0,
            ledgerBrief: ledgerBriefForAgent(worldDir, id, 6),
            here: here ? whoIsAt(here).filter((x) => x !== id) : [],
            neighbors: here ? neighbors(here) : [],
        };
    }

    /**
     * 执行一个动作。
     *
     * `options.actionId`（也接受 `args.action_id`）给了就走幂等：同 id 的
     * 写动作只生效一次，重放返回第一次的结果并带 `replayed: true`。
     */
    function act(id, action, args = {}, options = {}) {
        ensure();
        /**
         * 回合参数**只从 options 来，绝不从 body 来**。
         *
         * body 是模型能完全控制的东西：如果允许它传 `kind: 'slot'`，任何拿着自己 token
         * 的居民都能给自己开一个满 AP 的回合——「AP 只能来自节奏表」这个前提当场作废。
         * 调度器走的是「先写好 turns/<id>.json 再叫醒」，引擎读文件，不读 body。
         *
         * `action_id` 是唯一的例外：它只是去重键，不改变权限。
         */
        const actionId = normalizeActionId(options.actionId ?? args.action_id ?? args.actionId);
        const guarded = Boolean(actionId) && TRACKED_ACTIONS.has(action);
        if (guarded) {
            const prior = appliedOf(actionId);
            if (prior) {
                if (prior.state === 'done')
                    return { ...(prior.result ?? {}), replayed: true, actionId };
                if (prior.state === 'indeterminate')
                    return {
                        error: 'INDETERMINATE',
                        actionId,
                        hint: '这个动作上次执行到一半就中断了，世界可能已经改了。核对状态后用新的 action_id 重试。',
                    };
                if (prior.state === 'started')
                    return {
                        error: 'IN_FLIGHT',
                        actionId,
                        hint: '同一个 action_id 正在执行；等它结束，或者换一个 action_id。',
                    };
                // failed：动作没有副作用（世界没改），允许用同一个 id 重试
            }
            appendLine(appliedFile, { action_id: actionId, agent: id, action, state: 'started' });
        }
        let result;
        try {
            result = run();
        }
        catch (error) {
            if (guarded)
                appendLine(appliedFile, { action_id: actionId, agent: id, action, state: 'failed', error: String(error?.message ?? error) });
            throw error;
        }
        if (guarded) {
            if (result && result.error)
                appendLine(appliedFile, { action_id: actionId, agent: id, action, state: 'failed', error: result.error });
            else
                appendLine(appliedFile, { action_id: actionId, agent: id, action, state: 'done', result });
            return { ...result, actionId };
        }
        return result;

        function run() {
            if (READ_ONLY_ACTIONS.has(action))
                return readOnly();
            const turn = openTurn(id, options);
            if (turn.refused) {
                return {
                    error: 'TURN_CLOSED',
                    slotKey: turn.slotKey,
                    turnKind: turn.kind,
                    hint: '这一段回合已经结束了，不会再开一次；等下一个钟点。',
                };
            }
            turn.place = presence()[id]?.place ?? turn.place;
            const here = turn.place;
            const s = status(id);
            const price = shopCatalog('rice-shop');
            // T16：价格与库存上限的唯一真相是 `economy`（`shops.json` 的 price 只是投影）
            const economy = resolveEconomy(worldDir);

            // 主人说话的回合只能聊，不能动世界：不然「多聊两句」就是免费行动力。
            if (!isWorldTurn(turn) && WRITE_ACTIONS.has(action)) {
                return {
                    error: turn.kind === 'summary' ? 'SUMMARY_TURN' : 'USER_TURN',
                    ap: turn.ap,
                    turnKind: turn.kind,
                    hint: turn.kind === 'summary'
                        ? '这是日结的总结回合：只能回顾今天、写日记，不能再出门、买东西、说话或寄信。'
                        : '这是跟主人说话的回合，不能出门、买东西、说话或寄信；下一轮再行动。',
                };
            }
            // 总结回合连 wait 也不给：wait 是「把行动值烧掉、提前收工」，而总结回合压根没发行动值，
            // 让她用它收工等于变相给了个 end。总结完直接 end。
            if (turn.kind === 'summary' && SUMMARY_ACTIONS.has(action)) {
                return {
                    error: 'SUMMARY_TURN',
                    ap: turn.ap,
                    turnKind: turn.kind,
                    hint: '总结回合不需要 wait：写完日记直接 end 就行。',
                };
            }

            const need = (ap) => {
                if (turn.ap < ap)
                    return { error: 'NO_AP', ap: turn.ap, need: ap };
                return undefined;
            };
            const spend = (ap) => { turn.ap -= ap; };

            switch (action) {
                case 'go': {
                    const target = String(args.place ?? '');
                    const road = (map()?.roads ?? []).find((r) => r.from === here && r.to === target);
                    if (!road)
                        return { error: 'NOT_CONNECTED', from: here, neighbors: neighbors(here) };
                    const poor = need(road.ap);
                    if (poor)
                        return poor;
                    spend(road.ap);
                    turn.place = target;
                    const p = presence();
                    p[id] = { place: target, at: new Date().toISOString() };
                    writeJson(presenceFile, p);
                    saveTurn(turn);
                    // T4.2b：`witnesses` = 到达时已经在这个地点的人。
                    // 关系投影靠它算「见过几次」（注意：T4.3 的可见性**不用**它，那是另一回事）。
                    const seen = whoIsAt(target).filter((x) => x !== id);
                    logEvent({ kind: 'arrive', agent: id, place: target, witnesses: seen });
                    // T4.5c：先在场的人次日知道「有人来过」（同一次到达已经在 arrive 里算过关系）
                    logEncounter(id, seen, target, turn);
                    return {
                        ok: true, at: target, ap: turn.ap,
                        seen,
                        neighbors: neighbors(target),
                    };
                }
                case 'buy': {
                    const at = place(here);
                    if (!at || at.kind !== 'shop')
                        return { error: 'NOT_HERE', at: here };
                    const item = String(args.item ?? 'rice');
                    const qty = Math.max(1, Math.min(MAX_QTY, Number(args.qty ?? 1) || 1));
                    const entry = price[item];
                    if (!entry)
                        return { error: 'NO_STOCK', item };
                    const poor = need(1);
                    if (poor)
                        return poor;
                    if (entry.stock < qty)
                        return { error: 'NO_STOCK', item, stock: entry.stock };
                    // T16：单价以 `economy` 为准。老世界没配过 `economy.ricePrice` 时，
                    // `resolveEconomy` 会退到货架上那个价，所以「改价目表」照旧有效。
                    const unit = item === 'rice'
                        ? economy.ricePrice
                        : item === 'stamp' ? economy.stampPrice : entry.price;
                    const cost = Math.round(Number(unit) * qty * 100) / 100;
                    if (s.money < cost)
                        return { error: 'NO_MONEY', money: s.money, cost };
                    // I 系列：items.json 里的新商品进背包（米/邮票仍走老字段）；背包满了不扣钱。
                    const isCustom = item !== 'rice' && item !== 'stamp';
                    if (isCustom) {
                        const fit = canAddToBag(readBag(id), item, qty);
                        if (!fit.ok)
                            return fit;
                    }
                    spend(1);
                    s.money = Math.round((s.money - cost) * 100) / 100;
                    if (item === 'rice')
                        s.rice += qty;
                    if (item === 'stamp')
                        s.stamps += qty;
                    saveStatus(id, s);
                    entry.stock -= qty;
                    const allShops = shops();
                    allShops['rice-shop'].items[item] = entry;
                    writeJson(shopsFile, allShops);
                    if (isCustom)
                        writeBag(id, addToBag(readBag(id), item, qty));
                    saveTurn(turn);
                    // T17 / T18：钱进城，一次消费只留**一条** `to:'city'` 的账。
                    //   - 米：直接记在 `buy` 行上（`to:'city'` + `amount`）；
                    //   - 邮票：另记 `postage`，`buy` 行**不带** `to:'city'`——
                    //     两条都带就是邮资进城两次，和「letter 补一条 logEvent」是同一类错误。
                    if (item === 'stamp') {
                        appendLine(ledgerFile, { kind: 'buy', agent: id, item, qty, cost });
                        appendLine(ledgerFile, { kind: 'postage', agent: id, qty, amount: cost, to: 'city' });
                        addCityBalance(worldDir, cost);
                    }
                    else {
                        appendLine(ledgerFile, { kind: 'buy', agent: id, item, qty, cost, to: 'city', amount: cost });
                        addCityBalance(worldDir, cost);
                    }
                    return { ok: true, item, qty, cost, money: s.money, rice: s.rice, stamps: s.stamps, ap: turn.ap, ...(isCustom ? { bag: bagState(id).items } : {}) };
                }
                case 'talk': {
                    const to = String(args.to ?? '');
                    if (!whoIsAt(here).includes(to))
                        return { error: 'NOT_HERE', to, here };
                    const poor = need(1);
                    if (poor)
                        return poor;
                    spend(1);
                    const spoken = String(args.text ?? '').slice(0, 500);
                    inboxOf(to, { from: id, kind: 'talk', text: spoken, place: here });
                    keepSpeech(id, { kind: 'talk', to, place: here, text: spoken });
                    saveTurn(turn);
                    return { ok: true, delivered: true, ap: turn.ap };
                }
                case 'letter': {
                    const to = String(args.to ?? '');
                    if (s.stamps < 1)
                        return { error: 'NO_STAMP', stamps: 0 };
                    const poor = need(1);
                    if (poor)
                        return poor;
                    spend(1);
                    s.stamps -= 1;
                    saveStatus(id, s);
                    inboxOf(to, { from: id, kind: 'letter', text: String(args.text ?? '').slice(0, 2000), place: here });
                    keepSpeech(id, { kind: 'letter', to, place: here, text: String(args.text ?? '').slice(0, 2000) });
                    saveTurn(turn);
                    // 事件已经由 inboxOf 记过了（它统一给 talk/letter 落一条）。这里**不要**再补一条：
                    // 补了之后一封信在 events.jsonl 里出现两次，检查点的「寄信：N 封」就是两倍。
                    return { ok: true, delivered: true, stamps: s.stamps, ap: turn.ap };
                }
                /**
                 * T19 / D-53：**只做转移，不做交易**。
                 *
                 * 定价、议价、赊账全不做（D-38 把交易整块后移到三阶 T47–T50）。
                 * 这里只回答一个问题：「我手上这两袋米现在在他手上」——原子、可复算、可追溯。
                 */
                case 'give': {
                    const to = String(args.to ?? '');
                    if (!to || to === id)
                        return { error: 'SELF_GIVE', to };
                    if (!agents().includes(to))
                        return { error: 'NO_SUCH_AGENT', to };
                    if (!whoIsAt(here).includes(to))
                        return { error: 'NOT_HERE', to, here };
                    const item = String(args.item ?? 'rice');
                    if (item !== 'rice' && item !== 'money') {
                        // I 系列：背包里的道具可以送给同地点的人（礼物 / 分零食）。
                        const def = worldItems().items.find((x) => x.id === item);
                        if (!def)
                            return { error: 'BAD_ITEM', item };
                        const giftQty = Number(args.qty ?? 1);
                        if (!Number.isInteger(giftQty) || giftQty <= 0 || giftQty > 20)
                            return { error: 'BAD_QTY', item, qty: args.qty };
                        const bag = readBag(id);
                        if ((bag.slots[item] || 0) < giftQty)
                            return { error: 'NO_STOCK', item, have: bag.slots[item] || 0 };
                        const otherBag = readBag(to);
                        const fit = canAddToBag(otherBag, item, giftQty);
                        if (!fit.ok)
                            return { error: 'INVENTORY_FULL', to };
                        const poorItem = need(1);
                        if (poorItem)
                            return poorItem;
                        spend(1);
                        writeBag(id, takeFromBag(bag, item, giftQty));
                        writeBag(to, addToBag(otherBag, item, giftQty));
                        saveTurn(turn);
                        appendLine(ledgerFile, { kind: 'give', agent: id, to, item, qty: giftQty });
                        logEvent({ kind: 'give', agent: id, to, item, qty: giftQty, place: here });
                        return { ok: true, to, item, qty: giftQty, ap: turn.ap, bag: bagState(id).items };
                    }
                    const qty = Number(args.qty ?? 1);
                    if (!Number.isInteger(qty) || qty <= 0)
                        return { error: 'BAD_QTY', qty: args.qty };
                    const cap = item === 'rice' ? 5 : 100;
                    if (qty > cap)
                        return { error: 'BAD_QTY', item, qty, max: cap };
                    if (item === 'rice' && (Number(s.rice) || 0) < qty)
                        return { error: 'NO_STOCK', item, have: s.rice };
                    if (item === 'money' && (Number(s.money) || 0) < qty)
                        return { error: 'NO_MONEY', money: s.money, cost: qty };
                    const poor = need(1);
                    if (poor)
                        return poor;
                    // 先扣自己、再写对方；第二步失败就把第一步写回。
                    // 跨两个 home 的两步没有事务，所以「回滚 + 明确报错」比「假装成功」诚实：
                    // 世界可能只改了一半，模型必须知道这一点才能决定要不要重试。
                    const before = { rice: s.rice, money: s.money };
                    if (item === 'rice')
                        s.rice -= qty;
                    else
                        s.money = Math.round((s.money - qty) * 100) / 100;
                    saveStatus(id, s);
                    try {
                        const other = status(to);
                        if (item === 'rice')
                            other.rice = (Number(other.rice) || 0) + qty;
                        else
                            other.money = Math.round(((Number(other.money) || 0) + qty) * 100) / 100;
                        saveStatus(to, other);
                    }
                    catch (error) {
                        s.rice = before.rice;
                        s.money = before.money;
                        saveStatus(id, s);
                        logEvent({ kind: 'give/failed', agent: id, to, item, qty, error: String(error?.message ?? error) });
                        return { error: 'GIVE_PARTIAL', to, item, qty };
                    }
                    spend(1);
                    saveTurn(turn);
                    appendLine(ledgerFile, {
                        kind: 'give', agent: id, to, item, qty,
                        ...(item === 'money' ? { amount: qty } : {}),
                    });
                    logEvent({ kind: 'give', agent: id, to, item, qty, place: here });
                    return { ok: true, to, item, qty, money: s.money, rice: s.rice, ap: turn.ap };
                }
                /**
                 * T20 / D-54：给城主递话。
                 *
                 * 落**家目录** `outbox/<day>.jsonl`，不建世界级 `outbox/`——
                 * 35 §4 已经把 `outbox/` 登记在居民家，`my:outbox/…` 也早就在写入白名单里。
                 * 再造一个世界级目录，等于「她递出去的」有两个家。
                 *
                 * **不花邮票**：邮票是居民之间的邮政成本；城主不在这个世界里，
                 * 收她的邮资等于对影子收费。也**不进** `inbox` / `events` / 关系投影。
                 */
                case 'to-lord': {
                    const text = String(args.text ?? '').trim().slice(0, 500);
                    if (!text)
                        return { error: 'NO_TEXT' };
                    const poor = need(1);
                    if (poor)
                        return poor;
                    spend(1);
                    const day = turn.day ?? today();
                    appendLine(homePath(id, `outbox/${day}.jsonl`), { text, read: false });
                    saveTurn(turn);
                    return { ok: true, delivered: true, day, ap: turn.ap };
                }
                case 'use': {
                    // I 系列：用一个背包里的道具。不扣 AP（东西已经花钱买了）。
                    // 效果由 items.json 的 effect 决定：ap（本回合行动值）/ flavor（纯描述）。
                    const itemId = String(args.item ?? '').trim();
                    const bag = readBag(id);
                    if (!itemId || !bag.slots[itemId])
                        return { error: 'NO_ITEM', item: itemId, bag: bagState(id).items };
                    const def = worldItems().items.find((x) => x.id === itemId);
                    if (!def)
                        return { error: 'UNKNOWN_ITEM', item: itemId };
                    if (def.effect.type === 'ap') {
                        const baseAp = Number(economy.ap) || DEFAULT_AP;
                        const cap = baseAp + (Number(def.effect.capAboveBase) || 0);
                        const used = Number(turn.usedItems?.[itemId] || 0);
                        if (used >= (Number(def.effect.perTurnLimit) || 1))
                            return { error: 'ITEM_LIMIT', item: itemId, perTurnLimit: def.effect.perTurnLimit || 1 };
                        if (turn.ap >= cap)
                            return { error: 'AP_CAP', item: itemId, ap: turn.ap, cap };
                        turn.ap = Math.min(cap, turn.ap + def.effect.amount);
                        turn.usedItems = { ...(turn.usedItems || {}), [itemId]: used + 1 };
                        saveTurn(turn);
                        writeBag(id, takeFromBag(bag, itemId, 1));
                        return { ok: true, item: itemId, name: def.name, effect: { type: 'ap', amount: def.effect.amount }, ap: turn.ap, bag: bagState(id).items };
                    }
                    // flavor（以及没有专门结算逻辑的效果类型）：消耗一个，回一句描述。
                    writeBag(id, takeFromBag(bag, itemId, 1));
                    return { ok: true, item: itemId, name: def.name, effect: { type: def.effect.type || 'flavor' }, line: def.effect.line || def.desc || '', bag: bagState(id).items };
                }
                case 'mail': {
                    const messages = readInbox(id);
                    markInboxRead(id);
                    return { ok: true, messages: messages.slice(-5), ap: turn.ap };
                }
                case 'wait': {
                    turn.ap = 0;
                    saveTurn(turn);
                    return closeTurn(turn, 'wait');
                }
                case 'end':
                case 'end_turn':
                    return closeTurn(turn, 'model');
                default:
                    return { error: 'UNKNOWN_ACTION', action };
            }
        }

        /** 只读动作的答案：不 openTurn、不写 turns/events、不结算。 */
        function readOnly() {
            if (action === 'state' || action === 'map')
                return state(id);
            if (action === 'bag')
                return bagState(id);
            if (action === 'ledger') {
                return {
                    ok: true,
                    agent: id,
                    money: status(id).money,
                    note: '只含你自己的账目流水；别人的余额不在这里。',
                    entries: ledgerRowsForAgent(worldDir, id, 20),
                };
            }
            // look
            const turn = peekTurn(id);
            const here = presence()[id]?.place ?? turn?.place ?? map()?.start ?? null;
            const at = here ? place(here) : undefined;
            const price = shopCatalog('rice-shop');
            return {
                ok: true,
                place: at ? { id: at.id, name: at.name, kind: at.kind } : { id: here, name: here, kind: 'unknown' },
                here: whoIsAt(here).filter((x) => x !== id),
                shop: at && at.kind === 'shop' ? price : undefined,
                ap: turn?.ap ?? 0,
            };
        }
    }

    // ---------- 收件箱 ----------

    function inboxFile(id) {
        return homePath(id, 'inbox.jsonl');
    }

    /**
     * T4.2b：**她说过的话**自己留一份。
     *
     * 以前只有收件人那边有留底——她想回顾自己说过什么，得去翻别人的信箱，
     * 而 `town:` 只给看 `public`，等于翻不到。现在两边都全。
     *
     * 单独存、不进摘要：摘要是事实流水（「跟谁说了话」），原话会随轮次累积、
     * 把 200 字封顶占满。她要看就自己 `read_file my:speech/<day>.jsonl`。
     */
    function speechFile(id, day) {
        return homePath(id, `speech/${day}.jsonl`);
    }
    function keepSpeech(id, message) {
        try {
            appendLine(speechFile(id, today()), {
                kind: message.kind,
                to: message.to,
                place: message.place,
                text: message.text,
            });
        }
        catch { /* 留不下自己的话不该挡住发送 */ }
    }
    function readInbox(id) {
        return readJsonl(inboxFile(id)).filter((m) => !m.read);
    }
    /**
     * 标记已读：整文件重写，所以走原子写。
     *
     * 以前这里有两个坑：直写（写到一半被杀就剩半截）和**丢掉已读的信**
     * （拿 `readInbox()` 的未读列表当全文重写）。现在保留全部行，只翻未读那几条。
     */
    function markInboxRead(id) {
        const file = inboxFile(id);
        const all = readJsonl(file);
        if (!all.some((m) => !m.read))
            return;
        const text = all.map((m) => JSON.stringify(m.read ? m : { ...m, read: true, readAt: new Date().toISOString() })).join('\n') + '\n';
        writeTextAtomic(file, text);
    }
    function inboxOf(id, message) {
        appendLine(inboxFile(id), { read: false, ...message });
        // 事件里带上 place：回合摘要（T4.1）和关系投影（T4.2）都要知道「在哪儿说的」。
        // **这条也是 talk/letter 唯一的事件来源**——调用方不要再补 logEvent，
        // 以前 letter 补了一条，结果每封信在事件流里出现两次、检查点「寄信：N 封」翻倍。
        logEvent({ kind: message.kind, to: id, from: message.from, place: message.place });
    }

    // ---------- 承诺（T4.4） ----------

    /**
     * 承诺的入口：`add` / `done` / `list`。
     *
     * 只允许对**镇上真实存在的居民**承诺（`agents()`）——否则她会记下
     * 「答应了一个不存在的人」，到期后变成一条永远查不清的失信。
     * 也不许对自己承诺：那不叫承诺，叫打算。
     */
    function promiseAction(id, body = {}) {
        const home = homeOf(id);
        const action = String((body && body.action) || 'list');
        if (action === 'list')
            return { ok: true, items: openPromises(home) };
        if (action === 'add') {
            const to = String(body.to ?? '').trim();
            /**
             * T27 / D-56：`to: 'me'` 是**自留提醒**，不是「对谁承诺」。
             *
             * 所以跳过 `agents()` 校验与 `SELF_PROMISE`——那两条是为「欠别人的债」定的规矩，
             * 用在便条上会把「提醒自己明天买米」判成非法。代价是 `remind` 变成必填：
             * 没说什么时候响的便条永远不会被看见。
             */
            if (to !== 'me') {
                if (to && !agents().includes(to))
                    return { error: 'NO_SUCH_AGENT', to };
                if (to === id)
                    return { error: 'SELF_PROMISE' };
            }
            const result = addPromise(home, { to, what: body.what, due: body.due, today: today(), remind: body.remind });
            if (!result.ok)
                return { error: result.error };
            return { ok: true, id: result.item.id, item: result.item, duplicate: Boolean(result.duplicate) };
        }
        if (action === 'done') {
            const result = closePromise(home, { id: body.id });
            if (!result.ok)
                return { error: result.error };
            return { ok: true, item: result.item };
        }
        return { error: 'UNKNOWN_ACTION', action };
    }

    return {
        ensure, state, act, openTurn, readInbox, isWorldTurn,
        recover, compactLogs, appliedOf, settle, promise: promiseAction,
        /**
         * T15a：**统一收尾入口**。
         *
         * 插件侧的超时收尾（`waitTurnClosed` / `closeTurnFile`）必须走这条，
         * 不许再自己写 `closedAt`——那会让「超时的那一拍」既不吃米也不交租。
         * 两个进程不能共享实例，所以插件用的是同一个模块级函数 `closeTurnOnDisk`，
         * 这里只是把它挂到引擎上，让调用方有个一致的名字。
         */
        closeTurn: (id, reason = 'engine') => closeTurnOnDisk({ worldDir, homeOf, agent: id, reason }),
        // T16：经济参数与货架。控制台只调引擎，不自己写盘（否则会和回合里的 buy 互相盖掉）。
        economy: () => resolveEconomy(worldDir),
        updateEconomy: (patch) => updateEconomy(worldDir, patch),
        updateShops: (patch) => updateShops(worldDir, patch),
        restock: () => restockShops({ worldDir }),
        // T17：城主钱包（只收不发；对账只报不修）
        city: () => ensureCity(worldDir),
        reconcileCity: () => reconcileCity(worldDir),
        // T15b：拆开的两半，给插件与单测直接用
        eatMeal: (id, turn) => eatMeal({ worldDir, homeOf, agent: id, turn }),
        settleDaily: (id, day) => settleDaily({ worldDir, homeOf, agent: id, day: day ?? today() }),
        grantAllowance: (id, amount, note) => grantAllowance({ worldDir, homeOf, agent: id, amount, note }),
    };
}

/** action_id 的形状：会被当成日志键和去重键，所以不接受空串、超长和奇怪字符。 */
function normalizeActionId(value) {
    if (typeof value !== 'string')
        return undefined;
    const id = value.trim();
    if (!id || id.length > 120)
        return undefined;
    if (!/^[\w.:-]+$/.test(id))
        return undefined;
    return id;
}
