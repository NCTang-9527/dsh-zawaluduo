/**
 * THE WORLD · agent 工具包
 *
 * 挂在一个通用预设里；每个 agent 用它的时候：
 *   1. 从会话工作区推导自己是谁（homes/<id>/workspace）
 *   2. 从自己家里读 .gateway-token
 *   3. 调中间层（gateway）执行，网关做策略和审计
 *
 * 本插件不做任何权限判断——判断只在网关。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

import { allowsInTurn, isolateTools } from './isolation.mjs';
import { dataDir } from '../plugin/lib/layout.mjs';

/**
 * 本地版 defineTool：把参数 DSL 转成 JSON Schema。
 * 插件是 link 安装、不在 profile 里，import '@deepseek-ai/dsh-tools' 解析不到，
 * 所以这里自带转换，保证注册表拿到的是合法 schema。
 */
function toJsonSchema(spec) {
    const properties = {};
    const required = [];
    for (const [key, value] of Object.entries(spec || {})) {
        const { required: isRequired, ...rest } = value || {};
        properties[key] = rest;
        if (isRequired)
            required.push(key);
    }
    return {
        type: 'object',
        properties,
        ...(required.length ? { required } : {}),
        additionalProperties: false,
    };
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

const DEFAULT_BASE = process.env.ZAWALUDUO_GATEWAY?.trim() || 'http://127.0.0.1:8787';
/** 朋友圈服务：和网关分两个端口，扩展位（以后换域名/隧道也在这一处） */
const MOMENTS_BASE = process.env.ZAWALUDUO_MOMENTS?.trim() || 'http://127.0.0.1:8790';

function textResult(text) {
    return { schema: { type: 'string' }, render: () => [{ type: 'text', text }] };
}

// ---------- 工具隔离（T03 / D-41） ----------

/**
 * 隔离结果，供 `/health` 读（写到 `<root>/data/tool-isolation.json`）。
 * 只写一次：每个进程的隔离结果不会变，反复写只会制造噪声。
 */
let isolationStatus;
let isolationWritten = false;

/** 把隔离结果落盘（`/health` 与控制台读它）。root 由第一次工具调用时的家目录推出来。 */
function writeIsolationStatus(root) {
    if (isolationWritten || !isolationStatus || !root)
        return;
    isolationWritten = true;
    try {
        const dir = dataDir(root);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, 'tool-isolation.json'), `${JSON.stringify({
            ...isolationStatus,
            at: new Date().toISOString(),
        }, null, 2)}\n`, 'utf8');
    }
    catch { /* 写不了就算了，日志里还有一份 */ }
}

/** 从工作区路径找 homes/<agent> */
function agentHomeFromCwd(cwd) {
    let dir = cwd;
    for (let i = 0; i < 6; i += 1) {
        const parent = dirname(dir);
        if (basename(parent) === 'homes')
            return { id: basename(dir), home: dir };
        if (parent === dir)
            break;
        dir = parent;
    }
    return undefined;
}

function tokenFor(home) {
    const file = join(home, '.gateway-token');
    if (!existsSync(file))
        return undefined;
    return readFileSync(file, 'utf8').trim();
}

async function resolveBinding(ctx, exec) {
    if (!exec.agent)
        return { error: '这个会话没有绑定 agent（不在 homes/<id>/workspace 下工作）' };
    const cwd = await ctx.workingDirectory.ensure(exec.agent, exec.signal);
    const found = agentHomeFromCwd(cwd);
    if (!found)
        return { error: `工作区不在 homes/<id>/ 下：${cwd}` };
    const token = tokenFor(found.home);
    // 家目录是 <root>/worlds/<w>/homes/<id>，往上四层就是世界根
    writeIsolationStatus(resolve(found.home, '..', '..', '..', '..'));
    if (!token)
        return { error: `${found.id} 还没有 .gateway-token，先在控制台把它创建完整` };
    return { agent: found.id, token, base: DEFAULT_BASE };
}

function qs(params) {
    return Object.entries(params || {})
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
        .join('&');
}

async function callGateway(binding, method, path, params, body, signal) {
    const query = qs(params);
    const url = `${binding.base}${path}${query ? '?' + query : ''}`;
    const res = await fetch(url, {
        method,
        signal,
        headers: {
            authorization: `Bearer ${binding.token}`,
            accept: 'application/json',
            ...(body ? { 'content-type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
    });
    const raw = await res.text();
    let json;
    try {
        json = JSON.parse(raw);
    }
    catch {
        json = { raw };
    }
    if (!res.ok)
        throw new Error(`${json.error ?? 'HTTP ' + res.status}: ${json.message ?? raw.slice(0, 200)}`);
    return json;
}

async function callMoments(binding, method, path, body, signal) {
    const res = await fetch(`${MOMENTS_BASE}${path}`, {
        method,
        signal,
        headers: {
            authorization: `Bearer ${binding.token}`,
            accept: 'application/json',
            ...(body ? { 'content-type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
    });
    const raw = await res.text();
    let json;
    try {
        json = JSON.parse(raw);
    }
    catch {
        json = { raw };
    }
    if (!res.ok)
        throw new Error(`${json.error ?? 'HTTP ' + res.status}: ${json.message ?? raw.slice(0, 200)}`);
    if (res.status === 204 || raw.trim() === '')
        return { ok: true };
    return json;
}

/** 回给模型的摘要：不把整页 HTML / 全部评论灌进去 */
function compactPost(post) {
    return {
        id: post.id,
        author: post.name || post.author,
        text: String(post.text ?? '').slice(0, 160),
        at: post.createdAt,
        likes: post.likes,
        comments: post.comments,
        url: post.url,
    };
}

function needId(args) {
    const id = String(args.id ?? '').trim();
    if (!id)
        throw new Error('这个动作需要 id');
    return id;
}

function tool(name, description, parameters, run) {    return defineTool({
        name,
        description,
        parameters,
        // 渲染必须用返回值；写死空串会让模型收到一屏空白结果
        output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value ?? '') }] },
        async execute(args, exec) {
            const binding = await resolveBinding(ctxRef, exec);
            if (binding.error)
                throw new Error(binding.error);
            const value = await run(binding, args, exec);
            return JSON.stringify(value, null, 2);
        },
    });
}

let ctxRef;

/**
 * 身份变量名。预设的 persona 段是 `complete: true`，它会把宿主默认设定和
 * **所有其它 section** 一起压掉——控制台插件挂的 section 也进不来。
 * 但 `{{变量}}` 插值发生在 section 之内，complete 压不掉，所以身份走变量：
 *   - 这里注册默认值（空串），保证没有控制台插件时也不会因为变量缺失而报错；
 *   - 控制台插件按 agent 覆盖成 who.md / persona.md / prompt.md 的真实内容。
 */
const IDENTITY_VARIABLE = 'zawaluduo_identity';

/**
 * DSH 的 Cordis 插件声明：tools / workingDirectory 是 apply 的前置服务。
 *
 * 不能在 apply 里用 `ctx.inject([...], cb)` 再注册工具：那会创建一个子作用域，
 * 工具虽注册成功，却不在 agent 的可见作用域里；模型看到的是「unknown tool」。
 * 官方工具插件也是静态声明 inject，然后在 apply 的 ctx 上直接 register。
 */
export const inject = ['tools', 'workingDirectory'];

export function apply(ctx) {
    // 默认身份变量：空串。必须注册，否则 complete 段里的 {{zawaluduo_identity}}
    // 会以 "unknown prompt variable" 抛错、整个 system prompt 组装失败。
    // 单独 inject，避免 systemPrompt 不可用时把工具注册一起拖下水。
    try {
        ctx.inject(['systemPrompt'], (scoped) => {
            try {
                scoped.effect(() => scoped.systemPrompt.variable(IDENTITY_VARIABLE, () => ''), 'zawaluduo.identity-default');
            }
            catch (error) {
                ctx.logger?.warn?.(`dsh-zawaluduo-agent: 身份变量默认值注册失败：${String(error && error.message || error)}`);
            }
        });
    }
    catch { /* 没有 systemPrompt 服务时，控制台插件会补注册 */ }

    {
        // 工具执行时用插件自己的上下文取工作目录；静态 inject 已保证服务就绪。
        ctxRef = ctx;
        const tools = ctx.tools;

        /**
         * T06：注册时带上「按回合裁」的条件。
         *
         * 回合类型由控制台在唤醒前写进 `globalThis.__dshZawaluduoTurnKind`（同进程），
         * 这里只读；读不到、或这个 DSH 版本的 `when` 不生效，都会退回「全量工具」——
         * 宁可多发 schema，也不能把她在回合里要用的工具藏掉。
         */
        const reg = (definition) => tools.register(definition, {
            when: ({ agent } = {}) => {
                try {
                    const kind = globalThis.__dshZawaluduoTurnKind?.get?.(agent && agent.id);
                    return allowsInTurn(definition.name, kind);
                }
                catch {
                    return true;
                }
            },
        });

        // T03：先隔离，再注册自己的工具。
        // 顺序有意为之——strict 模式下抛错时，一个工具都还没注册，不会留下半个世界。
        const isolation = isolateTools({ tools });
        isolationStatus = isolation;
        if (isolation.mode === 'restrict' && isolation.verified) {
            ctx.logger?.info?.(`dsh-zawaluduo-agent: 工具隔离已生效（隐藏 ${isolation.inherited} 个宿主工具，guard=${isolation.guarded ? 'on' : 'off'}）`);
        }
        else if (isolation.mode === 'guard') {
            ctx.logger?.warn?.(`dsh-zawaluduo-agent: tools.restrict 不可用，退到 guard（执行期拒绝；schema 仍会发给模型，见 T03）`);
        }
        else if (isolation.mode === 'restrict') {
            // restrict 调了但没有 guard 兜底/无法确认：如实报告可能泄漏的宿主工具
            ctx.logger?.error?.(`dsh-zawaluduo-agent: 隔离未完全确认，仍有 ${isolation.leaked.length} 个宿主工具可能可见：${isolation.leaked.slice(0, 5).join(', ')}`);
        }
        else {
            const degraded = String(process.env.DSH_ZAWALUDUO_TOOL_ISOLATION ?? '').trim() === 'degraded';
            const message = 'dsh-zawaluduo-agent: 这个 DSH 版本既没有 tools.restrict 也没有 tools.guard，'
                + '居民会看见宿主的全部工具（shell / 文件 / 浏览器）。'
                + (degraded ? '已按 degraded 模式继续运行。' : '拒绝激活（要强行运行请设 DSH_ZAWALUDUO_TOOL_ISOLATION=degraded）。');
            if (!degraded)
                throw new Error(message);
            ctx.logger?.error?.(message);
        }

        reg(tool('whoami', '我是谁（角色 id 与世界）', {}, async (b) => callGateway(b, 'GET', '/v1/me')));

        // 世界引擎：地图、移动、买卖、说话、收信。规则和状态都在网关里，模型只提交动作。
        reg(tool('world', '世界里的行动：看状态、看背包、看自己的账本、移动、买东西、用道具、说话、寄信、收信、给东西、给城主递话、结束回合。每个动作有行动值成本，不够会被拒绝。', {
            action: {
                type: 'string', required: true,
                enum: ['state', 'ledger', 'look', 'bag', 'go', 'buy', 'use', 'talk', 'letter', 'give', 'to-lord', 'mail', 'wait', 'end'],
                description: 'state 看位置、行动值、余额和背包 | bag 看背包 | ledger 看自己的账本流水（只含自己）| look 看当前地点 | go 移动（place）| buy 买东西（item, qty）| use 用一个背包里的道具（item）| talk 面对面说话（to, text）| letter 寄信（to, text，要邮票）| give 把米或钱给同地点的人（to, item, qty）| to-lord 给城主递一句话（text，不花邮票）| mail 收信 | wait 用掉剩余行动值 | end 结束回合',
            },
            place: { type: 'string', description: 'go 的目标地点 id（先 state 看相邻地点）' },
            item: { type: 'string', description: 'buy 买什么：rice 米 / stamp 邮票 / 商店里的道具（先 state 或 look 看货架，道具见 items.json）；use 用哪个道具；give 给什么：rice 米 / money 钱' },
            qty: { type: 'number', description: 'buy 数量，默认 1，最多 5；give 米 1–5 袋、钱 1–100 元' },
            to: { type: 'string', description: 'talk / letter / give 的对象 agent id（give 要求同地点）' },
            text: { type: 'string', description: 'talk / letter / to-lord 的内容（to-lord 最多 500 字）' },
            // 幂等键：网络重试/超时重发时带上同一个 id，世界只会改一次。
            // 不填也能用（网关照常执行），只是这类重试不再被自动去重。
            action_id: { type: 'string', description: '可选。同一个逻辑动作重试时复用同一个 id（如 turn-20261205-0800-go-1），避免重复扣 AP/扣钱' },
        }, async (b, args, exec) => callGateway(b, 'POST', '/v1/world', null, {
            action: args.action,
            place: args.place,
            item: args.item,
            qty: args.qty,
            to: args.to,
            text: args.text,
            action_id: args.action_id,
        }, exec?.signal)));

        // C 系列：主 agent 主动给主人发消息（发到主人 QQ / 控制台「主人信箱」）。
        // 不是世界回合：不耗 AP、不 openTurn；只有该世界的 primaryAgent 能用（网关会校验，其他人得到 NO_EXTERNAL_CHANNEL）。
        reg(tool('tell_owner', '给主人发一条消息（会发到主人的 QQ 和控制台「主人信箱」）。只有主 agent 能用；不花行动值，也不算一个回合。', {
            text: { type: 'string', required: true, description: '想对主人说的话，1–500 字' },
        }, async (b, args, exec) => callGateway(b, 'POST', '/v1/owner-message', null, { text: args.text }, exec?.signal)));

        // 承诺（T4.4）：答应别人的事记下来，到期没做会被记成失信。
        // 一个工具三个动作而不是三个工具：schema 每轮都要发，多一个就多一份钱。
        reg(tool('promise', '答应别人的事记在这里；也可以留一张给自己的便条（to: me + remind）。到期没做的会被记成失信。', {
            action: {
                type: 'string', required: true,
                enum: ['add', 'done', 'list'],
                description: 'add 记一条（to, what, due 或 remind）| done 标完成（id）| list 看还欠着什么',
            },
            to: { type: 'string', description: 'add：答应谁（镇上居民的 id，先 town_list 看有谁）；写 me 就是留给自己的便条' },
            what: { type: 'string', description: 'add：答应了什么 / 要提醒自己什么，一句话，40 字以内' },
            due: { type: 'string', description: 'add：什么时候到期，today / tomorrow / YYYY-MM-DD；不填就不过期（便条不用它）' },
            remind: { type: 'string', description: 'add 且 to=me 时必填：next 下一次醒来 / today 今天 / tomorrow 明天。只响一次' },
            id: { type: 'string', description: 'done：list 里那条的 id' },
        }, async (b, args) => callGateway(b, 'POST', '/v1/promise', null, {
            action: args.action,
            to: args.to,
            what: args.what,
            due: args.due,
            remind: args.remind,
            id: args.id,
        })));

        reg(tool('list_files', '列出我自己的家或世界目录', {
            path: { type: 'string', required: true, description: 'my: 或 world:' },
        }, async (b, args) => callGateway(b, 'GET', '/v1/list', { path: args.path })));

        reg(tool('read_file', '读文件', {
            path: { type: 'string', required: true, description: 'my:persona.md / world:lore/x.md / town:xiaoman:public/notes' },
        }, async (b, args) => callGateway(b, 'GET', '/v1/read', { path: args.path })));

        reg(tool('write_file', '写自己的 .md 文件。path 必须以 my: 开头，例如 my:private/想法.md、my:public/notes/x.md', {
            path: { type: 'string', required: true, description: 'my:private/… 或 my:public/… 或 my:outbox/…' },
            text: { type: 'string', required: true },
        }, async (b, args) => callGateway(b, 'PUT', '/v1/write', { path: args.path }, { text: args.text })));

        reg(tool('read_diary', '读自己某天的日记', {
            date: { type: 'string', required: true, description: 'YYYY-MM-DD' },
        }, async (b, args) => callGateway(b, 'GET', '/v1/diary', { date: args.date })));

        reg(tool('list_posts', '看自己的说说', {}, async (b) => callGateway(b, 'GET', '/v1/posts')));

        reg(tool('post', '发一条说说', {
            text: { type: 'string', required: true, description: '1–4000 字' },
        }, async (b, args) => callGateway(b, 'POST', '/v1/posts', null, { text: args.text })));

        reg(tool('delete_post', '删自己的一条说说', {
            index: { type: 'number', required: true },
        }, async (b, args) => callGateway(b, 'DELETE', `/v1/posts/${Number(args.index)}`)));

        reg(tool('town_list', '看看镇上都有谁', {}, async (b) => callGateway(b, 'GET', '/v1/town')));

        reg(tool('town_read', '看别人的公开区（只能 public）', {
            agent: { type: 'string', required: true },
            path: { type: 'string', description: 'public 或 public/notes' },
        }, async (b, args) => callGateway(b, 'GET', `/v1/town/${encodeURIComponent(args.agent)}`, { path: args.path ?? 'public' })));

        reg(tool('town_message', '给别人的留言板写一句话', {
            agent: { type: 'string', required: true },
            text: { type: 'string', required: true },
        }, async (b, args) => callGateway(b, 'POST', `/v1/town/${encodeURIComponent(args.agent)}/messages`, null, { text: args.text })));

        /**
         * T30 / D-60：检索与回读。
         *
         * 两个工具而不是一个：`find` 回答「哪几条沾边」，`read` 回答「那条原文是什么」。
         * 合成一个，模型一次就会拿到整篇日记——上下文就是这么被吃掉的。
         * 返回的 `ref` 里绑着正文 hash，原文被改过会报 `sourceChanged`（绝不返回改过的正文）。
         */
        reg(tool('memory_find', '在自己的记忆里找：说过的话（chat）、日记（diary）、说说（space）。返回 ref，再用 memory_read 看原文。', {
            query: { type: 'string', description: '要找的词；留空＝按时间列最近的几条' },
            kind: { type: 'string', description: 'chat 说过的话（默认）/ diary 日记 / space 说说' },
            from: { type: 'string', description: '起始日 YYYY-MM-DD，默认最近 90 天' },
            to: { type: 'string', description: '结束日 YYYY-MM-DD，默认今天' },
            limit: { type: 'number', description: '1–50，默认 10' },
        }, async (b, args, exec) => callGateway(b, 'GET', '/v1/memory/find', {
            query: args.query,
            kind: args.kind,
            from: args.from,
            to: args.to,
            limit: args.limit,
        }, undefined, exec?.signal)));

        reg(tool('memory_read', '按 memory_find 给的 ref 读回原文。原文改过会报 sourceChanged。', {
            ref: { type: 'string', required: true, description: 'memory_find 返回的 ref（m1.…）' },
        }, async (b, args, exec) => callGateway(b, 'GET', '/v1/memory/read', { ref: args.ref }, undefined, exec?.signal)));

        // 外面的朋友圈：一个工具 + action，别为每个动作都塞一份 schema
        reg(tool('moments', '外面的朋友圈（公开可见）：发帖、看时间线、评论、点赞、删除。和世界里的 post 不同，这里的东西外人能看到。', {
            action: {
                type: 'string',
                required: true,
                enum: ['post', 'feed', 'get', 'comment', 'reply', 'like', 'unlike', 'delete', 'whoami'],
                description: 'post 发帖 | feed 时间线 | get 看单帖 | comment 评论 | reply 回复评论 | like 点赞 | unlike 取消赞 | delete 删帖/删评论 | whoami',
            },
            text: { type: 'string', description: 'post / comment 的正文（post 最多 4000 字）' },
            id: { type: 'string', description: '帖子 id（p_…）或评论 id（c_…）' },
            media: { type: 'array', items: { type: 'string' }, description: '图片路径，如 my:public/album/x.png（最多 9 张）' },
            replyTo: { type: 'string', description: 'reply 时回复的评论 id' },
            author: { type: 'string', description: 'feed 只看某个角色' },
            limit: { type: 'number', description: 'feed 条数，默认 20' },
            before: { type: 'string', description: 'feed 翻页游标（上一页返回的 next）' },
        }, async (b, args, exec) => {
            const action = String(args.action ?? '').trim();
            if (action === 'whoami')
                return callMoments(b, 'GET', '/v1/me', undefined, exec.signal);
            if (action === 'post') {
                const text = String(args.text ?? '').trim();
                if (!text)
                    throw new Error('post 需要 text');
                return callMoments(b, 'POST', '/v1/posts', {
                    text,
                    media: Array.isArray(args.media) && args.media.length ? args.media : undefined,
                }, exec.signal);
            }
            if (action === 'feed') {
                const query = qs({ author: args.author, limit: args.limit, before: args.before });
                const page = await callMoments(b, 'GET', `/v1/posts${query ? '?' + query : ''}`, undefined, exec.signal);
                return { items: (page.items || []).map(compactPost), next: page.next ?? null };
            }
            if (action === 'get') {
                const post = await callMoments(b, 'GET', `/v1/posts/${encodeURIComponent(needId(args))}`, undefined, exec.signal);
                return {
                    ...compactPost(post),
                    text: post.text,
                    likers: (post.likers || []).map((item) => item.name),
                    comments: (post.commentList || []).map((item) => ({
                        id: item.id,
                        name: item.name,
                        text: String(item.text ?? '').slice(0, 200),
                        at: item.createdAt,
                    })),
                };
            }
            if (action === 'comment' || action === 'reply') {
                const postId = needId(args);
                const text = String(args.text ?? '').trim();
                if (!text)
                    throw new Error(`${action} 需要 text`);
                const replyTo = args.replyTo ? String(args.replyTo).trim() : undefined;
                if (action === 'reply' && !replyTo)
                    throw new Error('reply 需要 replyTo（被回复评论的 id）');
                return callMoments(b, 'POST', `/v1/posts/${encodeURIComponent(postId)}/comments`, { text, replyTo }, exec.signal);
            }
            if (action === 'like' || action === 'unlike') {
                return callMoments(b, action === 'like' ? 'PUT' : 'DELETE', `/v1/posts/${encodeURIComponent(needId(args))}/like`, undefined, exec.signal);
            }
            if (action === 'delete') {
                const id = needId(args);
                return callMoments(b, 'DELETE', id.startsWith('c_') ? `/v1/comments/${encodeURIComponent(id)}` : `/v1/posts/${encodeURIComponent(id)}`);
            }
            throw new Error(`未知 action：${action}`);
        }));
    }
}
