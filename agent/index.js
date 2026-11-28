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
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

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

function textResult(text) {
    return { schema: { type: 'string' }, render: () => [{ type: 'text', text }] };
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

function tool(name, description, parameters, run) {
    return defineTool({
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

export function apply(ctx) {
    ctx.inject(['tools', 'workingDirectory'], (scoped) => {
        // 工具执行时要用这个 scoped 上下文取工作目录，外层 ctx 上没有注入的服务
        ctxRef = scoped;
        const tools = scoped.tools;

        tools.register(tool('whoami', '我是谁（角色 id 与世界）', {}, async (b) => callGateway(b, 'GET', '/v1/me')));

        tools.register(tool('list_files', '列出我自己的家或世界目录', {
            path: { type: 'string', required: true, description: 'my: 或 world:' },
        }, async (b, args) => callGateway(b, 'GET', '/v1/list', { path: args.path })));

        tools.register(tool('read_file', '读文件', {
            path: { type: 'string', required: true, description: 'my:persona.md / world:lore/x.md / town:xiaoman:public/notes' },
        }, async (b, args) => callGateway(b, 'GET', '/v1/read', { path: args.path })));

        tools.register(tool('write_file', '写自己的 .md 文件。path 必须以 my: 开头，例如 my:private/想法.md、my:public/notes/x.md', {
            path: { type: 'string', required: true, description: 'my:private/… 或 my:public/… 或 my:outbox/…' },
            text: { type: 'string', required: true },
        }, async (b, args) => callGateway(b, 'PUT', '/v1/write', { path: args.path }, { text: args.text })));

        tools.register(tool('read_diary', '读自己某天的日记', {
            date: { type: 'string', required: true, description: 'YYYY-MM-DD' },
        }, async (b, args) => callGateway(b, 'GET', '/v1/diary', { date: args.date })));

        tools.register(tool('list_posts', '看自己的说说', {}, async (b) => callGateway(b, 'GET', '/v1/posts')));

        tools.register(tool('post', '发一条说说', {
            text: { type: 'string', required: true, description: '1–4000 字' },
        }, async (b, args) => callGateway(b, 'POST', '/v1/posts', null, { text: args.text })));

        tools.register(tool('delete_post', '删自己的一条说说', {
            index: { type: 'number', required: true },
        }, async (b, args) => callGateway(b, 'DELETE', `/v1/posts/${Number(args.index)}`)));

        tools.register(tool('town_list', '看看镇上都有谁', {}, async (b) => callGateway(b, 'GET', '/v1/town')));

        tools.register(tool('town_read', '看别人的公开区（只能 public）', {
            agent: { type: 'string', required: true },
            path: { type: 'string', description: 'public 或 public/notes' },
        }, async (b, args) => callGateway(b, 'GET', `/v1/town/${encodeURIComponent(args.agent)}`, { path: args.path ?? 'public' })));

        tools.register(tool('town_message', '给别人的留言板写一句话', {
            agent: { type: 'string', required: true },
            text: { type: 'string', required: true },
        }, async (b, args) => callGateway(b, 'POST', `/v1/town/${encodeURIComponent(args.agent)}/messages`, null, { text: args.text })));

        // 只留这一组工具：把继承来的全局工具（shell、文件、工作目录……）挡掉。
        // 不限制的话，预设里的 agent 仍然能用宿主的内置工具，网关就形同虚设。
        try {
            const own = new Set(['whoami', 'list_files', 'read_file', 'write_file', 'read_diary', 'list_posts', 'post', 'delete_post', 'town_list', 'town_read', 'town_message']);
            const defs = typeof tools.definitions === 'function' ? tools.definitions(ctx) : [];
            const deny = (Array.isArray(defs) ? defs : []).map((d) => d.name).filter((n) => n && !own.has(n));
            if (deny.length && typeof tools.restrict === 'function') {
                tools.restrict({ deny });
                ctx.logger?.info?.(`dsh-zawaluduo-agent: restricted ${deny.length} inherited tools`);
            }
        }
        catch (error) {
            ctx.logger?.warn?.(`dsh-zawaluduo-agent: restrict failed: ${String(error && error.message || error)}`);
        }
    });
}
