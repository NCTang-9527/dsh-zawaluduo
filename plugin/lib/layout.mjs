/**
 * 路径唯一来源（T11.5）。
 *
 * 为什么要有这个文件：在这之前，「世界文件放在哪」这件事散在七八个地方——
 * `plugin/index.js` 里 `join(baseRoot(), 'data', 'usage.json')`、`roster.mjs` 里
 * `join(root, 'data', 'deadletter', world, 'dead.jsonl')`、`gateway/server.mjs` 里
 * `join(config.root, 'worlds', config.world)`……每一处都是一次「我记得路径长这样」。
 * 于是同一个目录被拼三遍，`data/` 下的四个子目录各写各的，改一次布局要全仓库搜。
 *
 * 现在只有这里知道布局。**其它模块一律 import 这里的函数，不许再拼路径字符串**
 * （`scripts/lint-layout.mjs` 会扫 `plugin/`、`gateway/`、`agent/`，命中就失败）。
 *
 * 三条约定：
 *
 *   1. **函数，不是常量表**。`worlds/<id>` 要拼 id，`homes/<a>/diary/<day>.md` 要拼两个；
 *      常量表只能覆盖不变的那一半，最后还是要有人在调用处 `join`。
 *   2. **世界根可以注入**。插件的根来自配置/环境变量，网关的根来自 `config.json`，
 *      单测的根来自临时目录——所以每个函数都以 `<root>` 为第一参数（或从别的函数拿），
 *      **不在这一层读环境变量**。谁来决定根，是调用方的事。
 *   3. **不建目录**。这里只回答「在哪」，建不建由 `lib/store.mjs` 的写入函数决定
 *      （读路径顺手 `mkdir` 会把读变成写，P0 那轮已经踩过）。
 *
 * 布局（相对世界根 `<root>`）：
 *
 *   <root>/zawaluduo.config.json     根配置（只读来源之一，插件以外不动它）
 *   <root>/settings.json             根级设置（节奏表、额度、token 上限）
 *   <root>/worlds/<w>/               世界目录
 *   <root>/tokens/<id>.token         居民网关 token（0600）
 *   <root>/data/                     **非世界**数据，按世界分子目录
 *   <root>/audit/<day>.jsonl         审计（插件 + 网关共用）
 *   <root>/run/<w>.<svc>.json        常驻服务的 pid 记录
 *   <root>/logs/<w>.<svc>.log        常驻服务的输出
 *   <root>/trash/                    删角色的回收站
 *   <root>/backup/                   重置/迁移前的备份
 *
 * `data/` 是整条布局里最容易被漏掉的一块：它**故意在 `worlds/` 之外**
 * （名册与死信按世界分，但不属于世界内容；备份与删除世界时不该被一起带走）。
 */

import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

/** 世界 id / 角色 id 形状：`worlds/<w>`、`homes/<id>` 都拿它当目录名。 */
const SAFE_ID = /^[\w.-]+$/;
/** 本地日 / 月份形状。 */
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;

/**
 * 校验一个 id 能不能当目录名。
 *
 * 不合法就抛：路径拼错比文件写错难查得多（写错时至少还有个报错，拼错是「文件不见了」）。
 * `.` 与 `..` 也拒——它们能逃出 `worlds/`。
 */
function assertId(value, what) {
    if (typeof value !== 'string' || !SAFE_ID.test(value) || value === '.' || value === '..')
        throw new Error(`BAD_${what.toUpperCase()}: ${JSON.stringify(value)}`);
    return value;
}

function assertDay(day, what = 'DAY') {
    if (typeof day !== 'string' || !DAY.test(day))
        throw new Error(`BAD_${what}: ${JSON.stringify(day)}`);
    return day;
}

function assertRoot(root) {
    if (typeof root !== 'string' || !root)
        throw new Error(`BAD_ROOT: ${JSON.stringify(root)}`);
    return root;
}

/** 显式检查日期形状，给调用方一个不抛的版本（读路径要「坏日期当没有」）。 */
export function isValidDay(value) {
    return typeof value === 'string' && DAY.test(value);
}

// ---------- 根级 ----------

/**
 * 插件根下面的一串固定名字（`<root>/<name>`）。
 *
 * 调用方写 `rootSettingsFile(root)`，而不是 `join(root, 'settings.json')`；
 * 这张表只是给这些函数与 lint 用的「名字清单」。
 */
export const ROOT_FILE = Object.freeze({
    /** 根级设置（节奏表、每日额度、token 上限、会话轮换开关）。 */
    settings: 'settings.json',
    /** token 账本（每拍用量，按 agent 分）。 */
    usage: 'usage.json',
    /** 旧账（名册之前那一版「哪拍跑过」，只读回退用）。 */
    legacySlots: 'slots.json',
    /** 每拍花费账本。 */
    spend: 'spend.json',
    /** 世界服务定义（跟 `<world>/services.json` 合并）。 */
    services: 'services.json',
    /** 网关默认配置（跟 `<world>/gateway.json` 合并）。 */
    gateway: 'gateway.json',
    /** 朋友圈配置。 */
    moments: 'moments.json',
    /** IM 中转桥：聊天 ↔ 世界/角色绑定（人手动配置，插件只读）。 */
    imBindings: 'im-bindings.json',
});

/** 根级设置：`<root>/settings.json`。 */
export function rootSettingsFile(root) {
    return join(assertRoot(root), ROOT_FILE.settings);
}

/** IM 中转桥绑定：`<root>/im-bindings.json`（剪贴板/运维手动改的根级配置文件）。 */
export function imBridgeConfigFile(root) {
    return join(assertRoot(root), ROOT_FILE.imBindings);
}

/** IM 中转桥的幂等账本与最近结果：`<root>/data/im-bridge.json`。 */
export function imBridgeStateFile(root) {
    return join(dataDir(root), 'im-bridge.json');
}

/** 根级 `data/` 目录（世界之外的数据）。 */
export function dataDir(root) {
    return join(assertRoot(root), 'data');
}

/** 会话归档报告目录：<root>/data/session-archive/（T08 / D-46）。 */
export function sessionArchiveDir(root) {
    return join(dataDir(root), 'session-archive');
}

/**
 * `data/` 下**单文件**的那几个（名册/死信是按世界分目录，见下）。
 *
 * @param {'usage'|'spend'|'slots'} name
 */
export function dataFile(root, name) {
    const known = { usage: ROOT_FILE.usage, spend: ROOT_FILE.spend, slots: ROOT_FILE.legacySlots };
    const file = known[name];
    if (!file)
        throw new Error(`BAD_DATA_FILE: ${JSON.stringify(name)}`);
    return join(dataDir(root), file);
}

/** token 账本：`<root>/data/usage.json`。 */
export function usageFile(root) {
    return dataFile(root, 'usage');
}

/** 每拍花费账本：`<root>/data/spend.json`。 */
export function spendFile(root) {
    return dataFile(root, 'spend');
}

/**
 * 故障登记簿：`<root>/data/faults.json`（T31 / D-19）。
 *
 * 为什么要有：以前出问题只有 `console.error`，重启一次就没了，而「她那一拍到底
 * 有没有结算」这种事只能靠翻日志猜。现在所有「不该发生但发生了」的事情都往这里记一条，
 * `/health` 直接把列表吐出来，`doctor.mjs` 与它共用口径（不做两套）。
 */
export function faultsFile(root) {
    return join(dataDir(root), 'faults.json');
}

/**
 * 观察者的花费账：`<root>/data/watch-spend.json`（T32 / D-62）。
 *
 * **故意和 `usage.json` 分开**：那份是居民的用量账，混进去之后
 * 「她今天花了多少」就再也答不准了。观察者是另一个钱包。
 */
export function watchSpendFile(root) {
    return join(dataDir(root), 'watch-spend.json');
}

/** 旧 slots 账：`<root>/data/slots.json`。 */
export function legacySlotsFile(root) {
    return dataFile(root, 'slots');
}

/** 审计：`<root>/audit/<day>.jsonl`。插件与网关共用这一个目录。 */
export function auditDir(root) {
    return join(assertRoot(root), 'audit');
}

export function auditFile(root, day) {
    return join(auditDir(root), `${assertDay(day)}.jsonl`);
}

/** 常驻服务的 pid 记录：`<root>/run/<world>.<service>.json`。 */
export function runDir(root) {
    return join(assertRoot(root), 'run');
}

export function runFile(root, world, service) {
    return join(runDir(root), `${assertId(world, 'world')}.${assertId(service, 'service')}.json`);
}

/** 常驻服务的输出：`<root>/logs/<world>.<service>.log`。 */
export function logDir(root) {
    return join(assertRoot(root), 'logs');
}

export function serviceLogFile(root, world, service) {
    return join(logDir(root), `${assertId(world, 'world')}.${assertId(service, 'service')}.log`);
}

/** 删角色的回收站：`<root>/trash/<world>-<agent>-<stamp>`。 */
export function trashDir(root) {
    return join(assertRoot(root), 'trash');
}

export function trashEntry(root, world, agent, stamp) {
    return join(trashDir(root), `${assertId(world, 'world')}-${assertId(agent, 'agent')}-${assertId(stamp, 'stamp')}`);
}

/** 重置/迁移前的备份：`<root>/backup/<name>`。 */
export function backupDir(root, name) {
    return join(assertRoot(root), 'backup', assertId(name, 'backup'));
}

/**
 * 观察者的家（T32 / D-62）：`<root>/watch`。
 *
 * **故意和 `worlds/` 平级**：观察者不是居民，没有 `homes/<id>`、不进角色列表、
 * 不被钟唤醒、不进抄本、不进网关。它只是「一个有 2–3 个只读工具的会话」，
 * 工具组合即权限（0.2.2-rc.5 没有只读权限档，D-35）。
 */
export function watchDir(root) {
    return join(assertRoot(root), 'watch');
}

export function watchFile(root, name) {
    assertRelName(name, 'WATCH_FILE');
    return join(watchDir(root), ...name.split('/'));
}

/** 根级配置文件（插件读、写它自己的那一份；守护进程面不动）。 */
export function rootConfigFile(root, name) {
    if (typeof name !== 'string' || !name || name.includes('/') || name.includes('\\'))
        throw new Error(`BAD_ROOT_FILE: ${JSON.stringify(name)}`);
    return join(assertRoot(root), name);
}

// ---------- 世界 ----------

/** 所有世界：`<root>/worlds`。 */
export function worldsDir(root) {
    return join(assertRoot(root), 'worlds');
}

/** 一个世界：`<root>/worlds/<w>`。 */
export function worldDir(root, world) {
    return join(worldsDir(root), assertId(world, 'world'));
}

/** 世界元数据：`<world>/world.json`。 */
export function worldMetaFile(root, world) {
    return join(worldDir(root, world), 'world.json');
}

/** 某世界的全部居民家：`<world>/homes`。见 `parseHomePath`。 */
export function homesDirOf(root, world) {
    return join(worldDir(root, world), 'homes');
}

/** 一个居民的家：`<world>/homes/<id>`。 */
export function homeDir(root, world, agent) {
    return join(homesDirOf(root, world), assertId(agent, 'agent'));
}

/** 家下的固定文件。 */
export const HOME_FILE = Object.freeze({
    meta: 'agent.json',
    personaJson: 'persona.json',
    persona: 'persona.md',
    who: 'who.md',
    prompt: 'prompt.md',
    status: 'status.json',
    inbox: 'inbox.jsonl',
    token: '.gateway-token',
    commitments: 'commitments.json',
});

/**
 * 家下的一个文件：`<world>/homes/<id>/<name>`。
 *
 * 名字来自 `HOME_FILE` 的封闭清单或调用方给的字面量（如 `diary/2026-12-07.md`）；
 * 含 `..` 或反斜杠的一律拒——这一层是给「自己人」用的，但它仍然是路径拼接点。
 * 用 `join` 而不是拼模板字符串：Windows 上反斜杠才对，`${a}/${b}` 在两边都能跑只是运气。
 */
export function homeFile(root, world, agent, name) {
    assertRelName(name, 'HOME_FILE');
    return join(homeDir(root, world, agent), ...name.split('/'));
}

/** 工作区（会话 cwd）：`<home>/workspace`。 */
export function workspaceDir(root, world, agent) {
    return homeFile(root, world, agent, 'workspace');
}

/** 日记：`<home>/diary/<day>.md`。 */
export function diaryFile(root, world, agent, day) {
    return homeFile(root, world, agent, `diary/${assertDay(day)}.md`);
}

/** 说说：`<home>/space/posts.jsonl`。 */
export function postsFile(root, world, agent) {
    return homeFile(root, world, agent, 'space/posts.jsonl');
}

/** 她自己的原话留底：`<home>/speech/<day>.jsonl`。 */
export function speechFile(root, world, agent, day) {
    return homeFile(root, world, agent, `speech/${assertDay(day)}.jsonl`);
}

/** 回合摘要：`<home>/turns/<day>-<HHMM>.md`（`T4.1`：文件名唯一，别用轮次号）。 */
export function turnSummaryDir(root, world, agent) {
    return homeFile(root, world, agent, 'turns');
}

export function turnSummaryFile(root, world, agent, name) {
    if (typeof name !== 'string' || !name || name.includes('/') || name.includes('\\'))
        throw new Error(`BAD_SUMMARY_NAME: ${JSON.stringify(name)}`);
    return homeFile(root, world, agent, `turns/${name}`);
}

/**
 * 抄本（T28 / D-58）：`<home>/transcript/<day>.jsonl`。
 *
 * 记忆块、检索、编年史三样东西的**唯一原料**。按天一个文件，好清理、好回读、
 * 坏一行不影响别的天。它**在居民家**，所以不进 `WORLD_FILE`。
 */
export function transcriptDir(root, world, agent) {
    return homeFile(root, world, agent, 'transcript');
}

export function transcriptFile(root, world, agent, day) {
    return homeFile(root, world, agent, `transcript/${assertDay(day)}.jsonl`);
}

/**
 * 她递给城主的话（T20 / D-54）：`<home>/outbox/<day>.jsonl`。
 *
 * **只留家目录这一份**。`worlds/<w>/outbox/<agent>/` 那套不建：同一件事有两个家，
 * 迟早对不上，而且要和 `says/`（城主来过）区分方向。
 */
export function outboxDir(root, world, agent) {
    return homeFile(root, world, agent, 'outbox');
}

export function outboxFile(root, world, agent, day) {
    return homeFile(root, world, agent, `outbox/${assertDay(day)}.jsonl`);
}

// ---------- 世界内（引擎与插件共用） ----------

/** 世界级单文件（引擎读写的那些）。 */
export const WORLD_FILE = Object.freeze({
    map: 'map.json',
    presence: 'presence.json',
    shops: 'shops.json',
    settings: 'settings.json',
    services: 'services.json',
    gateway: 'gateway.json',
    moments: 'moments.json',
    ledger: 'ledger.jsonl',
    events: 'events.jsonl',
    applied: 'applied.jsonl',
    /** 雾标记：同一次雾只记一条编年史用的去重键。 */
    fog: 'fog.json',
    /** 每个居民「上一次真的有过回合」的时刻（T3 · 三类间隔的判据）。 */
    seen: 'seen.json',
    /**
     * 城主钱包（T17 / D-51）。**只收不发**：房租、买米、邮资三条进账，
     * `balance` 必须恒等于 `Σ ledger[to === 'city']`（G2 的判据）。
     * 不加进这张表，`worldFile()` 会直接抛 `BAD_WORLD_FILE`。
     */
    city: 'city.json',
});

const WORLD_FILES = new Set(Object.values(WORLD_FILE));

/**
 * 世界级文件：`<world>/<name>`。
 *
 * 只收 `WORLD_FILE` 里的封闭清单——它是「世界根上有这么几个文件」的唯一答案，
 * 想加新文件就加到这里，而不是在调用处拼一个名字。
 */
export function worldFile(root, world, name) {
    if (!WORLD_FILES.has(name))
        throw new Error(`BAD_WORLD_FILE: ${JSON.stringify(name)}`);
    return join(worldDir(root, world), name);
}

/** 共享区：`<world>/shared`。 */
export function sharedDir(root, world) {
    return join(worldDir(root, world), 'shared');
}

/**
 * 共享区文件：`<world>/shared/<name>`（`world.md`、`lore/*.md`、`room/*`、`album/*`…）。
 *
 * 共享区里既有固定文件（`world.md`）也有用户自己放的文件，名字不封闭，
 * 但仍然要挡 `..` 与反斜杠——它是模型与游客都可能碰到的目录。
 */
export function sharedFile(root, world, name) {
    assertRelName(name, 'SHARED_FILE');
    return join(sharedDir(root, world), ...name.split('/'));
}

/** 世界设定：`<world>/shared/world.md`（城主段落由 `lib/citylord.mjs` 管块）。 */
export function worldMdFile(root, world) {
    return sharedFile(root, world, 'world.md');
}

/** 编年史：`<world>/chronicle/<day>.md`。 */
export function chronicleDir(root, world) {
    return join(worldDir(root, world), 'chronicle');
}

export function chronicleFile(root, world, day) {
    return join(chronicleDir(root, world), `${assertDay(day)}.md`);
}

/** 编年史的增量游标：`<world>/chronicle/.state.json`。 */
export function chronicleStateFile(root, world) {
    return join(chronicleDir(root, world), '.state.json');
}

/** 检查点：`<world>/checkpoints/<day>.json`。 */
export function checkpointsDir(root, world) {
    return join(worldDir(root, world), 'checkpoints');
}

export function checkpointFile(root, world, day) {
    return join(checkpointsDir(root, world), `${assertDay(day)}.json`);
}

/** 回合：`<world>/turns/<agent>.json`。 */
export function turnsDir(root, world) {
    return join(worldDir(root, world), 'turns');
}

export function turnFile(root, world, agent) {
    return join(turnsDir(root, world), `${assertId(agent, 'agent')}.json`);
}

/** 城主来找过她：`<world>/says/<agent>/<day>.jsonl`。 */
export function saysDir(root, world) {
    return join(worldDir(root, world), 'says');
}

export function saysDayDir(root, world, agent) {
    return join(saysDir(root, world), assertId(agent, 'agent'));
}

export function saysFile(root, world, agent, day) {
    return join(saysDayDir(root, world, agent), `${assertDay(day)}.jsonl`);
}

/** 雾标记：`<world>/fog.json`（同一次雾只记一条编年史用的去重键）。 */
export function fogMarkerFile(root, world) {
    return worldFile(root, world, WORLD_FILE.fog);
}

/** 「她上一次真的有过回合」：`<world>/seen.json`（T3 · 三类间隔的判据）。 */
export function seenFile(root, world) {
    return worldFile(root, world, WORLD_FILE.seen);
}

// ---------- data/（按世界分目录） ----------

/** 名册：`<root>/data/roster/<world>/<day>.json`。**故意在 worlds/ 之外**。 */
export function rosterDir(root, world) {
    return join(dataDir(root), 'roster', assertId(world, 'world'));
}

export function rosterFile(root, world, day) {
    return join(rosterDir(root, world), `${assertDay(day)}.json`);
}

/** 名册归档：`<root>/data/roster-archive/<world>/<YYYY-MM>/<day>.json`。 */
export function rosterArchiveDir(root, world, month) {
    return join(dataDir(root), 'roster-archive', assertId(world, 'world'), assertMonth(month));
}

export function rosterArchiveFile(root, world, day) {
    const name = assertDay(day);
    return join(rosterArchiveDir(root, world, name.slice(0, 7)), `${name}.json`);
}

/** 死信：`<root>/data/deadletter/<world>/dead.jsonl`。 */
export function deadLetterDir(root, world) {
    return join(dataDir(root), 'deadletter', assertId(world, 'world'));
}

export function deadLetterFile(root, world) {
    return join(deadLetterDir(root, world), 'dead.jsonl');
}

/** 相对名字：一段可以带 `/`、但不能以 `/` 开头、不能含 `..` 或反斜杠的路径。 */
function assertRelName(name, what) {
    if (typeof name !== 'string' || !name || name.startsWith('/') || name.includes('\\'))
        throw new Error(`BAD_${what}: ${JSON.stringify(name)}`);
    for (const part of name.split('/')) {
        if (!part || part === '.' || part === '..')
            throw new Error(`BAD_${what}: ${JSON.stringify(name)}`);
    }
    return name;
}

/**
 * 世界级文件的**不抛**版本，给「手上只有 worldDir」的旧模块用。
 *
 * `checkpoint.mjs`、`says.mjs` 这些模块的签名是 `(worldDir, …)`，不是 `(root, world, …)`；
 * 让它们整条链改签名会把测试和调用点全翻一遍。所以这里做一次**单向**的推导：
 * `worldDir` 必须是 `<root>/worlds/<w>` 的形状（按目录**结构**判断，不看目录存不存在——
 * 单测与新建的世界都还没建盘），`root` = `<w>` 的上两级。
 * 结构不对就返回 undefined，调用方退回自己拼（`says.mjs`、`checkpoint.mjs` 就这么用）。
 *
 * 注意：这是给存量代码收口用的，**新代码一律用 `(root, world, …)` 那组函数**。
 */
export function worldPathsFromDir(worldDir) {
    if (typeof worldDir !== 'string' || !worldDir)
        return undefined;
    const abs = resolve(worldDir);
    const world = basename(abs);
    const parent = dirname(abs);
    if (basename(parent) !== 'worlds' || world === '.' || world === '..' || dirname(parent) === parent)
        return undefined;
    const root = dirname(parent);
    return {
        world,
        root,
        file: (name) => worldFile(root, world, name),
        turnsDir: () => turnsDir(root, world),
        turnFile: (agent) => turnFile(root, world, agent),
        checkpointsDir: () => checkpointsDir(root, world),
        checkpointFile: (day) => checkpointFile(root, world, day),
        sharedFile: (name) => sharedFile(root, world, name),
        homeDir: (agent) => homeDir(root, world, agent),
        homeFile: (agent, name) => homeFile(root, world, agent, name),
        chronicleDir: () => chronicleDir(root, world),
        chronicleFile: (day) => chronicleFile(root, world, day),
        saysDir: () => saysDir(root, world),
        saysFile: (agent, day) => saysFile(root, world, agent, day),
    };
}

function assertMonth(month) {
    if (typeof month !== 'string' || !MONTH.test(month))
        throw new Error(`BAD_MONTH: ${JSON.stringify(month)}`);
    return month;
}

/**
 * 把「从 cwd 反推世界与居民」收进来（原来是 `index.js` 里的 `worldHomeOfSession`）。
 *
 * 插件拿到的是会话的 `header.cwd`（绝对路径），要回答「这是哪个世界的哪个居民」。
 * 之前那段逻辑在 `index.js` 里现拼 `join(root, 'worlds')` 前缀再比字符串；
 * 现在前缀来自 `worldsDir()`，比较也统一走 `node:path` 的 `relative`（不再手搓分隔符）。
 *
 * @returns {{ world: string, agent: string }|undefined} 不在任何居民家下就 undefined
 */
export function parseHomePath(root, cwd) {
    if (typeof cwd !== 'string' || !cwd || !root)
        return undefined;
    const base = worldsDir(root);
    // Windows 盘符大小写不统一；Linux 大小写敏感，所以只在 win32 上折小写。
    const fold = (value) => (process.platform === 'win32' ? value.toLowerCase() : value);
    const rel = relative(fold(base), fold(resolve(cwd)));
    if (!rel || rel.startsWith('..') || isAbsolute(rel))
        return undefined;
    const parts = rel.split(/[\\/]/).filter(Boolean);
    const [world, marker, agent] = parts;
    if (!SAFE_ID.test(world ?? '') || marker !== 'homes' || !SAFE_ID.test(agent ?? ''))
        return undefined;
    return { world, agent };
}

/** 上面那个的「是不是居民家会话」版本（网关记花费、抄本筛会话都用它）。 */
export function isHomePath(root, cwd) {
    return parseHomePath(root, cwd) !== undefined;
}

/** 全部导出给 `lint-layout` 用的白名单：这些函数名代表「合法取路径方式」。 */
export const LAYOUT_EXPORTS = Object.freeze([
    'rootSettingsFile', 'dataDir', 'dataFile', 'usageFile', 'spendFile', 'legacySlotsFile', 'sessionArchiveDir', 'faultsFile', 'watchSpendFile',
    'auditDir', 'auditFile', 'runDir', 'runFile', 'logDir', 'serviceLogFile',
    'trashDir', 'trashEntry', 'backupDir', 'rootConfigFile',
    'imBridgeConfigFile', 'imBridgeStateFile',
    'worldsDir', 'worldDir', 'worldMetaFile', 'homesDirOf', 'homeDir', 'homeFile',
    'workspaceDir', 'diaryFile', 'postsFile', 'speechFile', 'turnSummaryDir', 'turnSummaryFile',
    'transcriptDir', 'transcriptFile', 'outboxDir', 'outboxFile',
    'worldFile', 'sharedDir', 'sharedFile', 'worldMdFile', 'chronicleDir', 'chronicleFile',
    'chronicleStateFile', 'checkpointsDir', 'checkpointFile', 'turnsDir', 'turnFile',
    'saysDir', 'saysDayDir', 'saysFile', 'fogMarkerFile', 'seenFile',
    'worldPathsFromDir',
    'rosterDir', 'rosterFile', 'rosterArchiveDir', 'rosterArchiveFile', 'deadLetterDir', 'deadLetterFile',
    'parseHomePath', 'isHomePath',
    'watchDir', 'watchFile',
]);

/**
 * 分隔符与 `sep` 必须一致（Windows 上是 `\`）。
 * 导出它只是让 lint 与测试能断言「这里拼出来的确实是 `join` 的结果」。
 */
export const PATH_SEP = sep;
