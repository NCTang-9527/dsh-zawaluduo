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
 *         ZAWALUDUO_TOKEN: !!js process.env.ZAWALUDUO_TOKEN
 *
 * 工具全部转发给网关；本进程不做任何策略判断，策略只在网关里。
 */
import { createInterface } from 'node:readline';
import { basename } from 'node:path';

const BASE = process.env.ZAWALUDUO_GATEWAY?.trim() || 'http://127.0.0.1:8787';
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
];

function qs(params) {
    return Object.entries(params)
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
        .join('&');
}

async function call(method, path, params, body) {
    const query = params ? qs(params) : '';
    const url = `${BASE}${path}${query ? '?' + query : ''}`;
    const res = await fetch(url, {
        method,
        headers: {
            authorization: `Bearer ${TOKEN}`,
            accept: 'application/json',
            ...(body ? { 'content-type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json;
    try {
        json = JSON.parse(text);
    }
    catch {
        json = { raw: text };
    }
    if (!res.ok) {
        const error = new Error(`${json.error ?? 'HTTP ' + res.status}: ${json.message ?? text.slice(0, 200)}`);
        error.status = res.status;
        throw error;
    }
    return json;
}

export async function callTool(name, args, options = {}) {
    const base = options.base ?? BASE;
    const token = options.token ?? TOKEN;
    const runner = options.runner ?? call;
    const ctx = { base, token, runner };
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
        default:
            throw new Error('unknown tool: ' + name);
    }
}

/** 处理一条 JSON-RPC 消息，返回响应对象；通知返回 undefined */
export async function handleMessage(message) {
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
                const result = await callTool(name, args);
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
