/**
 * IM 中转桥（Host 侧，可选）：飞书/QQ 里的话 → THE WORLD 的居民主会话 → 回信。
 *
 * 为什么单独一个模块：`plugin/index.js` 已经 5700 行；桥的规则（绑定、白名单、幂等、回合匹配）
 * 是可以脱离 DSH / 文件系统单测的纯逻辑。index.js 只负责把 `ctx.im`、`runUserTurn`、会话事件接进来。
 *
 * 口径（2026-12-19，和交接文档 §3.2 的方案 B 一致）：
 *   - `im-bindings.json` 写 `chatKey → { world, agent, users }`；users 是**发信人白名单**
 *     （只放主人）。没绑定、没配 enabled、发信人不在名单里 → 不接手，`next()` 交给后面的监听器。
 *   - 只允许该世界的 `primaryAgent`；次级角色就算被写进绑定也不路由（`externalChannel` 也会挡）。
 *   - 绑定生效时还要靠官方 `dsh-im-connector` 的 bot.access 把这条聊天**接纳**进来。
 *     两条规则都是第一道门：connector 不放人，消息根本不会存/不会发 `im/message`。
 *   - 一次 IM 消息 = 一次现有 `runUserTurn`（kind=user，AP=0，不写回合文件），不是新会话；
 *     `waitMs:0` 返回后，从该会话的 `snapshotEvents` 里按「我们刚写进去的那条 user/message」
 *     找到这一轮，等它的 `turn/end`，取最后一段 assistant 文本当回信。
 *   - 幂等：账本 `<root>/data/im-bridge.json` 以 `message.key`（bot|消息id）为键，写账在叫醒之前；
 *     重复派发只回 handled、不再叫醒。发送用稳定 `operationId`（`zawaluduo:reply:<hash>`），
 *     IM 宿主自己还会按回执去重。
 *   - 发送失败/超时：如实记账，并在聊天里回一句系统口吻的括号提示；不反复叫醒。
 */
import { createHash } from 'node:crypto';

export const IM_BRIDGE_CONFIG_VERSION = 1;
export const IM_BRIDGE_TIMEOUT_DEFAULT_MS = 300_000;
export const IM_BRIDGE_TIMEOUT_MIN_MS = 1_000;
export const IM_BRIDGE_TIMEOUT_MAX_MS = 1_800_000;
/** 一封「信」最多拿多少字符去见她：和 `/agent-say` 的 2000 字上限一致。 */
export const IM_BRIDGE_INPUT_MAX_CHARS = 2_000;
/** 回信最多发多少字符（飞书单条消息有长度限制，超了截断并留一句说明）。 */
export const IM_BRIDGE_REPLY_MAX_CHARS = 8_000;
export const IM_BRIDGE_STATE_VERSION = 1;
/** 幂等账本默认保留多久、最多多少条。 */
export const IM_BRIDGE_STATE_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
export const IM_BRIDGE_STATE_MAX = 200;

/** 一个 IM chat key（`${botId}|${chatId}`）拆成 bot 与 chat 平台 id；形不对返回 undefined。 */
export function parseImChatKey(value) {
    if (typeof value !== 'string')
        return undefined;
    const at = value.indexOf('|');
    if (at <= 0 || at === value.length - 1)
        return undefined;
    const bot = value.slice(0, at);
    const chat = value.slice(at + 1);
    if (!bot || !chat)
        return undefined;
    if (/\s/.test(bot) || /\s/.test(chat))
        return undefined;
    return { bot, chat, key: `${bot}|${chat}` };
}

const VALID_ID = /^[\w.-]+$/;

function isId(value) {
    return typeof value === 'string' && VALID_ID.test(value) && value !== '.' && value !== '..';
}

/**
 * 解析并归一化 `<root>/im-bindings.json` 的对象形状。坏条目跳过并写一条 errors，不抛。
 *
 * 形状：
 *   { enabled: true, replyTimeoutMs: 300000,
 *     autoBind: { world: "default", agent: "jingjing" },
 *     bindings: [{ chatKey: "lark:cli_x|oc_x", world: "default", agent: "jingjing",
 *                  users: ["ou_xxx"], enabled?: true }] }
 *
 * `autoBind` 是「一键配置」的收尾：主人在机器人页建好 bot、控制台点了「一键配置」之后，
 * 还没有绑定表也可以——机器人 owner 的**私聊**第一条消息自动生成一条同 world/agent 的绑定，
 * 当场处理。群聊不走自动绑定（避免随手把群绑定进来）。
 */
export function normalizeImBridgeConfig(raw) {
    const errors = [];
    const out = {
        version: IM_BRIDGE_CONFIG_VERSION,
        enabled: false,
        replyTimeoutMs: IM_BRIDGE_TIMEOUT_DEFAULT_MS,
        bindings: [],
        errors,
    };
    if (raw === undefined || raw === null)
        return out;
    if (typeof raw !== 'object' || Array.isArray(raw)) {
        errors.push('im-bindings.json 的根必须是对象');
        return out;
    }
    out.enabled = raw.enabled === true;
    if (raw.replyTimeoutMs !== undefined) {
        if (typeof raw.replyTimeoutMs === 'number' && Number.isFinite(raw.replyTimeoutMs)
            && raw.replyTimeoutMs >= IM_BRIDGE_TIMEOUT_MIN_MS && raw.replyTimeoutMs <= IM_BRIDGE_TIMEOUT_MAX_MS)
            out.replyTimeoutMs = Math.floor(raw.replyTimeoutMs);
        else
            errors.push(`replyTimeoutMs 要在 ${IM_BRIDGE_TIMEOUT_MIN_MS}..${IM_BRIDGE_TIMEOUT_MAX_MS} 之间（毫秒）`);
    }
    if (raw.autoBind !== undefined && raw.autoBind !== null) {
        if (typeof raw.autoBind === 'object' && !Array.isArray(raw.autoBind)
            && isId(raw.autoBind.world) && isId(raw.autoBind.agent))
            out.autoBind = { world: raw.autoBind.world, agent: raw.autoBind.agent };
        else
            errors.push('autoBind 要有 world 和 agent（字母数字与 . _ -）');
    }
    if (raw.bindings === undefined)
        return out;
    if (!Array.isArray(raw.bindings)) {
        errors.push('bindings 必须是数组');
        return out;
    }
    const seen = new Set();
    raw.bindings.forEach((item, index) => {
        const where = `bindings[${index}]`;
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
            errors.push(`${where}: 必须是对象`);
            return;
        }
        const key = parseImChatKey(item.chatKey);
        if (!key) {
            errors.push(`${where}.chatKey 必须形如「机器人id|聊天id」`);
            return;
        }
        if (!isId(item.world) || !isId(item.agent)) {
            errors.push(`${where}: world 和 agent 只能是字母数字与 . _ -`);
            return;
        }
        const users = Array.isArray(item.users)
            ? [...new Set(item.users.map((v) => String(v ?? '').trim()).filter(Boolean))]
            : [];
        if (!users.length) {
            errors.push(`${where}.users 至少要有一个发信人 id（只放主人，空名单不放行）`);
            return;
        }
        if (seen.has(key.key)) {
            errors.push(`${where}: chatKey ${key.key} 重复，保留第一条`);
            return;
        }
        seen.add(key.key);
        out.bindings.push({
            chatKey: key.key,
            bot: key.bot,
            chat: key.chat,
            world: item.world,
            agent: item.agent,
            users,
            enabled: item.enabled !== false,
            // 自动绑定（一次性 / auto）建立的聊天：换世界时 auto 动作会把这类绑定一起挪过去；
            // 手工 bind 的不带这个标记，绝不会被自动改目标。
            ...(item.auto === true ? { auto: true } : {}),
        });
    });
    return out;
}

/** 读一段 JSON 文本（im-bindings.json）；坏 JSON 不抛，变成带 errors 的「未启用」配置。 */
export function parseImBridgeConfigText(text) {
    if (typeof text !== 'string' || !text.trim())
        return normalizeImBridgeConfig(undefined);
    try {
        return normalizeImBridgeConfig(JSON.parse(text.replace(/^\uFEFF/, '')));
    }
    catch (error) {
        const config = normalizeImBridgeConfig(undefined);
        config.errors.push(`im-bindings.json 不是合法 JSON：${String(error?.message || error)}`);
        return config;
    }
}

/** 把归一化配置写成将来能再读回的 JSON 形状（不带 errors 这种内存字段）。 */
export function serializeImBridgeConfig(config) {
    const safe = normalizeImBridgeConfig(config);
    return {
        version: IM_BRIDGE_CONFIG_VERSION,
        enabled: safe.enabled,
        replyTimeoutMs: safe.replyTimeoutMs,
        ...(safe.autoBind ? { autoBind: { ...safe.autoBind } } : {}),
        bindings: safe.bindings.map((binding) => ({
            chatKey: binding.chatKey,
            world: binding.world,
            agent: binding.agent,
            users: [...binding.users],
            enabled: binding.enabled !== false,
            ...(binding.auto ? { auto: true } : {}),
        })),
    };
}

/**
 * 对原始配置（读盘对象）做一次管理动作，返回 `{ ok, config }` 或 `{ ok:false, error }`。
 * index.js 的 POST /im-bridge 用它；动作：
 *   { action:'set-enabled', enabled:boolean }
 *   { action:'bind', chatKey, world, agent, users:string[] }
 *   { action:'unbind', chatKey }
 *   { action:'set-auto', world, agent }（world 为空 = 清掉 autoBind）
 */
export function applyImBridgeAction(raw, action) {
    if (!action || typeof action !== 'object' || Array.isArray(action))
        return { ok: false, error: 'BAD_ACTION' };
    const base = normalizeImBridgeConfig(raw);
    if (action.action === 'set-enabled') {
        if (typeof action.enabled !== 'boolean')
            return { ok: false, error: 'enabled 必须是 true/false' };
        base.enabled = action.enabled;
        return { ok: true, config: serializeImBridgeConfig(base) };
    }
    if (action.action === 'bind') {
        const one = normalizeImBridgeConfig({
            enabled: true,
            bindings: [{
                chatKey: action.chatKey,
                world: action.world,
                agent: action.agent,
                users: action.users,
                enabled: action.enabled !== false,
                ...(action.auto === true ? { auto: true } : {}),
            }],
        });
        if (one.bindings.length !== 1)
            return { ok: false, error: one.errors[0] || 'BAD_BINDING' };
        const binding = one.bindings[0];
        base.bindings = base.bindings.filter((item) => item.chatKey !== binding.chatKey);
        base.bindings.push(binding);
        return { ok: true, config: serializeImBridgeConfig(base) };
    }
    if (action.action === 'unbind') {
        const key = parseImChatKey(action.chatKey);
        if (!key)
            return { ok: false, error: 'chatKey 必须形如「机器人id|聊天id」' };
        base.bindings = base.bindings.filter((item) => item.chatKey !== key.key);
        return { ok: true, config: serializeImBridgeConfig(base) };
    }
    if (action.action === 'set-auto') {
        if (action.world === undefined || action.world === null || action.world === '') {
            delete base.autoBind;
            return { ok: true, config: serializeImBridgeConfig(base) };
        }
        if (!isId(action.world) || !isId(action.agent))
            return { ok: false, error: 'autoBind 的 world/agent 只能用字母数字与 . _ -' };
        base.autoBind = { world: action.world, agent: action.agent };
        return { ok: true, config: serializeImBridgeConfig(base) };
    }
    return { ok: false, error: 'UNKNOWN_ACTION' };
}

/**
 * 一条入站消息该交给谁：先要总开关打开，再按 chatKey 找唯一一条启用的绑定，
 * 最后看发信人在不在该绑定的 users 里。返回 `{ ok, binding }` 或 `{ ok:false, reason }`。
 */
export function pickImBinding(config, { chatKey, userId } = {}) {
    if (!config || config.enabled !== true)
        return { ok: false, reason: 'disabled' };
    if (!Array.isArray(config.bindings) || config.bindings.length === 0)
        return { ok: false, reason: 'no-bindings' };
    const binding = config.bindings.find((item) => item && item.enabled !== false && item.chatKey === chatKey);
    if (!binding)
        return { ok: false, reason: 'no-binding' };
    const sender = String(userId ?? '').trim();
    if (!sender || !Array.isArray(binding.users) || !binding.users.includes(sender))
        return { ok: false, reason: 'sender-not-allowed' };
    return { ok: true, binding };
}

/**
 * 换世界（一键配置到另一个 world）时，把**自动绑定**的私聊一起改指新目标。
 * 手工 bind 的绑定（不带 auto:true）绝不动：用户明确写下的 chat → world 归用户。
 * 就地改 config.bindings，返回被移动的 chatKey 列表。
 */
export function retargetAutoBindings(config, world, agent) {
    const moved = [];
    if (!config || !Array.isArray(config.bindings))
        return moved;
    for (const binding of config.bindings) {
        if (binding && binding.auto === true && (binding.world !== world || binding.agent !== agent)) {
            binding.world = world;
            binding.agent = agent;
            moved.push(binding.chatKey);
        }
    }
    return moved;
}

/** 从 content（字符串或块数组）里只取文字块，拼成一段。 */
export function contentText(content) {
    if (typeof content === 'string')
        return content;
    if (!Array.isArray(content))
        return '';
    const parts = [];
    for (const block of content) {
        if (!block)
            continue;
        if (typeof block === 'string') {
            parts.push(block);
            continue;
        }
        if (block.type === 'text' && typeof block.text === 'string')
            parts.push(block.text);
    }
    return parts.join('\n').trim();
}

/**
 * 从会话事件里找「我们这轮」：beforeSeq 之后、content 恰好等于 prompt 的那条 `user/message`，
 * 然后是它后面的 `turn/end`；两者之间的 `assistant/message` 只取 text 块。
 *
 * 返回：
 *   `{ state: 'not-started' }`  还没看到这条 user/message（排队或尚未落盘）
 *   `{ state: 'in-progress' }`  看到了 user/message，但本轮还没 turn/end
 *   `{ state: 'done', reply, texts, reason }`  本轮结束；reply 是最后一条非空 assistant 文本（可能为 ''）
 *
 * 为什么要按 prompt 相等匹配，而不是「beforeSeq 之后的第一个回合」：一次 IM 消息到达时
 * 可能正好有定时回合在跑；`followup` 会排在它后面。只认我们自己写进去的那条 user/message，
 * 才能不把她的行动回合输出错当成回信。
 */
export function findTurnReply(events, { beforeSeq = 0, prompt = '' } = {}) {
    if (!Array.isArray(events) || typeof prompt !== 'string' || !prompt)
        return { state: 'not-started' };
    const wanted = prompt.trim();
    const scoped = events.filter((event) => event && (typeof event.seq !== 'number' || event.seq >= beforeSeq));
    let start = -1;
    for (let i = 0; i < scoped.length; i += 1) {
        const event = scoped[i];
        if (event.type === 'user/message' && contentText(event.data?.content).trim() === wanted) {
            start = i;
            break;
        }
    }
    if (start < 0)
        return { state: 'not-started' };
    let turnNo;
    for (let i = start - 1; i >= 0; i -= 1) {
        if (scoped[i].type === 'turn/start') {
            turnNo = scoped[i].data?.turn;
            break;
        }
    }
    let end = -1;
    for (let i = start + 1; i < scoped.length; i += 1) {
        const event = scoped[i];
        if (event.type !== 'turn/end')
            continue;
        if (turnNo === undefined || event.data?.turn === undefined || event.data.turn === turnNo) {
            end = i;
            break;
        }
    }
    if (end < 0)
        return { state: 'in-progress' };
    const texts = [];
    for (let i = start + 1; i < end; i += 1) {
        const event = scoped[i];
        if (event.type !== 'assistant/message')
            continue;
        const text = contentText(event.data?.message?.content).trim();
        if (text)
            texts.push(text);
    }
    return {
        state: 'done',
        reply: texts.length ? texts[texts.length - 1] : '',
        texts,
        reason: scoped[end].data?.reason?.kind,
    };
}

/** 回信长度封顶；被截断时加一句说明，不要把半个 emoji/代理对切断得难看。 */
export function clipImReply(text, max = IM_BRIDGE_REPLY_MAX_CHARS) {
    const value = String(text ?? '').trim();
    if (value.length <= max)
        return value;
    let cut = max;
    const code = value.charCodeAt(cut - 1);
    if (code >= 0xD800 && code <= 0xDBFF)
        cut -= 1;
    return `${value.slice(0, cut)}…（后面省略）`;
}

/** IM 发送的稳定操作号：一条入站消息只有一封回信，重试也用它。 */
export function imReplyOperationId(messageKey) {
    const digest = createHash('sha256').update(String(messageKey)).digest('hex').slice(0, 32);
    return `zawaluduo:reply:${digest}`;
}

/** `runUserTurn` 的失败码 → 发回聊天的一句系统提示（括号口吻，不是角色的口吻）。 */
export function imBridgeFailureNotice(code) {
    switch (String(code || '')) {
        case 'GATEWAY_DOWN':
            return '（没送到：世界网关现在没有开。等世界起来再发一次。）';
        case 'TOKEN_REJECTED':
        case 'TOKEN_MISSING':
            return '（没送到：网关令牌对不上，请检查角色配置。）';
        case 'NO_EXTERNAL_CHANNEL':
            return '（没送到：这个角色不是这个世界的对外主 agent。）';
        case 'missing':
        case 'no-session':
        case 'unresolved':
            return '（没送到：她的会话现在找不到。去控制台「会话健康」看看吧。）';
        case 'EMPTY_TEXT':
            return '（这封信是空的，没有送出去。）';
        default:
            return `（没送到：${code || '未知错误'}）`;
    }
}

/** 账本骨架（不抛）。 */
export function normalizeImBridgeState(raw) {
    const out = { version: IM_BRIDGE_STATE_VERSION, messages: {} };
    if (raw && typeof raw === 'object' && !Array.isArray(raw) && raw.messages && typeof raw.messages === 'object' && !Array.isArray(raw.messages)) {
        for (const [key, value] of Object.entries(raw.messages)) {
            if (value && typeof value === 'object' && !Array.isArray(value))
                out.messages[key] = value;
        }
    }
    if (raw && typeof raw === 'object' && !Array.isArray(raw) && Array.isArray(raw.unmatched)) {
        out.unmatched = raw.unmatched
            .filter((item) => item && typeof item === 'object' && typeof item.chatKey === 'string')
            .slice(-50);
    }
    return out;
}

/** 账本清理：超过 keepMs 或超过 max 条的最老记录删掉。就地改并返回 state。 */
export function pruneImBridgeState(state, { now = Date.now(), keepMs = IM_BRIDGE_STATE_KEEP_MS, max = IM_BRIDGE_STATE_MAX } = {}) {
    if (!state || !state.messages || typeof state.messages !== 'object')
        return state;
    const entries = Object.entries(state.messages).map(([key, value]) => {
        const at = Number(value && (value.updatedAt ?? value.at)) || 0;
        return [key, value, at];
    });
    entries.sort((a, b) => a[2] - b[2]);
    let excess = Math.max(0, entries.length - max);
    for (const [key, , at] of entries) {
        if (excess > 0 || (keepMs > 0 && at > 0 && at < now - keepMs)) {
            delete state.messages[key];
            if (excess > 0)
                excess -= 1;
        }
    }
    return state;
}

/** 状态里的一条记录给运维看的摘要（不带 prompt / 原文）。 */
export function summarizeImBridgeRecord(key, record) {
    if (!record || typeof record !== 'object')
        return undefined;
    return {
        messageKey: key,
        status: record.status,
        chatKey: record.chatKey,
        world: record.world,
        agent: record.agent,
        at: record.at,
        updatedAt: record.updatedAt,
        sessionId: record.sessionId,
        replyLength: typeof record.reply === 'string' ? record.reply.length : record.replyLength,
        replyPreview: typeof record.reply === 'string' ? record.reply.slice(0, 120) : record.replyPreview,
        sendStatus: record.sendStatus,
        error: record.error,
    };
}

/**
 * 运行时：index.js 把 IO 作为依赖注入，单测用假依赖就能跑完整条「收信 → 叫醒 → 取回信 → 发送 → 记账」。
 *
 * @param {object} deps
 * @param {() => object} deps.readConfig 已归一化配置
 * @param {() => object} deps.readState 读账本原始对象
 * @param {(state: object) => void} deps.writeState 写账本
 * @param {() => number} [deps.now]
 * @param {(ms: number) => Promise<void>} [deps.sleep]
 * @param {(level: string, text: string) => void} [deps.log]
 * @param {(world: string, agent: string) => {ok: boolean, reason?: string}} deps.resolveTarget
 * @param {(world: string, agent: string, text: string, options: object) => Promise<object>} deps.runUserTurn
 * @param {(sessionId: string) => object[] | undefined} deps.snapshotEvents
 * @param {(input: {event: object, messageKey: string, chatKey: string, text: string}) => Promise<{status: string, error?: string}>} deps.sendReply
 */
export function createImBridgeRuntime(deps = {}) {
    const {
        readConfig, readState, writeState,
        now = Date.now,
        sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        log = () => {},
        resolveTarget,
        runUserTurn,
        snapshotEvents,
        sendReply,
        allowAutoBind,
        onAutoBind,
        pollMs = 250,
        stateKeepMs = IM_BRIDGE_STATE_KEEP_MS,
        stateMax = IM_BRIDGE_STATE_MAX,
    } = deps;

    function persist(state) {
        pruneImBridgeState(state, { now: now(), keepMs: stateKeepMs, max: stateMax });
        writeState(state);
    }

    /** 记住一条没被接手的消息（供管理员看 chatKey / 发信人 id 后去配绑定）。只留最近 50 条。 */
    function noteUnmatched(state, message, reason) {
        if (!Array.isArray(state.unmatched))
            state.unmatched = [];
        const row = {
            chatKey: message.chat.key,
            userId: message.sender?.id ?? '',
            reason,
            at: now(),
            textPreview: String(message.text ?? '').slice(0, 60),
        };
        state.unmatched = state.unmatched
            .filter((item) => !(item && item.chatKey === row.chatKey && item.userId === row.userId))
            .concat(row)
            .slice(-50);
        persist(state);
    }

    /** 等这一轮的 turn/end；返回 findTurnReply 的结果（超时返回 {state:'timeout'}）。 */
    async function waitForTurnReply({ sessionId, beforeSeq, prompt, deadline }) {
        for (;;) {
            const events = snapshotEvents(sessionId);
            const found = findTurnReply(events, { beforeSeq, prompt });
            if (found.state === 'done')
                return found;
            if (now() >= deadline)
                return { state: 'timeout' };
            await sleep(pollMs);
        }
    }

    /** 把一段要发出去的话发回归信；错误只记账，不抛（抛了会被 im 当成待重试）。 */
    async function deliver({ event, messageKey, chatKey, text }) {
        const thread = event?.message?.thread?.id;
        try {
            const result = await sendReply({ event, messageKey, chatKey, text, ...(typeof thread === 'string' && thread ? { thread } : {}) });
            return { ok: result?.status === 'confirmed', status: result?.status || 'unknown', error: result?.error };
        }
        catch (error) {
            return { ok: false, status: 'threw', error: String(error?.message || error) };
        }
    }

    function retarget(record) {
        return {
            world: record.world,
            agent: record.agent,
        };
    }

    async function handleMessage(event) {
        const message = event?.message;
        if (!message || !message.chat || typeof message.chat.key !== 'string' || !message.sender)
            return undefined;
        if (message.sender.self === true || message.via === 'self')
            return undefined;
        // 斜杠命令由官方 session-commands 在 waterfall 更前面处理，我们不碰。
        if (message.command)
            return undefined;

        const config = readConfig();
        const state = normalizeImBridgeState(readState());
        let picked = pickImBinding(config, { chatKey: message.chat.key, userId: message.sender.id });
        // 一键配置的收尾：还没绑定这张**私聊**，但 autoBind 指向一个可用的主 agent。
        // 只给 connector 记录里登记的 bot owner（或显式 users 白名单里的人）自动建绑定——
        // 不能因为开了 autoBind 就把任何能敲到机器人的陌生人接进来。
        if (!picked.ok && (picked.reason === 'no-binding' || picked.reason === 'no-bindings') && config.autoBind
            && message.chat.ref && message.chat.ref.type === 'direct') {
            const auto = config.autoBind;
            const autoTarget = resolveTarget(auto.world, auto.agent);
            if (autoTarget && autoTarget.ok) {
                let allowed = false;
                try { allowed = typeof allowAutoBind === 'function' ? await allowAutoBind(event) : false; }
                catch { allowed = false; }
                if (allowed && typeof onAutoBind === 'function') {
                    const bar = message.chat.key.indexOf('|');
                    const binding = {
                        chatKey: message.chat.key,
                        bot: message.chat.bot ?? (bar > 0 ? message.chat.key.slice(0, bar) : ''),
                        chat: message.chat.ref.id ?? (bar > 0 ? message.chat.key.slice(bar + 1) : ''),
                        world: auto.world,
                        agent: auto.agent,
                        users: [String(message.sender.id)],
                        enabled: true,
                        auto: true,
                    };
                    let stored = false;
                    try { stored = await onAutoBind(binding); }
                    catch { stored = false; }
                    if (stored) {
                        log('info', `im-bridge: 一键配置自动绑定 ${binding.chatKey} → ${binding.world}/${binding.agent}`);
                        picked = { ok: true, binding };
                    }
                }
            }
        }
        if (!picked.ok) {
            // 管理员排查用：总开关开着时，记下「谁在哪个 chat 说过话但没对上绑定」。
            if (config.enabled === true && ['no-bindings', 'no-binding', 'sender-not-allowed'].includes(picked.reason))
                noteUnmatched(state, message, picked.reason);
            return undefined;
        }

        const binding = picked.binding;
        const target = resolveTarget(binding.world, binding.agent);
        if (!target || !target.ok) {
            log('warn', `im-bridge: 绑定 ${binding.chatKey} 指向 ${binding.world}/${binding.agent} 不可用（${target?.reason || 'unknown'}），跳过`);
            return undefined;
        }

        const prior = state.messages[message.key];
        if (prior) {
            // 同一条消息再次来到 waterfall：绝不重新叫醒。若上次已经拿到回信却没来得及发，
            // 继续把那份回信发出去（operationId 让 IM 宿主再去重）。
            log('info', `im-bridge: ${message.key} 是重投（${prior.status || 'unknown'}），不再叫醒`);
            if (prior.status === 'started' && prior.sessionId && prior.prompt && typeof prior.beforeSeq === 'number') {
                const deadline = (Number(prior.at) || now()) + config.replyTimeoutMs;
                const found = await waitForTurnReply({
                    sessionId: prior.sessionId, beforeSeq: prior.beforeSeq, prompt: prior.prompt, deadline,
                });
                if (found.state === 'done') {
                    await settleReply({ state, record: prior, event, messageKey: message.key, chatKey: message.chat.key, found });
                }
                else if (found.state === 'timeout') {
                    prior.status = 'timeout';
                    prior.error = 'REPLY_TIMEOUT';
                    prior.updatedAt = now();
                    persist(state);
                }
            }
            return { kind: 'handled', by: 'zawaluduo' };
        }

        const text = String(message.text ?? '').trim();
        if (!text) {
            state.messages[message.key] = {
                status: 'failed', at: now(), updatedAt: now(), chatKey: binding.chatKey,
                world: binding.world, agent: binding.agent, error: 'EMPTY_TEXT',
            };
            persist(state);
            return { kind: 'handled', by: 'zawaluduo' };
        }
        const input = text.slice(0, IM_BRIDGE_INPUT_MAX_CHARS);
        const record = {
            status: 'started', at: now(), updatedAt: now(),
            chatKey: binding.chatKey, world: binding.world, agent: binding.agent,
            textLength: text.length,
        };
        state.messages[message.key] = record;
        persist(state);

        let run;
        try {
            run = await runUserTurn(binding.world, binding.agent, input, { waitMs: 0, detail: true });
        }
        catch (error) {
            record.status = 'failed';
            record.error = String(error?.message || error);
            record.updatedAt = now();
            persist(state);
            log('warn', `im-bridge: ${message.key} 叫醒时抛错：${record.error}`);
            return { kind: 'handled', by: 'zawaluduo' };
        }
        if (!run || !run.ok) {
            const code = String(run?.error || 'UNKNOWN');
            record.status = 'failed';
            record.error = code;
            record.updatedAt = now();
            const notice = imBridgeFailureNotice(code);
            const sent = await deliver({ event, messageKey: message.key, chatKey: message.chat.key, text: notice });
            record.sendStatus = sent.status;
            if (sent.error)
                record.sendError = sent.error;
            persist(state);
            log('warn', `im-bridge: ${message.key} 没送进世界：${code}`);
            return { kind: 'handled', by: 'zawaluduo' };
        }
        if (!run.sessionId || typeof run.beforeSeq !== 'number' || typeof run.prompt !== 'string') {
            record.status = 'failed';
            record.error = 'NO_TURN_DETAIL';
            record.updatedAt = now();
            persist(state);
            log('warn', `im-bridge: ${message.key} runUserTurn 没给 detail（sessionId/beforeSeq/prompt）`);
            return { kind: 'handled', by: 'zawaluduo' };
        }

        record.sessionId = run.sessionId;
        record.beforeSeq = run.beforeSeq;
        record.prompt = run.prompt;
        record.updatedAt = now();
        persist(state);

        const deadline = now() + config.replyTimeoutMs;
        const found = await waitForTurnReply({
            sessionId: run.sessionId, beforeSeq: run.beforeSeq, prompt: run.prompt, deadline,
        });
        if (found.state === 'timeout') {
            record.status = 'timeout';
            record.error = 'REPLY_TIMEOUT';
            record.updatedAt = now();
            persist(state);
            await deliver({
                event, messageKey: message.key, chatKey: message.chat.key,
                text: '（信送到了，但她还没回完。可以稍后在控制台看看。）',
            });
            log('warn', `im-bridge: ${message.key} 等回信超时（${config.replyTimeoutMs}ms）`);
            return { kind: 'handled', by: 'zawaluduo' };
        }
        await settleReply({ state, record, event, messageKey: message.key, chatKey: message.chat.key, found });
        return { kind: 'handled', by: 'zawaluduo' };
    }

    /** 拿到 findTurnReply 的 done 结果 → 发回信 / 写账。 */
    async function settleReply({ state, record, event, messageKey, chatKey, found }) {
        const reply = clipImReply(found.reply || '');
        if (!reply) {
            record.status = 'no-reply';
            record.updatedAt = now();
            record.reason = found.reason || undefined;
            delete record.prompt;
            persist(state);
            await deliver({ event, messageKey, chatKey, text: '（这一轮她没有回话。）' });
            return;
        }
        record.reply = reply;
        record.replyLength = reply.length;
        record.updatedAt = now();
        const sent = await deliver({ event, messageKey, chatKey, text: reply });
        record.sendStatus = sent.status;
        record.status = sent.ok ? 'replied' : 'send-' + sent.status;
        if (sent.error)
            record.sendError = sent.error;
        delete record.prompt;
        record.updatedAt = now();
        persist(state);
        log(sent.ok ? 'info' : 'warn', `im-bridge: ${messageKey} 回信 ${sent.status}${sent.error ? '：' + sent.error : ''}`);
    }

    return { handleMessage };
}
