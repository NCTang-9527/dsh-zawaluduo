#!/usr/bin/env node
/**
 * A · MCP 适配层（stdio）
 *
 * 把网关的 HTTP API 包成 MCP 工具，DSH 通过 dsh-mcp-client 挂载：
 *
 *   - id: mcp-zawaluduo
 *     name: '@deepseek-ai/dsh-mcp-client'
 *     config:
 *       serverName: zawaluduo
 *       transport: stdio
 *       command: node
 *       args: ['<绝对路径>/gateway/mcp.mjs']
 *       env:
 *         ZAWALUDUO_GATEWAY: http://127.0.0.1:8787
 *         ZAWALUDUO_MOMENTS: http://127.0.0.1:8790
 *         ZAWALUDUO_TOKEN: !!js process.env.ZAWALUDUO_TOKEN
 *
 * 工具全部转发给网关；本进程不做任何策略判断，策略只在网关里。
 */
import { createInterface } from 'node:readline';
import { basename } from 'node:path';

const BASE = process.env.ZAWALUDUO_GATEWAY?.trim() || 'http://127.0.0.1:8787';
const MOMENTS = process.env.ZAWALUDUO_MOMENTS?.trim() || 'http://127.0.0.1:8790';
const TOKEN = process.env.ZAWALUDUO_TOKEN?.trim() || '';

export const TOOLS = [
    { name: 'whoami', description: '我是谁（角色 id、世界）', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
    {
        name: 'list_files',
        description: '列出我自己的家或世界目录。path 形如 "my:"、"my:private"、"world:lore"',
        inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'my:… 或 world:…' } }, required: ['path'], additionalProperties: false },
    },
    {
        name: 'read_file',
        description: '读一个文件。path 形如 "my:persona.md"、"world:lore/地理.md"、"town:xiaoman:public/notes"',
        inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false },
    },
    {
        name: 'write_file',
        description: '写自己的 .md 文件。path 形如 "my:private/想法.md"、"my:public/notes/x.md"',
        inputSchema: { type: 'object', properties: { path: { type: 'string' }, text: { type: 'string' } }, required: ['path', 'text'], additionalProperties: false },
    },
    {
        name: 'read_diary',
        description: '读自己某天的日记',
        inputSchema: { type: 'object', properties: { date: { type: 'string', description: 'YYYY-MM-DD' } }, required: ['date'], additionalProperties: false },
    },
    { name: 'list_posts', description: '看自己的说说', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
    {
        name: 'post',
        description: '发一条说说（会出现在空间里）',
        inputSchema: { type: 'object', properties: { text: { type: 'string', description: '1–4000 字' } }, required: ['text'], additionalProperties: false },
    },
    {
        name: 'delete_post',
        description: '删除自己的一条说说',
        inputSchema: { type: 'object', properties: { index: { type: 'number', description: 'list_posts 返回的 index' } }, required: ['index'], additionalProperties: false },
    },
    { name: 'town_list', description: '看看镇上都有谁', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
    {
        name: 'town_read',
        description: '看别人的公开区，只能读 public',
        inputSchema: { type: 'object', properties: { agent: { type: 'string' }, path: { type: 'string', description: 'public、public/notes…' } }, required: ['agent'], additionalProperties: false },
    },
    {
        name: 'town_message',
        description: '给别人的留言板写一句话',
        inputSchema: { type: 'object', properties: { agent: { type: 'string' }, text: { type: 'string', description: '1–2000 字' } }, required: ['agent', 'text'], additionalProperties: false },
    },
    // T56：MCP 补齐原生工具已有的三类动作（共 14 个工具）。
    {
        name: 'world',
        description: '世界里的行动：看状态、移动、买东西、说话、寄信、收信、给东西、给城主递话、结束回合。每个动作有行动值成本，不够会被拒绝。',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['state', 'ledger', 'look', 'bag', 'go', 'buy', 'use', 'talk', 'letter', 'give', 'to-lord', 'mail', 'wait', 'end'], description: 'state 看状态 | ledger 看自己的账本流水（只含自己）| look 看当前地点 | go 移动（place）| buy 买东西（item, qty）| talk 面对面说话（to, text）| letter 寄信（to, text，要邮票）| give 把米或钱给同地点的人（to, item, qty）| to-lord 给城主递一句话（text，不花邮票）| mail 收信 | wait 用掉剩余行动值 | end 结束回合' },
                place: { type: 'string', description: 'go 的目标地点 id（先 state 看相邻地点）' },
                item: { type: 'string', description: 'buy 买什么：rice 米 / stamp 邮票；give 给什么：rice 米 / money 钱' },
                qty: { type: 'number', description: 'buy 数量，默认 1，最多 5；give 米 1–5 袋、钱 1–100 元' },
                to: { type: 'string', description: 'talk / letter / give 的对象 agent id（give 要求同地点）' },
                text: { type: 'string', description: 'talk / letter / to-lord 的内容（to-lord 最多 500 字）' },
                action_id: { type: 'string', description: '可选。同一个逻辑动作重试时复用同一个 id，避免重复扣 AP/扣钱' },
            },
            required: ['action'],
            additionalProperties: false,
        },
    },
    {
        name: 'promise',
        description: '答应别人的事记在这里；也可以留一张给自己的便条（to: me + remind）。到期没做的会被记成失信。',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['add', 'done', 'list'], description: 'add 记一条（to, what, due 或 remind）| done 标完成（id）| list 看还欠着什么' },
                to: { type: 'string', description: 'add：答应谁（镇上居民的 id，先 town_list 看有谁）；写 me 就是留给自己的便条' },
                what: { type: 'string', description: 'add：答应了什么 / 要提醒自己什么，一句话，40 字以内' },
                due: { type: 'string', description: 'add：什么时候到期，today / tomorrow / YYYY-MM-DD；不填就不过期（便条不用它）' },
                remind: { type: 'string', description: 'add 且 to=me 时必填：next 下一次醒来 / today 今天 / tomorrow 明天。只响一次' },
                id: { type: 'string', description: 'done：list 里那条的 id' },
            },
            required: ['action'],
            additionalProperties: false,
        },
    },
    {
        name: 'moments',
        description: '外面的朋友圈（公开可见）：发帖、看时间线、评论、点赞、删除。和世界里的 post 不同，这里的东西外人能看到。',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['post', 'feed', 'get', 'comment', 'reply', 'like', 'unlike', 'delete', 'whoami'], description: 'post 发帖 | feed 时间线 | get 看单帖 | comment 评论 | reply 回复评论 | like 点赞 | unlike 取消赞 | delete 删帖/删评论 | whoami' },
                text: { type: 'string', description: 'post / comment 的正文（post 最多 4000 字）' },
                id: { type: 'string', description: '帖子 id（p_…）或评论 id（c_…）' },
                media: { type: 'array', items: { type: 'string' }, description: '图片路径，如 my:public/album/x.png（最多 9 张）' },
                replyTo: { type: 'string', description: 'reply 时回复的评论 id' },
                author: { type: 'string', description: 'feed 只看某个角色' },
                limit: { type: 'number', description: 'feed 条数，默认 20' },
                before: { type: 'string', description: 'feed 翻页游标（上一页返回的 next）' },
            },
            required: ['action'],
            additionalProperties: false,
        },
    },
];

function qs(params) {
    return Object.entries(params)
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
        .join('&');
}

async function call(method, path, params, body, options = {}) {
    const root = (options && options.base) || BASE;
    const label = (options && options.label) || '网关';
    const query = params ? qs(params) : '';
    const url = `${root}${path}${query ? '?' + query : ''}`;
    let res;
    try {
        res = await fetch(url, {
            method,
            headers: {
                authorization: `Bearer ${(options && options.token) ?? TOKEN}`,
                accept: 'application/json',
                ...(body ? { 'content-type': 'application/json' } : {}),
            },
            body: body ? JSON.stringify(body) : undefined,
        });
    }
    catch (error) {
        // T56：MCP 是 stdio 长驻进程——上游没起不能让它崩；把「谁不可达」说清楚，由 tools/call 回 isError。
        const code = (error && error.cause && error.cause.code) || (error && error.code) || (error && error.message) || String(error);
        const failure = new Error(`${label}不可达（${root}）：${code}`);
        failure.code = 'UPSTREAM_UNAVAILABLE';
        throw failure;
    }
    const text = await res.text();
    let json;
    try {
        json = JSON.parse(text);
    }
    catch {
        json = { raw: text };
    }
    if (!res.ok) {
        // 错误码（NO_AP / BAD_REMIND / UNAUTHORIZED…）和 hint 一并透传，和原生工具的错误文本同义。
        const error = new Error(`${json.error ?? 'HTTP ' + res.status}: ${json.message ?? json.hint ?? text.slice(0, 200)}`);
        error.status = res.status;
        throw error;
    }
    if (res.status === 204 || text.trim() === '')
        return { ok: true };
    return json;
}

/** 回给模型的帖子摘要（与 agent/index.js 的 compactPost 同形）。 */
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

export async function callTool(name, args, options = {}) {
    const base = options.base ?? BASE;
    const token = options.token ?? TOKEN;
    const runner = options.runner ?? ((method, path, params, body, extra = {}) => call(method, path, params, body, {
        base: extra.base ?? base,
        token: extra.token ?? token,
        label: extra.label,
    }));
    const momentsBase = options.momentsBase ?? MOMENTS;
    const ctx = { base, token, runner, momentsBase };
    switch (name) {
        case 'whoami':
            return ctx.runner('GET', '/v1/me', null, undefined);
        case 'list_files':
            return ctx.runner('GET', '/v1/list', { path: args.path });
        case 'read_file':
            return ctx.runner('GET', '/v1/read', { path: args.path });
        case 'write_file':
            return ctx.runner('PUT', '/v1/write', { path: args.path }, { text: args.text });
        case 'read_diary':
            return ctx.runner('GET', '/v1/diary', { date: args.date });
        case 'list_posts':
            return ctx.runner('GET', '/v1/posts');
        case 'post':
            return ctx.runner('POST', '/v1/posts', null, { text: args.text });
        case 'delete_post':
            return ctx.runner('DELETE', `/v1/posts/${Number(args.index)}`);
        case 'town_list':
            return ctx.runner('GET', '/v1/town');
        case 'town_read':
            return ctx.runner('GET', `/v1/town/${encodeURIComponent(args.agent)}`, { path: args.path ?? 'public' });
        case 'town_message':
            return ctx.runner('POST', `/v1/town/${encodeURIComponent(args.agent)}/messages`, null, { text: args.text });
        case 'world': {
            // 与原生 world 工具同构：同一 POST /v1/world，同一批字段，响应原样返回（含错误码由 call 抛出）。
            return ctx.runner('POST', '/v1/world', null, {
                action: args.action,
                place: args.place,
                item: args.item,
                qty: args.qty,
                to: args.to,
                text: args.text,
                action_id: args.action_id,
            });
        }
        case 'promise':
            // 与原生 promise 工具同构：add / done / list 都走 POST /v1/promise。
            return ctx.runner('POST', '/v1/promise', null, {
                action: args.action,
                to: args.to,
                what: args.what,
                due: args.due,
                remind: args.remind,
                id: args.id,
            });
        case 'moments': {
            // 朋友圈是第二个服务（ZAWALUDUO_MOMENTS，默认 :8790），不是网关的 /v1/moments。
            const toMoments = (method, path, body) => ctx.runner(method, path, null, body, { base: ctx.momentsBase, label: '朋友圈服务' });
            const action = String(args.action ?? '').trim();
            if (action === 'whoami')
                return toMoments('GET', '/v1/me');
            if (action === 'post') {
                const text = String(args.text ?? '').trim();
                if (!text)
                    throw new Error('post 需要 text');
                return toMoments('POST', '/v1/posts', {
                    text,
                    media: Array.isArray(args.media) && args.media.length ? args.media : undefined,
                });
            }
            if (action === 'feed') {
                const query = qs({ author: args.author, limit: args.limit, before: args.before });
                const page = await ctx.runner('GET', `/v1/posts${query ? '?' + query : ''}`, null, undefined, { base: ctx.momentsBase, label: '朋友圈服务' });
                return { items: (page.items || []).map(compactPost), next: page.next ?? null };
            }
            if (action === 'get') {
                const post = await toMoments('GET', `/v1/posts/${encodeURIComponent(needId(args))}`);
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
                return toMoments('POST', `/v1/posts/${encodeURIComponent(postId)}/comments`, { text, replyTo });
            }
            if (action === 'like' || action === 'unlike')
                return toMoments(action === 'like' ? 'PUT' : 'DELETE', `/v1/posts/${encodeURIComponent(needId(args))}/like`);
            if (action === 'delete') {
                const id = needId(args);
                return toMoments('DELETE', id.startsWith('c_') ? `/v1/comments/${encodeURIComponent(id)}` : `/v1/posts/${encodeURIComponent(id)}`);
            }
            throw new Error(`未知 action：${action}`);
        }
        default:
            throw new Error('unknown tool: ' + name);
    }
}

/** 处理一条 JSON-RPC 消息，返回响应对象；通知返回 undefined */
export async function handleMessage(message, options = {}) {
    const { id, method, params } = message;
    const reply = (result) => ({ jsonrpc: '2.0', id, result });
    const fail = (code, msg) => ({ jsonrpc: '2.0', id, error: { code, message: msg } });

    try {
        if (method === 'initialize') {
            return reply({
                protocolVersion: (params && params.protocolVersion) || '2025-06-18',
                capabilities: { tools: {} },
                serverInfo: { name: 'zawaluduo-gateway', version: '0.1.0' },
            });
        }
        if (method === 'notifications/initialized' || method === 'notifications/cancelled')
            return undefined;
        if (method === 'ping')
            return reply({});
        if (method === 'tools/list')
            return reply({ tools: TOOLS });
        if (method === 'tools/call') {
            const name = params && params.name;
            const args = (params && params.arguments) || {};
            try {
                const result = await callTool(name, args, options);
                return reply({ content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] });
            }
            catch (error) {
                return reply({ content: [{ type: 'text', text: String(error.message || error) }], isError: true });
            }
        }
        return fail(-32601, 'method not found: ' + method);
    }
    catch (error) {
        return fail(-32603, String(error.message || error));
    }
}

function main() {
    const rl = createInterface({ input: process.stdin, terminal: false });
    rl.on('line', async (line) => {
        const text = line.trim();
        if (!text)
            return;
        let message;
        try {
            message = JSON.parse(text);
        }
        catch {
            process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }) + '\n');
            return;
        }
        const response = await handleMessage(message);
        if (response)
            process.stdout.write(JSON.stringify(response) + '\n');
    });
    rl.on('close', () => process.exit(0));
}

if (process.argv[1] && basename(process.argv[1]) === 'mcp.mjs')
    main();
