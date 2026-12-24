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
import { extname, dirname, join, resolve } from 'node:path';
import { createWorldEngine } from './world.mjs';
import { createLimiter } from './limits.mjs';
import { readTokenStore, sameToken, sweepExpiredTokens, tightenPermissions } from './tokens.mjs';
import { readAuditPage, sweepAudit } from './audit-store.mjs';
import { appendLine, stripBom } from './io.mjs';
import { fail, safeResolve, resolveScope as resolveScopeIn, makePrincipal, assertRealPath } from './paths.mjs';
// T11.5：世界/家/审计的路径形状归 layout 管（网关与插件用同一份）
import {
    auditDir as layoutAuditDir, auditFile as layoutAuditFile, diaryFile as layoutDiaryFile, homeDir as layoutHomeDir,
    homeFile as layoutHomeFile, homesDirOf as layoutHomesDir, postsFile as layoutPostsFile,
    outboxFile as layoutOutboxFile, worldDir as layoutWorldDir,
} from '../plugin/lib/layout.mjs';
import {
    OWNER_MESSAGE_KIND, OWNER_MESSAGE_MAX_CHARS, checkProactive, localDayOf, newOwnerMessageId, normalizeProactive, readOwnerMessages,
} from '../plugin/lib/proactive.mjs';
// T30：记忆检索的纯逻辑（ref 编解码 + 回读校验）在插件侧，网关只做鉴权与审计。
import { normalizeRange, readByRef, search as memorySearch } from '../plugin/lib/memory-search.mjs';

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
    // 先 stripBom 再 parse：Windows 的 PowerShell 5.1 用 `Set-Content -Encoding UTF8`
    // 写出来的配置带 `EF BB BF`，Node 的 readFileSync 不会替你去掉，JSON.parse 直接抛
    // `Unexpected token ''`——一份人眼正常的配置就能把网关拉不起来。
    const raw = JSON.parse(stripBom(readFileSync(file, 'utf8')));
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
        // T02b：限流。默认值来自 audit-stats 的实测分布（探针峰值 80/分），
        // 取 300 留足余量；单路由再收紧。关掉写 "limits": { "enabled": false }。
        limits: {
            enabled: raw.limits?.enabled !== false,
            windowMs: 60_000,
            perMinute: positiveNumber(raw.limits?.perMinute) ?? 300,
            // 没带 token 的请求按 IP 单独限：挡的是「刷审计日志」，不是「猜 token」
            anonymousPerMinute: positiveNumber(raw.limits?.anonymousPerMinute) ?? 20,
            routes: sanitizeRoutes(raw.limits?.routes),
        },
    };
}

function positiveNumber(value) {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

/** 单路由上限：只认正整数，形状不对就当没配（宁可不限，也不要 NaN 把所有人拒掉）。 */
function sanitizeRoutes(raw) {
    if (!raw || typeof raw !== 'object')
        return {};
    const out = {};
    for (const [path, value] of Object.entries(raw)) {
        if (typeof path === 'string' && path.startsWith('/') && positiveNumber(value))
            out[path] = value;
    }
    return out;
}

const config = loadConfig();
const worldDir = layoutWorldDir(config.root, config.world);
// T02b：限流器是进程内的（重启清零），键由下面的 principal 决定
const limiter = createLimiter({
    windowMs: config.limits.windowMs,
    perMinute: config.limits.perMinute,
    routes: config.limits.routes,
});
/** 未认证请求单独一个桶：按 IP 记，上限更紧。 */
const anonymousLimiter = createLimiter({
    windowMs: config.limits.windowMs,
    perMinute: config.limits.anonymousPerMinute,
});

// T02c：启动时清掉过期宽限的 `.prev`，并把 token 目录权限收紧一次。
// 运行中不认过期的 prev（readTokenStore 按 graceUntil 判），所以这里只是收尾。
try {
    sweepAudit({ auditDir: layoutAuditDir(config.root), keepDays: Number(process.env.DSH_ZAWALUDUO_AUDIT_KEEP_DAYS ?? 90) }).catch(() => {});
    const removed = sweepExpiredTokens({ tokenDir: config.tokenDir });
    tightenPermissions(config.tokenDir);
    if (removed)
        console.log(`  轮换清理: ${removed} 个过期 .token.prev`);
}
catch { /* 目录还没建（第一次启动） */ }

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
        return [...ids].filter((id) => existsSync(layoutHomeFile(config.root, config.world, id, 'agent.json')));
    },
    homeOf: (id) => layoutHomeDir(config.root, config.world, id),
});

// ---------- 审计 ----------

function audit(entry) {
    try {
        const day = new Date().toISOString().slice(0, 10);
        const file = layoutAuditFile(config.root, day);
        mkdirSync(dirname(file), { recursive: true });
        appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n', 'utf8');
    }
    catch { /* 审计失败不影响主流程 */ }
}

/**
 * 限流拒绝的审计防放大（T02b）：同一键同一窗口只记第一条，
 * 窗口翻篇时补一条汇总——否则被刷的时候，审计日志本身就成了攻击面。
 */
const denialLog = new Map();
function noteDenial(key) {
    const windowIndex = Math.floor(Date.now() / config.limits.windowMs);
    const anonymous = key.startsWith('anonymous:');
    let record = denialLog.get(key);
    if (!record || record.window !== windowIndex) {
        if (record && record.count > 0) {
            audit({
                kind: anonymous ? 'anonymous' : 'agent', agent: anonymous ? undefined : key,
                op: '*', path: '*', ok: false, code: 'RATE_LIMITED',
                summary: true, denied: record.count, window: record.window,
            });
        }
        record = { window: windowIndex, logged: false, count: 0 };
        denialLog.set(key, record);
    }
    record.count += 1;
    if (record.logged)
        return false;
    record.logged = true;
    return true;
}

// ---------- 身份 ----------

function principalOf(req) {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token)
        return undefined;
    // T02c：常量时间比较，别让「逐字符比较」从响应时间里漏出前缀
    if (config.ownerToken && sameToken(token, config.ownerToken))
        return { kind: 'owner', id: 'owner' };
    for (const [id, agent] of Object.entries(config.agents)) {
        if (agent && sameToken(token, agent.token))
            return { kind: 'agent', id };
    }
    // 控制台创建角色时写下的 token：<root>/tokens/<id>.token；
    // 轮换宽限期内 `<id>.token.prev` 也认（T02c）。每次请求重读，轮换即时生效。
    const store = readTokenStore({ tokenDir: config.tokenDir });
    const id = store.get(token);
    return id ? { kind: 'agent', id } : undefined;
}

// ---------- 路径 ----------

function agentHome(agent) {
    return layoutHomeDir(config.root, config.world, agent);
}

/**
 * 路径策略本体在 `paths.mjs`（为了能单测）；这里只把「世界目录长什么样」注入进去。
 * 以前这份逻辑和 `paths.mjs` 各有一份，改一处忘一处就会漂移。
 */
function resolveScope(principal, logical) {
    return resolveScopeIn(principal, logical, { worldDir, agentHome });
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
    return layoutPostsFile(config.root, config.world, agent);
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

function send(res, status, body, headers) {
    const text = JSON.stringify(body);
    res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': Buffer.byteLength(text),
        'cache-control': 'no-store',
        ...(headers ?? {}),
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
        // 纯读：不建回合、不结算、不落盘。控制台/冒烟反复刷新不会改世界。
        return { status: 200, body: worldEngine.state(principal.id) };
    }

    if (path === '/v1/world' && method === 'POST') {
        if (principal.kind !== 'agent')
            throw fail(403, 'ONLY_AGENT', 'agents only');
        return readBody(req).then((body) => {
            const action = String(body.action ?? 'state');
            // action_id 是幂等键：同 id 重放返回第一次的结果，不会改世界第二次。
            // 也可以放请求头，方便客户端统一处理（下面 `X-Action-Id` 优先）。
            const actionId = String(req.headers['x-action-id'] ?? body.action_id ?? body.actionId ?? '').trim() || undefined;
            const result = worldEngine.act(principal.id, action, body, { actionId });
            audit({ agent: principal.id, action: `world:${action}`, actionId, result: result.error ?? 'ok' });
            return { status: result.error ? 409 : 200, body: result };
        });
    }

    // ---------- 主 agent 主动消息（C 系列） ----------
    // 「给主人发消息」不是回合：不 openTurn、不扣 AP、不写 turn 事件。
    // 只给该世界的 primaryAgent；限频/静默读根 settings.json 的 proactive 段。
    if (path === '/v1/owner-message' && method === 'POST') {
        if (principal.kind !== 'agent')
            throw fail(403, 'ONLY_AGENT', 'agents only');
        return readBody(req).then((body) => {
            const text = String(body.text ?? '').trim();
            if (!text)
                throw fail(400, 'BAD_TEXT', 'text must not be empty');
            if (text.length > OWNER_MESSAGE_MAX_CHARS)
                throw fail(400, 'BAD_TEXT', `text must be at most ${OWNER_MESSAGE_MAX_CHARS} chars`);
            let worldSettings = {};
            try {
                worldSettings = JSON.parse(stripBom(readFileSync(join(layoutWorldDir(config.root, config.world), 'settings.json'), 'utf8')));
            }
            catch { /* 没配置过就是没有主 agent */ }
            if (worldSettings?.primaryAgent !== principal.id)
                throw fail(403, 'NO_EXTERNAL_CHANNEL', '只有这个世界的 primaryAgent（主 agent）能给主人发消息');
            let rootSettings = {};
            try {
                rootSettings = JSON.parse(stripBom(readFileSync(join(config.root, 'settings.json'), 'utf8')));
            }
            catch { /* 没设置就用默认 */ }
            const proactive = normalizeProactive(rootSettings?.proactive);
            const now = new Date();
            const messages = readOwnerMessages(config.root, config.world, principal.id, now);
            const verdict = checkProactive({ settings: proactive, messages, now });
            if (!verdict.ok)
                throw fail(verdict.status, verdict.code, verdict.message);
            const day = localDayOf(now);
            const id = newOwnerMessageId(now);
            const at = now.toISOString();
            appendLine(layoutOutboxFile(config.root, config.world, principal.id, day), {
                kind: OWNER_MESSAGE_KIND, id, at, text, read: false,
            });
            audit({ agent: principal.id, action: 'owner:message', id });
            return {
                status: 201,
                body: {
                    ok: true, id, at, remainingToday: Math.max(0, verdict.remaining - 1),
                    note: '消息已交给中转桥：会发到主人绑定的 QQ/飞书，控制台「主人信箱」也能看到。',
                },
            };
        });
    }

    // ---------- 记忆检索（T30 / D-60）：只搜自己的，绝不返回改过的正文 ----------

    if (path === '/v1/memory/find' && method === 'GET') {
        if (principal.kind !== 'agent')
            throw fail(403, 'ONLY_AGENT', 'agents only');
        const kind = url.searchParams.get('kind') ?? 'chat';
        const query = url.searchParams.get('query') ?? '';
        const limitRaw = Number(url.searchParams.get('limit') ?? 10);
        const limit = Math.max(1, Math.min(50, Number.isFinite(limitRaw) ? limitRaw : 10));
        const range = normalizeRange({
            from: url.searchParams.get('from') ?? undefined,
            to: url.searchParams.get('to') ?? undefined,
            today: new Date().toISOString().slice(0, 10),
        });
        if (!range.ok)
            throw fail(400, range.error, 'from / to 不合法（YYYY-MM-DD，且 from ≤ to）');
        const items = memorySearch({
            kind,
            root: config.root,
            world: config.world,
            agent: principal.id,
            from: range.from,
            to: range.to,
            query,
            limit,
        });
        audit({ agent: principal.id, action: 'memory:find', result: `${items.length} 条` });
        // `next` 是游标：绑定最后一条的时间，翻页期间有新写入就作废（T30 口径）。
        return {
            status: 200,
            body: {
                ok: true,
                kind,
                from: range.from,
                to: range.to,
                items,
                next: items.length >= limit ? (items[items.length - 1]?.at ?? null) : null,
            },
        };
    }

    if (path === '/v1/memory/read' && method === 'GET') {
        if (principal.kind !== 'agent')
            throw fail(403, 'ONLY_AGENT', 'agents only');
        const ref = url.searchParams.get('ref') ?? '';
        const result = readByRef({ root: config.root, world: config.world, agent: principal.id, ref });
        audit({ agent: principal.id, action: 'memory:read', result: result.ok ? 'ok' : result.error });
        if (!result.ok) {
            // `sourceChanged` 用 409 而不是 200：它不是「读到了」，是「读到的不再可信」。
            throw fail(result.error === 'BAD_REF' ? 400 : 409, result.error, result.error === 'sourceChanged'
                ? '这条内容后来被改过，不能当成当时的原话'
                : '找不到这条内容');
        }
        return { status: 200, body: result };
    }

    // ---------- 承诺（T4.4）：她答应的、她做完的 ----------

    if (path === '/v1/promise' && method === 'POST') {        if (principal.kind !== 'agent')
            throw fail(403, 'ONLY_AGENT', 'agents only');
        return readBody(req).then((body) => {
            const result = worldEngine.promise(principal.id, body);
            audit({ agent: principal.id, action: `promise:${String((body && body.action) || 'list')}`, result: result.error ?? 'ok' });
            return { status: result.error ? 409 : 200, body: result };
        });
    }

    if (path === '/v1/list' && method === 'GET') {
        const scope = resolveScope(principal, url.searchParams.get('path') ?? 'my:');
        // T02a：先做字符串判定（挡住 .. / 反斜杠），再解开软链接确认没跑出去
        const target = assertRealPath(scope.base, safeResolve(scope.base, scope.rel));
        return { status: 200, body: { path: url.searchParams.get('path'), entries: listDir(target) } };
    }

    if (path === '/v1/read' && method === 'GET') {
        const scope = resolveScope(principal, url.searchParams.get('path') ?? '');
        const target = assertRealPath(scope.base, safeResolve(scope.base, scope.rel));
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
            // 目标可能还不存在：assertRealPath 会退到最近存在的祖先，新建文件也挡得住
            const target = assertRealPath(scope.base, safeResolve(scope.base, scope.rel));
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
        const file = layoutDiaryFile(config.root, config.world, principal.id, date);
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
        const homes = layoutHomesDir(config.root, config.world);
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
        const target = assertRealPath(scope.base, safeResolve(scope.base, scope.rel));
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
            const dir = layoutHomeFile(config.root, config.world, other, 'public/guestbook');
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
        // T05：分页读，别再把整天文件一次塞进内存。
        // 保留旧的 `text` 字段（只含本页），控制台和 mcp 不用改。
        const page = readAuditPage({
            auditDir: layoutAuditDir(config.root),
            day,
            offset: Number(url.searchParams.get('offset') ?? 0),
            limit: Number(url.searchParams.get('limit') ?? 200),
        });
        return { status: 200, body: { date: day, ...page, text: page.lines.join('\n') } };
    }

    throw fail(404, 'NOT_FOUND', 'no such endpoint');
};

const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const principal = principalOf(req);
    const started = Date.now();

    // T02b：先限流，再认人。未认证的请求也要限——否则刷 401 就能把审计日志写爆。
    if (config.limits.enabled && url.pathname !== '/v1/me') {
        const key = principal
            ? (principal.kind === 'agent' ? `agent:${principal.id}` : principal.kind)
            : `anonymous:${req.socket.remoteAddress ?? 'unknown'}`;
        const verdict = principal
            ? limiter.check(key, url.pathname)
            : anonymousLimiter.check(key, '/anonymous');
        if (!verdict.ok) {
            if (noteDenial(key)) {
                audit({
                    kind: principal?.kind ?? 'anonymous', agent: principal?.id,
                    op: req.method, path: url.pathname, ok: false,
                    code: 'RATE_LIMITED', scope: verdict.scope, limit: verdict.limit,
                });
            }
            send(res, 429, {
                error: 'RATE_LIMITED',
                message: `${verdict.scope === 'route' ? '这个接口' : '整体'}请求太快，${verdict.retryAfter} 秒后再试`,
                retryAfter: verdict.retryAfter,
            }, { 'retry-after': String(verdict.retryAfter) });
            return;
        }
    }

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
    // 崩溃恢复：上次进程退出时还挂着 started 的动作，现在标成 indeterminate。
    // 只在启动时做——运行中有一条 started 是正常的（正有一个动作在跑）。
    try {
        const recovered = worldEngine.recover();
        if (recovered.recovered)
            console.log(`  崩溃恢复: ${recovered.recovered} 个未完成的动作标成 indeterminate`);
        worldEngine.compactLogs({ force: true });
    }
    catch (error) {
        console.log(`  启动自检失败（不影响服务）: ${String(error && error.message || error)}`);
    }
});
