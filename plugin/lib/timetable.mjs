/**
 * 节拍表：一拍里谁上、谁不上、失败了要不要再试、这一拍还剩多少时间。
 *
 * 为什么单独一个文件：这些全是**决策**，输入是「名册 + 居民 + 设置」，输出是「行动计划」，
 * 不碰磁盘、不碰 DSH、不碰模型。`plugin/index.js` 只导出 `apply`，里面 3500 行的调度逻辑
 * 一行都测不了——上一轮 P0 刚吃过这个亏（HTTP 层漏传参数，单测全绿、对外形同虚设）。
 * 凡是「谁跑、跑几次、算不算数」的规则都放这里，配单测。
 *
 * 零依赖、纯函数。
 */

/** 一拍里某个居民的结局。 */
export const STATUS = {
    /** 跑过（回合开了，不管模型最后怎么结束）。 */
    RAN: 'ran',
    /** 没跑，带 reason。 */
    SKIPPED: 'skipped',
    /** 试过但失败，还能补跑。 */
    FAILED: 'failed',
    /** 补跑用尽，进死信，这一拍不再碰他。 */
    DEAD_LETTER: 'dead-letter',
};

/** 划名原因。会原样进名册，也直接给人看。 */
export const REASON = {
    /** 未激活：还没住进来。不跑、不结算、不产生消耗。 */
    NOT_ACTIVATED: 'not-activated',
    /** 这一拍已经跑过了（名册或旧账里记着）。 */
    ALREADY_DONE: 'already-done',
    /** 激活了但没有可用会话。 */
    NO_SESSION: 'no-session',
    /** 整拍 10 分钟封顶用完。 */
    BEAT_BUDGET: 'beat-budget',
    /** 这一拍里前面有人跑太久，轮到他已经没时间。 */
    BEAT_EXHAUSTED: 'beat-exhausted',
    /** 住进来越过当日额度。 */
    OVER_BUDGET: 'over-budget',
    /** 越过 token 上限（世界总额或单居民），T2.7。 */
    OVER_TOKEN: 'over-token',
};

/** 一拍最长多久（T2.5）。 */
export const BEAT_CAP_MS = 10 * 60 * 1000;
/** 单次唤醒至少要留这么多时间，不然开了也跑不完。 */
export const MIN_WAKE_MS = 15 * 1000;

/**
 * 居民算不算「激活」。
 *
 * **规矩（2026-12-05 用户拍板）**：激活就必须绑定会话；反过来，没有会话的居民
 * 等于还没住进来，**不产生任何消耗**（不吃米、不交房租、不占钟点）。
 *
 * 以前这是隐式的：代码只看 `sessionId` 在不在，于是「今天掉线了」和「这人压根没激活」
 * 长得一模一样，名册上分不清，也没法解释「她今天为什么没吃上饭」。
 * 现在激活是显式状态，`sessionId` 只是兜底推断。
 */
export function isActivated(meta) {
    if (!meta || typeof meta !== 'object')
        return false;
    if (meta.activated === false)
        return false;
    if (meta.activated === true)
        return true;
    // 老数据没有这个字段：有会话就算住进来了
    return Boolean(typeof meta.sessionId === 'string' && meta.sessionId.trim());
}

/**
 * 一拍开始前排计划。
 *
 * @param {object} input
 * @param {Array<{id:string,name?:string}>} input.agents  这个世界的居民（已按 id 排序）
 * @param {Set<string>|string[]} [input.done]              本拍已经跑过或已进死信的 id
 * @param {(id:string)=>boolean} [input.activated]         是否激活；不给就全当激活
 * @param {boolean} [input.overBudget]                     越过当日额度（只影响是否开钟，T2.7）
 * @returns {{order: string[], plan: Array<{agent:string,name?:string,run:boolean,reason?:string}>}}
 */
export function planBeat({ agents, done, activated, overBudget = false }) {
    const finished = done instanceof Set ? done : new Set(done ?? []);
    const order = [];
    const plan = [];
    for (const item of agents ?? []) {
        const id = typeof item === 'string' ? item : item.id;
        if (!id)
            continue;
        order.push(id);
        const name = typeof item === 'string' ? undefined : item.name;
        const isOn = typeof activated === 'function' ? activated(id) : true;
        if (!isOn) {
            plan.push({ agent: id, name, run: false, reason: REASON.NOT_ACTIVATED });
            continue;
        }
        // 名额与额度都在**开钟前**判（T2.7）：已经跑过的不重复，超额的这一拍不跑
        if (finished.has(id)) {
            plan.push({ agent: id, name, run: false, reason: REASON.ALREADY_DONE });
            continue;
        }
        if (overBudget) {
            plan.push({ agent: id, name, run: false, reason: REASON.OVER_BUDGET });
            continue;
        }
        plan.push({ agent: id, name, run: true });
    }
    return { order, plan };
}

/**
 * 到点开拍时读取某个居民的 agent.json。这里必须传居民 id 字符串，不是整个 agent 对象：
 * layout.homeFile → homeDir 会校验 id；传对象会在开拍之后抛错，导致名册只有空 entries。
 */
export function slotAgentMeta({ root, world, item, layoutHomeFile, readJsonSafe }) {
    return readJsonSafe(layoutHomeFile(root, world, item.agent, 'agent.json')) ?? {};
}

/** 这一拍还剩多少毫秒（10 分钟封顶）。 */
export function beatBudgetLeft(startedAt, now = Date.now(), capMs = BEAT_CAP_MS) {
    const started = Date.parse(startedAt ?? '');
    if (!Number.isFinite(started))
        return capMs;
    const at = now instanceof Date ? now.getTime() : now;
    return Math.max(0, capMs - (at - started));
}

/** 还有没有时间跑下一个人（至少留一次唤醒的余地）。 */
export function hasBeatBudget(startedAt, now = Date.now(), capMs = BEAT_CAP_MS) {
    return beatBudgetLeft(startedAt, now, capMs) >= MIN_WAKE_MS;
}

/**
 * 失败之后怎么办：同拍补跑一次 → 再失败就进死信（T2.5）。
 *
 * **补跑必须复用同一个回合**：T1.3 规定关掉的 `slotKey` 不许重开，所以补跑只能发生在
 * 回合**还没关**的时候。回合一旦关上（超时 `closeTurnFile`、模型 `end`），这一拍就结束了，
 * 再试只能等下一个钟点。
 *
 * @param {number} attempts      已经试过几次
 * @param {boolean} turnOpen     那个回合现在还开着吗
 * @param {number} [maxAttempts] 总次数上限（默认 2 = 原来那次 + 补一次）
 */
export function nextAction({ attempts, turnOpen, maxAttempts = 2 }) {
    // 回合已关优先判定：关了就根本没法补跑（T1.3 不许重开同一个 slotKey），
    // 这时候不该报「死信」——死信的含义是「补过还是没成」。
    if (!turnOpen)
        return { action: 'stop', reason: 'turn-closed' };
    // attempts 缺省按 0 算。不这么写的话 undefined + 1 = NaN，
    // 名册里就会记下 attempts: NaN，之后补跑判断整个失效。
    const tried = Number.isFinite(attempts) ? attempts : 0;
    const cap = Number.isFinite(maxAttempts) ? maxAttempts : 2;
    if (tried >= cap)
        return { action: 'dead-letter', attempts: tried };
    return { action: 'retry', attempts: tried + 1 };
}

/**
 * 这一拍算不算「跑过」（决定房租分母的分子）。
 *
 * 只认 `ran`：全员未激活、全员没会话的拍不算——那天本来就没人吃饭。
 */
export function beatRan(beat) {
    if (!beat || !beat.entries)
        return false;
    return Object.values(beat.entries).some((entry) => entry && entry.status === STATUS.RAN);
}

/** 今天跑过几拍。 */
export function countRanBeats(beats) {
    return (beats ?? []).filter(beatRan).length;
}

/**
 * 房租折算（T2.4）：按「当日钟数 ÷ 计划钟数」收。
 *
 * 没跑的那几拍不该算钱，否则「今天没开电脑」= 白交一天房租。
 * 返回两位小数；`planned` 为 0（没配节奏）时收 0。
 */
export function rentFor({ rentPerDay, ranBeats, plannedBeats }) {
    const perDay = Number(rentPerDay);
    const planned = Number(plannedBeats);
    const ran = Number(ranBeats);
    if (!Number.isFinite(perDay) || perDay <= 0)
        return 0;
    if (!Number.isFinite(planned) || planned <= 0)
        return 0;
    if (!Number.isFinite(ran) || ran <= 0)
        return 0;
    const ratio = Math.min(1, ran / planned);
    return Math.round(perDay * ratio * 100) / 100;
}

/** 计划钟数：`settings.schedule.times` 里合法且去重的个数。 */
export function plannedBeats(times) {
    if (!Array.isArray(times))
        return 0;
    const valid = new Set();
    for (const time of times) {
        if (typeof time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time))
            valid.add(time);
    }
    return valid.size;
}

/**
 * 今日额度判断（T2.7）。
 *
 * **只在开钟前检查**：跑到一半超了不中途掐断——那样会把一个回合撕成两半，
 * 比多花几毛钱糟得多。超了就是「下一拍不跑了」，已经跑完的照常结束。
 */
export function isOverBudget({ spendYuan, dailyBudget }) {
    const budget = Number(dailyBudget);
    if (!Number.isFinite(budget) || budget <= 0)
        return false;
    const spend = Number(spendYuan);
    return Number.isFinite(spend) && spend >= budget;
}

// ---------- Token 阈值（T2.7） ----------

/**
 * 一次模型步用了多少 token。
 *
 * DSH 的三个计数**互不重叠**（见官方 llm-streaming 子系统）：`inputTokens` 只含
 * 未缓存输入，缓存命中单独报 `cacheReadTokens`。计费输入是三者之和，**总量也是**。
 * 以前只算了钱、没算 token；要按 token 限额就得三个一起加，漏一个就低估。
 */
export function tokenUsageOf(usage) {
    if (!usage || typeof usage !== 'object')
        return { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, total: 0 };
    const n = (value) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);
    const input = n(usage.inputTokens);
    const cacheRead = n(usage.cacheReadTokens);
    const cacheWrite = n(usage.cacheWriteTokens);
    const output = n(usage.outputTokens);
    // reasoningTokens 已包含在 outputTokens 里，再算一遍就重复了
    return { input, cacheRead, cacheWrite, output, total: input + cacheRead + cacheWrite + output };
}

/** 把一次用量累加进账本（纯函数：给旧账 + 用量，返回新账）。 */
export function addUsage(ledger, usage, agent) {
    const base = ledger && typeof ledger === 'object' ? { ...ledger } : {};
    const used = tokenUsageOf(usage);
    const world = base.world && typeof base.world === 'object' ? { ...base.world } : { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, total: 0 };
    const residents = base.residents && typeof base.residents === 'object' ? { ...base.residents } : {};
    const bump = (target) => {
        target.input = (Number(target.input) || 0) + used.input;
        target.cacheRead = (Number(target.cacheRead) || 0) + used.cacheRead;
        target.cacheWrite = (Number(target.cacheWrite) || 0) + used.cacheWrite;
        target.output = (Number(target.output) || 0) + used.output;
        target.total = (Number(target.total) || 0) + used.total;
        return target;
    };
    bump(world);
    if (agent) {
        const one = residents[agent] && typeof residents[agent] === 'object'
            ? { ...residents[agent] }
            : { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, total: 0 };
        bump(one);
        residents[agent] = one;
    }
    return { ...base, world, residents };
}

/**
 * 判断这一拍该不该开钟（T2.7 的唯一入口）。
 *
 * 两条上限同时看：**世界总额**（整体花太多就全停）+ **单居民上限**（一个人刷太多也停）。
 * 只有 `enabled` 的阈值才算；不配就是不限。
 *
 * 注意这是**开钟前**的检查：超了就本拍不跑，不中途掐断已经跑着的回合。
 *
 * @returns `{ run: boolean, reason?: string, scope?: 'world'|'agent' }`
 */
export function tokenGate({ worldTotal, agentTotal, worldLimit, agentLimit }) {
    const limitOf = (value) => {
        const n = Number(value);
        return Number.isFinite(n) && n > 0 ? n : undefined;
    };
    const world = limitOf(worldLimit);
    const agent = limitOf(agentLimit);
    const used = Number(worldTotal);
    if (world !== undefined && Number.isFinite(used) && used >= world)
        return { run: false, reason: 'world-token-limit', scope: 'world' };
    const mine = Number(agentTotal);
    if (agent !== undefined && Number.isFinite(mine) && mine >= agent)
        return { run: false, reason: 'agent-token-limit', scope: 'agent' };
    return { run: true };
}

/**
 * 超了 token 上限之后，还该不该开店（T2.7：超限关行动钟、留日结钟）。
 *
 * 分两种钟：
 *   - 行动钟（slot / manual）：烧 token 的主力，超了就停；
 *   - 日结钟（summary）：一天的收尾，**留着**——不然那天连日记都没有，
 *     检查点也就少了她的那半份。
 */
export function clockAllowedWhenOver({ kind, overToken }) {
    if (!overToken)
        return { allow: true };
    if (kind === 'summary')
        return { allow: true, note: 'over-token-summary-only' };
    return { allow: false, reason: 'over-token-limit' };
}

// ---------- 城主小钟（T2.6） ----------

/** 城主小钟每天默认能点几次。 */
export const DEFAULT_MANUAL_QUOTA = 3;
/** 配额上限：再多就不叫「小钟」了，接近无限刷。 */
export const MAX_MANUAL_QUOTA = 3;

/**
 * 城主小钟今天还能点几次。
 *
 * manual 回合**不结算**（不是又过一天），但它发 AP、能改世界，所以必须限量：
 * 否则「手动跑一轮」就成了无限行动力，和「跟她说句话拿 AP」是同一类漏洞。
 *
 * @param {number} used     今天已经点过几次（从名册里数 `kind: 'manual'` 的拍）
 * @param {number} [quota]  上限，默认 3，最大 3
 */
export function manualLeft(used, quota = DEFAULT_MANUAL_QUOTA) {
    const cap = clampQuota(quota);
    const taken = Number.isFinite(used) && used > 0 ? used : 0;
    return Math.max(0, cap - taken);
}

/** 还能不能点。 */
export function canManual(used, quota = DEFAULT_MANUAL_QUOTA) {
    return manualLeft(used, quota) > 0;
}

/** 把配额夹到合法范围；非法值回落到默认。 */
export function clampQuota(quota) {
    const n = Number(quota);
    if (!Number.isFinite(n) || n < 0)
        return DEFAULT_MANUAL_QUOTA;
    return Math.min(MAX_MANUAL_QUOTA, Math.floor(n));
}

/**
 * 今天点过几次城主小钟。
 *
 * 从名册数：`kind === 'manual'` 的拍，按**拍**计数（不是按人），
 * 因为配额是「主人今天还能手动看她几轮」。
 */
export function countManualUses(beats) {
    return (beats ?? []).filter((beat) => beat && beat.kind === 'manual').length;
}
