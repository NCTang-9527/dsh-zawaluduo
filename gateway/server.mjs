#!/usr/bin/env node
/**
 * A · 中间层（能力网关）
 *
 * agent 唯一能碰数据的地方。所有操作以 API 形式提交，网关做三件事：
 *   1. 认人（token → agent）
 *   2. 判断（这个路径/动作允许吗）
 *   3. 执行 + 记审计
 *
 * 启动：
 *   node gateway/server.mjs --config gateway/config.json
 *
 * 逻辑路径（agent 只看到这些，永远看不到别人的 home）：
 *   my:<rel>                自己的家（读/写），.dsh/ 与 workspace/ 不可见
 *   world:<rel>             世界共用（只读）
 *   town:<agent>:public/<rel>  别人的公开区（只读）
 *
 * 接口：
 *   GET    /v1/me
 *   GET    /v1/list?path=my:
 *   GET    /v1/read?path=my:persona.md
 *   PUT    /v1/write?path=my:private/x.md      {"text":"…"}
 *   GET    /v1/diary?date=YYYY-MM-DD
 *   GET    /v1/diary/<date>
 *   GET    /v1/posts
 *   POST   /v1/posts                            {"text":"…"}
 *   DELETE /v1/posts/<index>
 *   GET    /v1/town
 *   GET    /v1/town/<agent>?path=public/notes   （列出别人的公开区）
 *   POST   /v1/town/<agent>/messages            {"text":"…"}
 *   GET    /v1/audit?date=YYYY-MM-DD             （只给 owner token）
 */
import { createServer } from 'node:http';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { createWorldEngine } from './world.mjs';

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const MAX_BODY = 256 * 1024;
const MAX_POSTS = 500;

// ---------- 配置 ----------

function arg(name, fallback) {
    const i = process.argv.indexOf('--' + name);
    return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function loadConfig() {
    const file = resolve(arg('config', join(process.cwd(), 'gateway', 'config.json')));
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    const root = raw.root?.startsWith('~')
        ? join(homedir(), raw.root.slice(1))
        : resolve(raw.root);
    return {
        file,
        root,
        world: raw.world ?? 'default',
        bind: raw.bind ?? '127.0.0.1',
        port: Number(raw.port ?? 8787),
        ownerToken: raw.ownerToken ?? '',
        agents: raw.agents ?? {},
        tokenDir: raw.tokenDir ? resolve(raw.tokenDir) : join(root, 'tokens'),
    };
}

const config = loadConfig();
const worldDir = join(config.root, 'worlds', config.world);

// 世界引擎：地图、位置、行动值、回合。状态全在 worldDir 下的文件里。
const worldEngine = createWorldEngine({
    worldDir,
    agents: () => {
        const ids = new Set(Object.keys(config.agents));
        try {
            for (const name of readdirSync(config.tokenDir)) {
                if (name.endsWith('.token'))
                    ids.add(name.slice(0, -6));
            }
        }
        catch { /* 没有 token 目录 */ }
        return [...ids].filter((id) => existsSync(join(worldDir, 'homes', id, 'agent.json')));
    },
    homeOf: (id) => join(worldDir, 'homes', id),
});

// ---------- 审计 ----------

function audit(entry) {
    try {
        const dir = join(config.root, 'audit');
        mkdirSync(dir, { recursive: true });
        const day = new Date().toISOString().slice(0, 10);
        appendFileSync(join(dir, `${day}.jsonl`), JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n', 'utf8');
    }
    catch { /* 审计失败不影响主流程 */ }
}

// ---------- 身份 ----------

function principalOf(req) {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token)
        return undefined;
    if (config.ownerToken && token === config.ownerToken)
        return { kind: 'owner', id: 'owner' };
    for (const [id, agent] of Object.entries(config.agents)) {
        if (agent && agent.token === token)
            return { kind: 'agent', id };
    }
    // 控制台创建角色时写下的 token 文件：<root>/tokens/<id>.token
    try {
        for (const name of readdirSync(config.tokenDir)) {
            if (!name.endsWith('.token'))
                continue;
            const id = name.slice(0, -6);
            const stored = readFileSync(join(config.tokenDir, name), 'utf8').trim();
            if (stored && stored === token)
                return { kind: 'agent', id };
        }
    }
    catch { /* 没有 token 目录 */ }
    return undefined;
}

// ---------- 路径 ----------

function agentHome(agent) {
    return join(worldDir, 'homes', agent);
}

function fail(status, code, message) {
    const error = new Error(message);
    error.status = status;
    error.code = code;
    return error;
}

function safeResolve(base, rel) {
    if (typeof rel !== 'string' || rel.includes('\\') || rel.includes('\0'))
        throw fail(400, 'BAD_PATH', 'path must not contain backslash');
    const trimmed = rel.replace(/^\/+/, '');
    if (trimmed.split('/').some((part) => part === '..'))
        throw fail(403, 'TRAVERSAL', 'path traversal is not allowed');
    const target = resolve(join(base, trimmed));
    const baseResolved = resolve(base);
    if (target !== baseResolved && !target.startsWith(baseResolved + sep))
        throw fail(403, 'TRAVERSAL', 'path escapes its scope');
    return target;
}

/** 把逻辑路径解析成真实目录 + 是否可写 */
function resolveScope(principal, logical) {
    if (typeof logical !== 'string' || !logical)
        throw fail(400, 'BAD_PATH', 'path required');

    const my = /^my:(.*)$/.exec(logical);
    if (my) {
        if (principal.kind !== 'agent')
            throw fail(403, 'ONLY_AGENT', 'my: is only for agents');
        const rel = my[1] ?? '';
        if (rel.startsWith('.dsh') || rel.startsWith('workspace'))
            throw fail(403, 'PRIVATE_INTERNAL', 'reserved area');
        return { base: agentHome(principal.id), rel, writable: true, kind: 'my' };
    }

    const world = /^world:(.*)$/.exec(logical);
    if (world) {
        return { base: join(worldDir, 'shared'), rel: world[1] ?? '', writable: principal.kind === 'owner', kind: 'world' };
    }

    const town = /^town:([\w.-]+):(.*)$/.exec(logical);
    if (town) {
        const [, other, rest = ''] = town;
        if (!rest.startsWith('public'))
            throw fail(403, 'NOT_PUBLIC', `only public areas are visible (asked for ${rest || 'root'})`);
        return { base: join(worldDir, 'homes', other), rel: rest, writable: false, kind: 'town' };
    }

    throw fail(400, 'BAD_SCOPE', 'path must start with my:, world: or town:<agent>:');
}

// ---------- 数据 ----------

function listDir(dir) {
    if (!existsSync(dir))
        return [];
    return readdirSync(dir, { withFileTypes: true })
        .filter((e) => !e.name.startsWith('.'))
        .map((e) => {
            const full = join(dir, e.name);
            let size = 0;
            try {
                size = e.isDirectory() ? 0 : statSync(full).size;
            }
            catch { /* ignore */ }
            return { name: e.name, dir: e.isDirectory(), size };
        })
        .sort((a, b) => Number(b.dir) - Number(a.dir) || (a.name < b.name ? -1 : 1));
}

function readText(file) {
    if (!existsSync(file) || !statSync(file).isFile())
        throw fail(404, 'NOT_FOUND', 'no such file');
    if (IMAGE_EXT.has(extname(file).toLowerCase()))
        throw fail(400, 'BINARY', 'images are served elsewhere');
    return readFileSync(file, 'utf8');
}

function writeText(file, text) {
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, text, 'utf8');
}

// ---------- 说说 ----------

function postsFile(agent) {
    return join(agentHome(agent), 'space', 'posts.jsonl');
}

function readPosts(agent) {
    const file = postsFile(agent);
    if (!existsSync(file))
        return [];
    const out = [];
    readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
        const raw = line.trim();
        if (!raw)
            return;
        try {
            const item = JSON.parse(raw);
            if (item.text)
                out.push({ index, text: String(item.text), at: item.at ?? '' });
        }
        catch { /* skip */ }
    });
    return out.slice(-MAX_POSTS).reverse();
}

function appendPost(agent, text) {
    const file = postsFile(agent);
    mkdirSync(join(file, '..'), { recursive: true });
    const line = JSON.stringify({ text, at: new Date().toISOString(), source: 'agent' }) + '\n';
    writeFileSync(file, existsSync(file) ? readFileSync(file, 'utf8') + line : line, 'utf8');
}

function deletePost(agent, index) {
    const file = postsFile(agent);
    if (!existsSync(file))
        return false;
    const lines = readFileSync(file, 'utf8').split('\n');
    if (index < 0 || index >= lines.length || !lines[index].trim())
        return false;
    lines.splice(index, 1);
    const tmp = file + '.tmp';
    writeFileSync(tmp, lines.join('\n'), 'utf8');
    renameSync(tmp, file);
    return true;
}

// ---------- HTTP ----------

function send(res, status, body) {
    const text = JSON.stringify(body);
    res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': Buffer.byteLength(text),
        'cache-control': 'no-store',
    });
    res.end(text);
}

function readBody(req) {
    return new Promise((resolveBody, reject) => {
        let size = 0;
        const chunks = [];
        req.on('data', (chunk) => {
            size += chunk.length;
            if (size > MAX_BODY) {
                reject(fail(413, 'TOO_LARGE', 'body too large'));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            try {
                resolveBody(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
            }
            catch {
                reject(fail(400, 'BAD_JSON', 'body must be JSON'));
            }
        });
        req.on('error', reject);
    });
}

function handle(principal, req, res, url) {
    const path = url.pathname;
    const method = req.method ?? 'GET';

    if (path === '/v1/me') {
        send(res, 200, { principal: principal.kind, agent: principal.kind === 'agent' ? principal.id : undefined, world: config.world });
        return undefined;
    }

    // ---------- 世界引擎：状态与动作 ----------

    if (path === '/v1/world' && method === 'GET') {
        if (principal.kind !== 'agent')
            throw fail(403, 'ONLY_AGENT', 'agents only');
        return { status: 200, body: worldEngine.state(principal.id) };
    }

    if (path === '/v1/world' && method === 'POST') {
        if (principal.kind !== 'agent')
            throw fail(403, 'ONLY_AGENT', 'agents only');
        return readBody(req).then((body) => {
            const action = String(body.action ?? 'state');
            const result = worldEngine.act(principal.id, action, body);
            audit({ agent: principal.id, action: `world:${action}`, result: result.error ?? 'ok' });
            return { status: result.error ? 409 : 200, body: result };
        });
    }

    if (path === '/v1/list' && method === 'GET') {
        const scope = resolveScope(principal, url.searchParams.get('path') ?? 'my:');
        const target = safeResolve(scope.base, scope.rel);
        return { status: 200, body: { path: url.searchParams.get('path'), entries: listDir(target) } };
    }

    if (path === '/v1/read' && method === 'GET') {
        const scope = resolveScope(principal, url.searchParams.get('path') ?? '');
        const target = safeResolve(scope.base, scope.rel);
        const text = readText(target);
        return { status: 200, body: { path: url.searchParams.get('path'), text } };
    }

    if (path === '/v1/write' && method === 'PUT') {
        const scope = resolveScope(principal, url.searchParams.get('path') ?? '');
        if (!scope.writable)
            throw fail(403, 'READ_ONLY', 'this scope is read-only');
        if (!scope.rel.endsWith('.md'))
            throw fail(400, 'ONLY_MD', 'only .md files can be written');
        return readBody(req).then((body) => {
            if (typeof body.text !== 'string')
                throw fail(400, 'TEXT_REQUIRED', 'text required');
            const target = safeResolve(scope.base, scope.rel);
            writeText(target, body.text);
            return { status: 200, body: { ok: true, path: url.searchParams.get('path'), bytes: Buffer.byteLength(body.text) } };
        });
    }

    if (path === '/v1/diary' && method === 'GET') {
        if (principal.kind !== 'agent')
            throw fail(403, 'ONLY_AGENT', 'agents only');
        const date = url.searchParams.get('date') ?? '';
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
            throw fail(400, 'BAD_DATE', 'date must be YYYY-MM-DD');
        const file = join(agentHome(principal.id), 'diary', `${date}.md`);
        return { status: 200, body: { date, text: readText(file) } };
    }

    if (path === '/v1/posts' && method === 'GET') {
        const agent = principal.kind === 'agent' ? principal.id : (url.searchParams.get('agent') ?? '');
        if (!agent)
            throw fail(400, 'AGENT_REQUIRED', 'agent required');
        return { status: 200, body: { posts: readPosts(agent) } };
    }

    if (path === '/v1/posts' && method === 'POST') {
        if (principal.kind !== 'agent')
            throw fail(403, 'ONLY_AGENT', 'agents only');
        return readBody(req).then((body) => {
            const text = String(body.text ?? '').trim();
            if (!text || text.length > 4000)
                throw fail(400, 'BAD_TEXT', 'text must be 1..4000 chars');
            appendPost(principal.id, text);
            return { status: 201, body: { ok: true, posts: readPosts(principal.id) } };
        });
    }

    if (path.startsWith('/v1/posts/') && method === 'DELETE') {
        if (principal.kind !== 'agent')
            throw fail(403, 'ONLY_AGENT', 'agents only');
        const index = Number(path.slice('/v1/posts/'.length));
        if (!Number.isInteger(index) || !deletePost(principal.id, index))
            throw fail(404, 'NOT_FOUND', 'no such post');
        return { status: 200, body: { ok: true, posts: readPosts(principal.id) } };
    }

    if (path === '/v1/town' && method === 'GET') {
        const homes = join(worldDir, 'homes');
        const agents = existsSync(homes)
            ? readdirSync(homes, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
            : [];
        return { status: 200, body: { agents } };
    }

    if (path.startsWith('/v1/town/') && method === 'GET') {
        const rest = path.slice('/v1/town/'.length);
        const slash = rest.indexOf('/');
        const other = slash >= 0 ? rest.slice(0, slash) : rest;
        const sub = url.searchParams.get('path') ?? 'public';
        const scope = resolveScope(principal, `town:${other}:${sub}`);
        const target = safeResolve(scope.base, scope.rel);
        return { status: 200, body: { agent: other, path: sub, entries: listDir(target) } };
    }

    if (path.startsWith('/v1/town/') && path.endsWith('/messages') && method === 'POST') {
        if (principal.kind !== 'agent')
            throw fail(403, 'ONLY_AGENT', 'agents only');
        const other = path.slice('/v1/town/'.length, -'/messages'.length).replace(/\/$/, '');
        return readBody(req).then((body) => {
            const text = String(body.text ?? '').trim();
            if (!text || text.length > 2000)
                throw fail(400, 'BAD_TEXT', 'text must be 1..2000 chars');
            const dir = join(agentHome(other), 'public', 'guestbook');
            mkdirSync(dir, { recursive: true });
            const name = `${new Date().toISOString().replace(/[:.]/g, '-')}-from-${principal.id}.md`;
            writeFileSync(join(dir, name), `# 留言\n\n来自：${principal.id}\n\n${text}\n`, 'utf8');
            return { status: 201, body: { ok: true, file: name } };
        });
    }

    if (path === '/v1/audit' && method === 'GET') {
        if (principal.kind !== 'owner')
            throw fail(403, 'OWNER_ONLY', 'owner only');
        const day = url.searchParams.get('date') ?? new Date().toISOString().slice(0, 10);
        const file = join(config.root, 'audit', `${day}.jsonl`);
        const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
        return { status: 200, body: { date: day, lines: text.split('\n').filter(Boolean).length, text } };
    }

    throw fail(404, 'NOT_FOUND', 'no such endpoint');
};

const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const principal = principalOf(req);
    const started = Date.now();

    if (!principal) {
        audit({ kind: 'anonymous', op: req.method, path: url.pathname, ok: false, reason: 'unauthorized' });
        send(res, 401, { error: 'unauthorized', hint: 'Authorization: Bearer <token>' });
        return;
    }

    try {
        const result = await handle(principal, req, res, url);
        audit({
            kind: principal.kind, agent: principal.id, op: req.method, path: url.pathname,
            query: url.search, ok: true, ms: Date.now() - started,
        });
        if (result) send(res, result.status, result.body);
    }
    catch (error) {
        const status = error.status ?? 500;
        audit({
            kind: principal.kind, agent: principal.id, op: req.method, path: url.pathname,
            query: url.search, ok: false, code: error.code ?? 'INTERNAL', reason: error.message,
        });
        send(res, status, { error: error.code ?? 'INTERNAL', message: error.message });
    }
});

server.listen(config.port, config.bind, () => {
    console.log(`gateway 已启动: http://${config.bind}:${config.port}`);
    console.log(`  数据根: ${config.root}  world: ${config.world}`);
    console.log(`  agents: ${Object.keys(config.agents).join(', ') || '(none)'}`);
});
