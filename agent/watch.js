/**
 * THE WORLD · 观察者工具包（T32 / D-62）
 *
 * **和 `index.js` 是两个入口，不是一个入口加开关。**
 *
 * 设计稿写的是「给 `agent/index.js` 加 `Config.mode` 门」，但这里改成了两个模块：
 *   - `Config` 需要 Schemastery 的 Standard Schema，而本包是 **link 安装**——
 *     解析从真实路径开始，`@deepseek-ai/schemastery` 不在它的祖先目录里，import 不进来
 *     （`index.js` 里自带 `toJsonSchema` 就是因为同一个原因解析不到 `dsh-tools`）；
 *   - 导出一个普通对象当 `Config` 会被 Cordis 判成非法 schema，**配置校验失败会让
 *     launcher 退出**——那是「开不了机」，不是「观察者不好用」。
 *
 * 两个模块的失败代价完全不同：subpath 解析不到时 Cordis 只通过 logger 报一条，
 * 进程照常启动（教程第 1 章明说）。所以「观察者坏了」最多是观察者坏了。
 *
 * 三条边界（工具组合即权限，不依赖 permissionPresets——0.2.2-rc.5 没有只读档，D-35）：
 *   1. **不挂 fs / bash / 网关**：这里只有两个只读工具，能读什么由白名单决定；
 *   2. **不进 `homes/`、不进角色列表、不被钟唤醒、不进抄本、不进网关**；
 *   3. 花费单独记 `<root>/data/watch-spend.json`，**不混进她的 `usage.json`**。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

import {
    dataFile, diaryFile, homeDir, homeFile, homesDirOf, postsFile, sharedFile, watchSpendFile, worldDir, worldsDir,
} from '../plugin/lib/layout.mjs';
import { appendEntry } from '../plugin/lib/chronicle.mjs';

/** 观察者一次最多列几条事件。 */
const EVENT_TAIL = 5;
/** 观察者花费账里保留最近几次逐次明细（够一天用，且不让文件无限长）。 */
const WATCH_CALL_TAIL = 50;

function toJsonSchema(spec) {
    const properties = {};
    const required = [];
    for (const [key, value] of Object.entries(spec || {})) {
        const { required: isRequired, ...rest } = value || {};
        properties[key] = rest;
        if (isRequired)
            required.push(key);
    }
    return { type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false };
}

function defineTool(options) {
    return {
        name: options.name,
        description: options.description,
        parameters: toJsonSchema(options.parameters),
        output: { schema: options.output.schema, render: options.output.render },
        execute: options.execute,
    };
}

function readJson(file) {
    try {
        const text = readFileSync(file, 'utf8');
        return JSON.parse(text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text);
    }
    catch {
        return undefined;
    }
}

function readJsonl(file, limit) {
    let text;
    try {
        text = readFileSync(file, 'utf8');
    }
    catch {
        return [];
    }
    const rows = [];
    for (const line of text.split('\n')) {
        const raw = line.trim();
        if (!raw)
            continue;
        try {
            rows.push(JSON.parse(raw));
        }
        catch { /* 坏行跳过 */ }
    }
    return Number.isFinite(limit) ? rows.slice(-limit) : rows;
}

function readText(file) {
    try {
        return readFileSync(file, 'utf8');
    }
    catch {
        return undefined;
    }
}

/** 本地日（和引擎/插件同一套日历）。 */
const localDay = () => new Intl.DateTimeFormat('sv-SE').format(new Date());

/**
 * 从会话 cwd 反推世界根：观察者的 cwd 是 `<root>/watch/workspace`。
 *
 * 居民家会话（`<root>/worlds/<w>/homes/<id>/workspace`）**不归这里管**——
 * 那种会话应该挂居民预设，工具也应该是 `index.js` 那一套。
 */
function rootFromCwd(cwd) {
    if (typeof cwd !== 'string' || !cwd)
        return undefined;
    const abs = resolve(cwd);
    // <root>/watch/workspace → <root>/watch → <root>
    if (basename(dirname(abs)) === 'watch')
        return dirname(dirname(abs));
    return undefined;
}

/** 这个世界用哪个 world：优先 `default`，否则取唯一的一个。 */
function pickWorld(root) {
    const base = worldsDir(root);
    if (!existsSync(base))
        return undefined;
    let names;
    try {
        names = readdirSync(base, { withFileTypes: true })
            .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
            .map((entry) => entry.name)
            .filter((name) => /^[\w.-]+$/.test(name))
            .sort();
    }
    catch {
        return undefined;
    }
    if (names.includes('default'))
        return 'default';
    return names[0];
}

async function resolveWatch(ctx, exec) {
    if (!exec.agent)
        return { error: '这个会话没有绑定 agent' };
    let cwd;
    try {
        cwd = await ctx.workingDirectory.ensure(exec.agent, exec.signal);
    }
    catch (error) {
        return { error: `拿不到工作目录：${String(error && error.message || error)}` };
    }
    const root = rootFromCwd(cwd);
    if (!root)
        return { error: `观察者的工作区应当在 <root>/watch/workspace 下，实际是：${cwd}` };
    const world = pickWorld(root);
    if (!world)
        return { error: `${worldsDir(root)} 下没有任何世界` };
    return { root, world, cwd };
}

/**
 * 观察者读某个居民家的**白名单文件**。
 *
 * 白名单是硬约束，不是提示：观察者能读的东西必须少到可以一句话说清
 * （「日记、说说、笔记」），否则「只读」会退化成「全都能看」。
 */
const READABLE = [
    /^diary\/\d{4}-\d{2}-\d{2}\.md$/,
    /^space\/posts\.jsonl$/,
    /^notes\/[\w.-]+\.(md|txt)$/,
];

function readableName(name) {
    const value = String(name ?? '').trim();
    if (!value || value.includes('..') || value.includes('\\'))
        return undefined;
    return READABLE.some((pattern) => pattern.test(value)) ? value : undefined;
}

/**
 * 与居民工具插件相同：tools / workingDirectory 静态注入，直接在 apply 的
 * 作用域注册。`ctx.inject` 的子作用域注册对 agent 不可见，会导致观察者
 * 三个工具都报 unknown tool。
 */
export const inject = ['tools', 'workingDirectory'];

export function apply(ctx) {
    {
        const tools = ctx.tools;
        const ctxRef = ctx;

        const reg = (definition) => tools.register(definition);

        /**
         * 世界概览：谁在、今天写了什么、花了多少、最近发生了什么。
         *
         * **不返回 token、不返回收件箱、不返回别人的私人文件内容**——
         * 这是「编年史作者需要的最小事实集」，不是「管理员面板」。
         */
        reg(defineTool({
            name: 'world_overview',
            description: '看这个世界今天的样子：有谁、在哪儿、今天写了多少日记和说说、花了多少钱、最近发生了什么。只读。',
            parameters: {},
            output: { schema: { type: 'object' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }] },
            async execute(_args, exec) {
                const bound = await resolveWatch(ctxRef, exec);
                if (bound.error)
                    throw new Error(bound.error);
                const { root, world } = bound;
                const day = localDay();
                const presence = readJson(join(worldDir(root, world), 'presence.json')) ?? {};
                const homes = homesDirOf(root, world);
                let ids = [];
                try {
                    ids = readdirSync(homes, { withFileTypes: true })
                        .filter((entry) => entry.isDirectory())
                        .map((entry) => entry.name)
                        .filter((id) => /^[\w.-]+$/.test(id))
                        .sort();
                }
                catch { /* 没有 homes 就是空世界 */ }

                const agents = ids.map((id) => {
                    const meta = readJson(homeFile(root, world, id, 'agent.json')) ?? {};
                    return {
                        id,
                        name: typeof meta.name === 'string' ? meta.name : id,
                        place: presence[id]?.place ?? null,
                        diaryToday: readText(diaryFile(root, world, id, day)) ? true : false,
                        posts: readJsonl(postsFile(root, world, id)).length,
                    };
                });

                const spend = readJson(dataFile(root, 'spend'));
                const events = readJsonl(join(worldDir(root, world), 'events.jsonl'), 200)
                    .filter((event) => String(event?.at ?? '').slice(0, 10) === day)
                    .slice(-EVENT_TAIL)
                    // DSH 要求工具 canonical output 是 lossless JSON；undefined 字段会被判
                    // INVALID_TOOL_OUTPUT（world_overview 曾因此完全不可用）。缺失值显式写 null。
                    .map((event) => ({
                        kind: event.kind ?? null,
                        agent: event.agent ?? null,
                        to: event.to ?? null,
                        place: event.place ?? null,
                        at: event.at ?? null,
                    }));

                return {
                    world,
                    day,
                    agents,
                    today: {
                        diaries: agents.filter((item) => item.diaryToday).length,
                        events: events.length,
                    },
                    spendToday: spend && spend.day === day ? spend.yuan : 0,
                    recentEvents: events,
                    worldDoc: readText(sharedFile(root, world, 'world.md'))?.slice(0, 1200) ?? '',
                };
            },
        }));

        /** 读一个居民的日记 / 说说 / 笔记（白名单，`..` 一律拒）。 */
        reg(defineTool({
            name: 'read_agent',
            description: '读某个居民允许被看的那几样东西：日记（diary/YYYY-MM-DD.md）、说说（space/posts.jsonl）、笔记（notes/*.md）。只读。',
            parameters: {
                id: { type: 'string', required: true, description: '居民 id（先 world_overview 看有谁）' },
                file: { type: 'string', required: true, description: 'diary/2026-12-12.md 或 space/posts.jsonl 或 notes/xxx.md' },
            },
            output: { schema: { type: 'object' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }] },
            async execute(args, exec) {
                const bound = await resolveWatch(ctxRef, exec);
                if (bound.error)
                    throw new Error(bound.error);
                const { root, world } = bound;
                const id = String(args.id ?? '').trim();
                if (!/^[\w.-]+$/.test(id) || id === '.' || id === '..')
                    throw new Error(`不合法的人 id：${id}`);
                const name = readableName(args.file);
                if (!name)
                    throw new Error('只能读 diary/<日>.md、space/posts.jsonl、notes/<名字>.md');
                if (!existsSync(homeDir(root, world, id)))
                    throw new Error(`没有这个人：${id}`);
                const text = readText(homeFile(root, world, id, name));
                if (text === undefined)
                    throw new Error(`没有这个文件：${id}/${name}`);
                return { id, file: name, bytes: Buffer.byteLength(text), text: text.slice(0, 8000) };
            },
        }));

        /**
         * T33：**唯一的写入口**。
         *
         * 观察者只能通过它写编年史——`POST /chronicle` 仍然是 403（主人也不能改原文，D-15）。
         * 锚点由 `appendEntry` 生成，不由模型给：模型写锚点会漏、会重、会写错格式，
         * 而升格与 ref 跳转全靠它定位。
         *
         * `refs` 里必须至少有一个 `m1.`：**没有证据的条目不许进编年史**。
         * 这里先挡一道（给出明确的错误让模型改），插件在唤醒后还会再校验一次。
         */
        reg(defineTool({
            name: 'chronicle_append',
            description: '往这一天的编年史里写一条。refs 必须是事实摘要里给出的 m1.… 证据，至少一条。没有证据就不要写。',
            parameters: {
                day: { type: 'string', required: true, description: 'YYYY-MM-DD（就是摘要里那个日期）' },
                period: { type: 'string', description: '时间段，如 19:40–20:10' },
                who: { type: 'string', description: '参与者，如「鲸鲸 ↔ probeagent」或「鲸鲸」' },
                cause: { type: 'string', description: '起因，一句话' },
                middle: { type: 'string', description: '经过，一句话' },
                result: { type: 'string', description: '结果，一句话' },
                refs: { type: 'string', required: true, description: '证据，从摘要里抄 m1.… 出来，多条用逗号分隔' },
            },
            output: { schema: { type: 'object' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
            async execute(args, exec) {
                const bound = await resolveWatch(ctxRef, exec);
                if (bound.error)
                    throw new Error(bound.error);
                const { root, world } = bound;
                const day = String(args.day ?? '').trim();
                if (!/^\d{4}-\d{2}-\d{2}$/.test(day))
                    throw new Error(`day 必须是 YYYY-MM-DD，收到 ${day}`);
                const refs = String(args.refs ?? '').trim();
                if (!/m1\.[A-Za-z0-9_-]+/.test(refs))
                    throw new Error('refs 里必须至少有一个 m1.… 证据；没有证据的条目不要写。');
                const result = appendEntry({
                    root,
                    world,
                    entry: {
                        day,
                        period: String(args.period ?? '').trim() || undefined,
                        who: String(args.who ?? '').trim() || '这一天的世界',
                        cause: args.cause,
                        middle: args.middle,
                        result: args.result,
                        refs,
                    },
                });
                return { ok: true, day, anchor: result.anchor, seq: result.seq, file: result.file };
            },
        }));
    }

    /**
     * 观察者的花费单独记一份。
     *
     * 为什么不能混进 `usage.json`：那份是**她的**用量账，混进去之后
     * 「她今天花了多少」这个问题就再也答不准了。观察者是另一个钱包。
     */
    try {
        ctx.on?.('session/event', (session, event) => {
            if (!event || event.type !== 'assistant/message' || !event.data?.usage)
                return;
            const cwd = session?.header?.cwd;
            const root = rootFromCwd(cwd);
            if (!root)
                return;
            try {
                const file = watchSpendFile(root);
                mkdirSync(dirname(file), { recursive: true });
                const day = localDay();
                const current = readJson(file);
                const sameDay = current && current.day === day;
                /**
                 * **只记 token，不在这里折算成钱。**
                 *
                 * 价目表在 `plugin/index.js`（`PRICE_TABLE` + 峰谷两档）。在这里再抄一份，
                 * 两处必然漂移——而「花了多少钱」这种数一旦有两个来源，就没有可信的那个了。
                 * 折算由控制台读 `/watch` 时用同一张表做（那里本来就有 `stepCost`）。
                 *
                 * 字段名必须和宿主一致：`inputTokens` / `outputTokens` / `cacheReadTokens`
                 * （不是 `input` / `output`——第一版写成后者，结果 yuan 恒为 0）。
                 */
                const usage = event.data.usage;
                const add = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
                /**
                 * **按次记下模型与调用时刻**，而不是只留一个当日汇总。
                 *
                 * 为什么：`/watch` 折算时如果拿「查询时刻」判峰谷，同一天里跨了峰谷
                 * （或建会话后改过默认模型）就必然和逐次账单对不上。这里把每次调用的
                 * 时刻、模型、token 一起留档，折算方按**调用时刻**计价即可，口径和居民
                 * 的 `spend.json` 一致。
                 *
                 * 只留最近 `WATCH_CALL_TAIL` 条：观察者一天调用个位数，留太多只会让
                 * 文件无限长；汇总字段仍然照旧，旧读取方不受影响。
                 */
                const source = event.data?.source ?? event.data?.message?.source;
                const model = source && typeof source.model === 'string' ? source.model : undefined;
                const at = typeof event.time === 'number' ? new Date(event.time).toISOString() : new Date().toISOString();
                const call = {
                    at,
                    ...(model ? { model } : {}),
                    inputTokens: add(usage.inputTokens),
                    outputTokens: add(usage.outputTokens),
                    cacheReadTokens: add(usage.cacheReadTokens),
                };
                const calls = sameDay && Array.isArray(current.calls_detail) ? current.calls_detail.slice() : [];
                calls.push(call);
                const next = {
                    day,
                    inputTokens: (sameDay ? add(current.inputTokens) : 0) + add(usage.inputTokens),
                    outputTokens: (sameDay ? add(current.outputTokens) : 0) + add(usage.outputTokens),
                    cacheReadTokens: (sameDay ? add(current.cacheReadTokens) : 0) + add(usage.cacheReadTokens),
                    calls: (sameDay ? add(current.calls) : 0) + 1,
                    calls_detail: calls.slice(-WATCH_CALL_TAIL),
                    updatedAt: new Date().toISOString(),
                };
                writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
            }
            catch { /* 记不下花费不该影响观察者说话 */ }
        });
    }
    catch { /* 没有事件服务就只靠 world_overview */ }
}
