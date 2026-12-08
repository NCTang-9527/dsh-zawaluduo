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

const DEFAULT_AP = 10;
const DEFAULT_RICE_PRICE = 5;
const DEFAULT_STAMP_PRICE = 2;
const DEFAULT_ALLOWANCE = 10;
/** 房租（元/天，T2.4）。按「当日钟数 ÷ 计划钟数」折算后收。 */
const DEFAULT_RENT_PER_DAY = 3;
const MAX_QTY = 5;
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
const WRITE_ACTIONS = new Set(['go', 'buy', 'talk', 'letter']);
/** summary 回合额外也不许做的：这些不是「改世界」，但同样不属于「今天总结一下」。 */
const SUMMARY_ACTIONS = new Set(['go', 'buy', 'talk', 'letter', 'wait']);
/**
 * 会改世界、因而需要幂等保护的动作。只读动作（state / look / map / mail）不记，
 * 它们重放一次没有副作用，记了反而会用旧快照盖掉当下的真实状态。
 */
const TRACKED_ACTIONS = new Set(['go', 'buy', 'talk', 'letter', 'wait', 'end', 'end_turn']);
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
            writeJson(settingsFile, { ap: DEFAULT_AP, allowance: DEFAULT_ALLOWANCE, mealsPerDay: 1 });
        }
        const presence = readJson(presenceFile) ?? {};
        const map = readJson(mapFile);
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
                writeJson(statusFile, { rice: 3, money: DEFAULT_ALLOWANCE, stamps: 1, lastSettle: today() });
                touched = true;
            }
        }
        if (touched)
            writeJson(presenceFile, presence);
    }

    // ---------- 读 ----------

    const map = () => readJson(mapFile);
    const presence = () => readJson(presenceFile) ?? {};
    const shops = () => readJson(shopsFile) ?? {};
    const settings = () => ({
        ap: DEFAULT_AP,
        allowance: DEFAULT_ALLOWANCE,
        mealsPerDay: 1,
        // T2.4：房租（元/天）。默认 3；只在关回合结账时收，按当日钟数比例折。
        rentPerDay: DEFAULT_RENT_PER_DAY,
        // 计划钟数：决定房租的分母。引擎不认识插件的节奏表，
        // 所以插件每次开拍前会把它写进 world settings（`writeBeatTimes`）。
        beatTimes: [],
        ...(readJson(settingsFile) ?? {}),
    });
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
        turn.closedAt = new Date().toISOString();
        turn.closeReason = reason;
        saveTurn(turn);
        logEvent({ kind: 'turn/close', agent: turn.id, reason, ap: turn.ap, slotKey: turn.slotKey });
        // 关回合即结账。`user` 回合不算（半夜聊两句不该发钱），
        // `manual` 也不算（城主小钟不是新的一天）——判断在 isLivingTurn 里。
        if (isLivingTurn(turn))
            settle(turn.id);
        return { ok: true, turnEnd: true, reason, ap: turn.ap };
    }

    // ---------- 每天结算 / 房租（T2.4） ----------

    /**
     * 结算：吃米、发零花、交房租。
     *
     * 三条口径（2026-12-06 定）：
     *   - **米按天数**：跨了几天吃几袋，没有就饿着（记 `hungry`）；
     *   - **零花当天首钟**：`allowance` 一天只发一次，靠 `lastSettle` 去重；
     *   - **房租按「当日钟数 ÷ 计划钟数」折算**：没跑的那几拍不收钱。
     *     「今天没开电脑」不该白交一天房租。
     *
     * 房租进 `<world>/settings.json` 的 `rentPerDay`（默认 3），
     * 收款方是 `city`——T6.7 的城主钱包以后再接，现在只记账。
     */
    function settle(id) {
        const s = status(id);
        const day = today();
        if (s.lastSettle === day)
            return s;
        const last = Date.parse(`${s.lastSettle}T00:00:00`);
        const nowMs = Date.parse(`${day}T00:00:00`);
        const days = Number.isFinite(last) ? Math.max(0, Math.round((nowMs - last) / 86400000)) : 1;
        const meals = Math.max(0, Math.min(days, 30));
        const eaten = Math.min(s.rice, meals);
        s.rice -= eaten;
        const hungry = meals > eaten;
        const cfg = settings();
        const allowance = cfg.allowance;
        if (allowance > 0) {
            s.money += allowance;
            appendLine(ledgerFile, { kind: 'allowance', agent: id, amount: allowance, days });
        }
        // 房租：按这一天真正跑过的拍数折。`settle` 只在关回合时调用，
        // 所以「今天跑了几拍」直接数名册；名册还没写（老世界）就按满额收。
        const rent = rentOf(cfg, id, day);
        if (rent > 0) {
            // 钱不够就欠着——先记负数，别静默免掉（免掉等于房租不存在）
            s.money -= rent;
            appendLine(ledgerFile, { kind: 'rent', agent: id, amount: rent, to: 'city', day });
        }
        s.lastSettle = day;
        saveStatus(id, s);
        if (hungry)
            logEvent({ kind: 'hungry', agent: id, rice: s.rice });
        if (rent > 0)
            logEvent({ kind: 'rent', agent: id, amount: rent });
        // T4.4：到期没做的承诺记一次失信。挂在 settle 上——它本来就是「跨天」的唯一时刻，
        // 不新增定时器；`lastSettle` 保证一天只扫一次，所以不会每天重复记。
        try {
            for (const item of sweepPromises(homeOf(id), { today: day }))
                logEvent({ kind: 'broken-promise', agent: id, to: item.to, what: item.what, due: item.due });
        }
        catch { /* 承诺出问题不该挡住结算 */ }
        return s;
    }

    /** 这一天的房租金额：满额按「跑过的拍 ÷ 计划拍」折。 */    function rentOf(cfg, id, day) {
        const perDay = Number(cfg.rentPerDay);
        if (!Number.isFinite(perDay) || perDay <= 0)
            return 0;
        const planned = Array.isArray(cfg.beatTimes) ? cfg.beatTimes.length : 0;
        if (planned <= 0)
            return 0;
        const ran = countRanBeatsOf(day, id);
        if (ran <= 0)
            return 0;
        const ratio = Math.min(1, ran / planned);
        return Math.round(perDay * ratio * 100) / 100;
    }

    /**
     * 这一天这个人真正跑过几拍（房租的分子）。
     *
     * 名册在 `<root>/data/roster/<world>/<day>.json`——注意它**不在 worldDir 底下**，
     * 而是和 `data/spend.json` 一样挂在世界根上（`plugin/lib/roster.mjs` 定的）。
     * 所以这里从 worldDir 往上退两层：`<root>/worlds/<world>` → `<root>`。
     *
     * **只数行动钟（slot / manual）**：日结钟（summary）也进名册（T2.2 要求每钟都记），
     * 但它不是「白天过日子」——房租买的是「今天在不在」，不该因为多写了一次日记就多收钱。
     *
     * 读不到就退回「1」——宁可少收，也别因为名册还没建就按满额收。
     */
    function countRanBeatsOf(day, id) {
        const rootDir = dirname(dirname(worldDir));
        const worldId = basename(worldDir);
        const file = rosterFile(rootDir, worldId, day);
        const roster = readJson(file);
        if (!roster || !roster.beats || typeof roster.beats !== 'object')
            return 1;
        let ran = 0;
        for (const beat of Object.values(roster.beats)) {
            if (!beat || (beat.kind !== 'slot' && beat.kind !== 'manual'))
                continue;
            const entry = beat.entries ? beat.entries[id] : undefined;
            if (entry && entry.status === 'ran')
                ran += 1;
        }
        // 名册里没有这个人（老数据）→ 当 1 拍，别按 0 免租
        return ran > 0 ? ran : 1;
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
     * 这个回合算不算「过了一天」，要结算（吃米、发零花、交租）。
     *
     * - `user` 不算：那只是跟主人说了句话，不该提前发钱。
     * - `summary` 算：日结总结本来就是一天的收尾，账就该在这里结。
     * - `manual` **不算**（T2.6）：城主小钟是手动多看一轮，不是又过了一天。
     *   要是它结算，主人多点几次就能凭空变出米和零花——那比「多聊两句拿 AP」更糟。
     */
    const isLivingTurn = (turn) => turn.kind === 'slot' || turn.kind === 'summary';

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
            hungry: s.rice <= 0,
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
            const price = shops()['rice-shop']?.items ?? {};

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
                case 'state':
                case 'map':
                    return state(id);
                case 'look': {
                    const at = place(here);
                    return {
                        ok: true,
                        place: at ? { id: at.id, name: at.name, kind: at.kind } : { id: here, name: here, kind: 'unknown' },
                        here: whoIsAt(here).filter((x) => x !== id),
                        shop: at && at.kind === 'shop' ? price : undefined,
                        ap: turn.ap,
                    };
                }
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
                    const cost = entry.price * qty;
                    if (s.money < cost)
                        return { error: 'NO_MONEY', money: s.money, cost };
                    spend(1);
                    s.money -= cost;
                    if (item === 'rice')
                        s.rice += qty;
                    if (item === 'stamp')
                        s.stamps += qty;
                    saveStatus(id, s);
                    entry.stock -= qty;
                    const allShops = shops();
                    allShops['rice-shop'].items[item] = entry;
                    writeJson(shopsFile, allShops);
                    saveTurn(turn);
                    appendLine(ledgerFile, { kind: 'buy', agent: id, item, qty, cost });
                    return { ok: true, item, qty, cost, money: s.money, rice: s.rice, stamps: s.stamps, ap: turn.ap };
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
            if (to && !agents().includes(to))
                return { error: 'NO_SUCH_AGENT', to };
            if (to === id)
                return { error: 'SELF_PROMISE' };
            const result = addPromise(home, { to, what: body.what, due: body.due, today: today() });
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
