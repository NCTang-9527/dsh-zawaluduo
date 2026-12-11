#!/usr/bin/env node
/**
 * 世界宿主 · 窗户（独立服务器版）
 *
 * 一个零依赖的 Node 服务：把她世界里的说说、日记、相册做成网页。
 *
 * 用法：
 *   node server.mjs --root /srv/world                       # 只绑回环，不用认证
 *   node server.mjs --root /srv/world --host 0.0.0.0 --auth owner:密码
 *   node server.mjs --root /srv/world --auth-file auth.json # scrypt 记录，见 scripts/hash-password.mjs
 *
 * 路由：
 *   /                时间线（说说 + 最近日记）   ?agent=&limit=&before=
 *   /diary           日记列表                    ?agent=&limit=&before=
 *   /diary/<date>    某天日记
 *   /album           相册                        ?limit=&before=
 *   /photo/<path>    图片
 *   /about           房间文档
 *   /room/<name>     单个文档
 *   /api/overview    数据
 *   /health          健康检查（唯一不需要认证）
 *
 * T04（D-42）：默认绑回环；非回环必须配认证，否则拒绝启动；支持按居民筛选与游标分页。
 */
import { createServer } from 'node:http';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';

import { checkBindPolicy, isLoopbackHost, makeUserRecord, verifyBasic } from './lib/auth.mjs';
import { isInside, realPathOf } from '../plugin/lib/safepath.mjs';

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const MAX_PHOTOS = 300;
const MAX_POSTS = 200;
const DEFAULT_PAGE = 20;

function parseArgs(argv) {
    const out = {
        root: process.env.WORLDHOST_ROOT || '',
        port: Number(process.env.WORLDHOST_PORT || 8080),
        // T04：默认回环。以前默认 0.0.0.0，等于「一跑就上局域网」。
        host: process.env.WORLDHOST_HOST || '127.0.0.1',
        title: process.env.WORLDHOST_TITLE || '她的空间',
        auth: process.env.WORLDHOST_AUTH || '',
        authFile: process.env.WORLDHOST_AUTH_FILE || '',
        insecure: false,
        page: Number(process.env.WORLDHOST_PAGE || DEFAULT_PAGE),
    };
    for (let i = 0; i < argv.length; i += 1) {
        const key = argv[i];
        const next = argv[i + 1];
        if (key === '--root' && next) out.root = next;
        else if (key === '--port' && next) out.port = Number(next);
        else if (key === '--host' && next) out.host = next;
        else if (key === '--title' && next) out.title = next;
        else if (key === '--auth' && next) out.auth = next;
        else if (key === '--auth-file' && next) out.authFile = next;
        else if (key === '--page' && next) out.page = Number(next);
        else if (key === '--insecure') out.insecure = true;
    }
    if (!out.root) {
        console.error('用法：node server.mjs --root <世界目录> [--port 8080] [--host 127.0.0.1] [--auth user:pass | --auth-file auth.json]');
        process.exit(2);
    }
    out.root = resolve(out.root);
    return out;
}

const config = parseArgs(process.argv.slice(2));

/** 认证用户表：`--auth` 的明文只在内存里转成 scrypt 记录，不落盘。 */
const users = {};
if (config.authFile) {
    try {
        const raw = JSON.parse(readFileSync(config.authFile, 'utf8'));
        Object.assign(users, raw.users ?? {});
    }
    catch (error) {
        console.error(`读不了 auth-file：${String(error && error.message || error)}`);
        process.exit(2);
    }
}
if (config.auth) {
    const index = config.auth.indexOf(':');
    if (index <= 0) {
        console.error('--auth 的格式是 user:password');
        process.exit(2);
    }
    // 明文口令不落盘：这里直接算成 scrypt 记录，和 auth-file 走同一套校验
    const { makeUserRecord } = await import('./lib/auth.mjs');
    users[config.auth.slice(0, index)] = makeUserRecord(config.auth.slice(index + 1));
}

const hasAuth = Object.keys(users).length > 0;
const policy = checkBindPolicy({ host: config.host, hasAuth, insecure: config.insecure });
if (!policy.ok) {
    console.error(policy.reason);
    process.exit(2);
}
if (policy.warning)
    console.error(`⚠ ${policy.warning}`);

/** v2 布局：<root>/shared/room；旧的扁平布局退回 <root>/room。 */
const roomDir = existsSync(join(config.root, 'shared', 'room'))
    ? resolve(join(config.root, 'shared', 'room'))
    : existsSync(join(config.root, 'room'))
        ? resolve(join(config.root, 'room'))
        : undefined;

/** 角色家：<root>/homes/<id>/（有 agent.json 才算）。没有就是旧版单角色布局。 */
function listHomes() {
    const dir = join(config.root, 'homes');
    if (!existsSync(dir)) return [];
    const homes = [];
    for (const name of readdirSync(dir)) {
        const home = join(dir, name);
        if (!existsSync(join(home, 'agent.json'))) continue;
        let meta = {};
        try { meta = JSON.parse(readFileSync(join(home, 'agent.json'), 'utf8')); } catch { /* 名字退回 id */ }
        homes.push({ id: name, name: typeof meta.name === 'string' && meta.name ? meta.name : name, dir: home });
    }
    return homes.sort((a, b) => (a.id < b.id ? -1 : 1));
}

// ---------- 数据 ----------

/** 说说：v2 按角色家聚合，旧版读 <root>/space/posts.jsonl。可按 agent 过滤。 */
function readPosts({ agent } = {}) {
    const homes = listHomes().filter((home) => !agent || home.id === agent);
    const sources = homes.length
        ? homes.map((home) => ({ from: home.name, file: join(home.dir, 'space', 'posts.jsonl') }))
        : (agent ? [] : [{ from: '', file: join(config.root, 'space', 'posts.jsonl') }]);
    const out = [];
    for (const source of sources) {
        if (!existsSync(source.file)) continue;
        let text = '';
        try { text = readFileSync(source.file, 'utf8'); } catch { continue; }
        for (const line of text.split('\n')) {
            const raw = line.trim();
            if (!raw) continue;
            try {
                const item = JSON.parse(raw);
                const body = String(item.text ?? item.body ?? '').trim();
                if (body) out.push({ text: body, at: typeof item.at === 'string' ? item.at : '', from: source.from });
            } catch { /* 跳过坏行 */ }
        }
    }
    return out
        .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
        .slice(-MAX_POSTS)
        .reverse();
}

function firstHeading(markdown, fallback) {
    for (const line of markdown.split('\n')) {
        const hit = /^#{1,3}\s+(.+)$/.exec(line.trim());
        if (hit) return hit[1].trim();
    }
    return fallback;
}

function excerpt(markdown) {
    return markdown.replace(/^#{1,6}\s+/gm, '').replace(/[*_`>#-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 160);
}

/** 日记：v2 按角色家聚合（同一天可能不止一个角色的），旧版读 <root>/diary。 */
function diarySources({ agent } = {}) {
    const homes = listHomes().filter((home) => !agent || home.id === agent);
    return homes.length
        ? homes.map((home) => ({ from: home.name, dir: join(home.dir, 'diary') }))
        : (agent ? [] : [{ from: '', dir: join(config.root, 'diary') }]);
}

function listDiary({ agent } = {}) {
    const days = [];
    for (const source of diarySources({ agent })) {
        if (!existsSync(source.dir)) continue;
        let names = [];
        try { names = readdirSync(source.dir); } catch { continue; }
        for (const name of names) {
            if (!name.endsWith('.md')) continue;
            const date = name.slice(0, -3);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
            let markdown = '';
            try { markdown = readFileSync(join(source.dir, name), 'utf8'); } catch { /* 只给日期 */ }
            days.push({
                date, from: source.from,
                title: firstHeading(markdown, date),
                excerpt: excerpt(markdown),
                bytes: Buffer.byteLength(markdown),
            });
        }
    }
    return days.sort((a, b) => (a.date === b.date ? (a.from < b.from ? -1 : 1) : (a.date < b.date ? 1 : -1)));
}

function walkPhotos(root, limit) {
    const found = [];
    const walk = (dir, depth) => {
        if (found.length >= limit || depth > 3) return;
        let entries;
        try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const entry of entries) {
            if (found.length >= limit) return;
            if (entry.name.startsWith('.')) continue;
            const full = join(dir, entry.name);
            if (entry.isDirectory()) { walk(full, depth + 1); continue; }
            if (!entry.isFile() || !IMAGE_EXT.has(extname(entry.name).toLowerCase())) continue;
            let size = 0;
            try { size = statSync(full).size; } catch { continue; }
            found.push({ path: full, name: entry.name, size });
        }
    };
    walk(root, 0);
    return found;
}

function listPhotos() {
    if (!roomDir) return [];
    return walkPhotos(roomDir, MAX_PHOTOS).map((p) => ({
        name: p.name,
        size: p.size,
        rel: p.path.slice(roomDir.length + 1).split(sep).join('/'),
    })).sort((a, b) => (a.rel < b.rel ? 1 : -1));
}

/** 某一天：把所有角色当天的日记都取出来（可能不止一篇）。 */
function readDiary(date, { agent } = {}) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return [];
    const found = [];
    for (const source of diarySources({ agent })) {
        const file = join(source.dir, `${date}.md`);
        if (!existsSync(file)) continue;
        try { found.push({ from: source.from, text: readFileSync(file, 'utf8') }); } catch { /* 读不到就跳过 */ }
    }
    return found;
}

// 房间里的自述文件：我是谁.md / 我的房间.md / 图鉴.md …… 只读顶层 .md
function listRoomDocs() {
    if (!roomDir) return [];
    let entries = [];
    try { entries = readdirSync(roomDir, { withFileTypes: true }); } catch { return []; }
    return entries
        .filter((e) => e.isFile() && e.name.endsWith('.md') && !e.name.startsWith('.'))
        .map((e) => {
            let size = 0;
            try { size = statSync(join(roomDir, e.name)).size; } catch { /* 忽略 */ }
            return { name: e.name, size };
        })
        .sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** 房间文档：先做字符串边界，再解真实路径（T02a/T04：软链不能跑出 room）。 */
function readRoomDoc(name) {
    if (!roomDir || !/^[^/\\]+\.md$/.test(name) || name.startsWith('.')) return undefined;
    const file = resolve(join(roomDir, name));
    if (!file.startsWith(roomDir + sep) || !existsSync(file)) return undefined;
    try {
        if (!isInside(realPathOf(roomDir), realPathOf(file)))
            return undefined;
        return readFileSync(file, 'utf8');
    }
    catch { return undefined; }
}

// ---------- 分页 ----------

/** 通用游标分页：items 已按「新的在前」排好；cursor 取上一页最后一条的键。 */
function paginate(items, { limit, cursor, keyOf }) {
    const size = Number.isFinite(limit) && limit > 0 ? Math.min(200, Math.floor(limit)) : DEFAULT_PAGE;
    const start = cursor ? items.filter((item) => keyOf(item) < cursor) : items;
    const page = start.slice(0, size);
    const rest = start.length > size;
    return { page, next: rest && page.length ? keyOf(page[page.length - 1]) : null };
}

// ---------- 渲染 ----------

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function when(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return esc(iso);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

const CSS = `
:root{--bg:#f6f7f9;--fg:#1f2328;--muted:#6b7280;--card:#fff;--line:#e5e7eb;--accent:#3b82f6}
@media (prefers-color-scheme: dark){:root{--bg:#0f1115;--fg:#e6e6e6;--muted:#9aa0a6;--card:#171a21;--line:#2a2f3a}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.6 -apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
.wrap{max-width:860px;margin:0 auto;padding:24px 18px 64px}
header{display:flex;gap:14px;align-items:baseline;flex-wrap:wrap;margin-bottom:22px}
h1{font-size:20px;margin:0}
nav a{color:var(--muted);text-decoration:none;margin-right:14px;font-size:14px}
nav a.on{color:var(--accent);font-weight:600}
.who{margin:0 0 18px;font-size:13px;color:var(--muted)}
.who a{margin-right:10px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px 18px;margin-bottom:12px}
.meta{color:var(--muted);font-size:12.5px}
p.text{margin:0 0 8px;white-space:pre-wrap;word-break:break-word}
pre.diem{display:none}
pre.body{white-space:pre-wrap;word-break:break-word;margin:0;font:inherit;line-height:1.75}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px}
.grid img{width:100%;aspect-ratio:1/1;object-fit:cover;border-radius:10px;border:1px solid var(--line);display:block}
a.plain{color:inherit;text-decoration:none}
.empty{color:var(--muted);padding:14px 0}
.more{margin:18px 0 0}
footer{color:var(--muted);font-size:12px;margin-top:28px}
`;

function layout(title, body, active, { agent } = {}) {
    const homes = listHomes();
    const who = homes.length
        ? `<p class="who">看谁：<a class="${!agent ? 'on' : ''}" href="/">全部</a>`
            + homes.map((home) => `<a class="${agent === home.id ? 'on' : ''}" href="/?agent=${encodeURIComponent(home.id)}">${esc(home.name)}</a>`).join('')
            + '</p>'
        : '';
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>${CSS}</style></head><body><div class="wrap">
<header><h1>${esc(config.title)}</h1>
<nav><a href="/" class="${active === 'home' ? 'on' : ''}">时间线</a><a href="/diary" class="${active === 'diary' ? 'on' : ''}">日记</a><a href="/album" class="${active === 'album' ? 'on' : ''}">相册</a><a href="/about" class="${active === 'about' ? 'on' : ''}">她的房间</a></nav></header>
${who}
${body}
<footer>世界宿主 v0.2 · 只读 · ${new Date().toISOString().slice(0, 16).replace('T', ' ')}</footer>
</div></body></html>`;
}

function homePage({ agent, limit, before }) {
    const posts = paginate(readPosts({ agent }), { limit, cursor: before, keyOf: (p) => p.at });
    const days = listDiary({ agent }).slice(0, 6);
    const postHtml = posts.page.length
        ? posts.page.map((p) => `<div class="card"><p class="text">${esc(p.text)}</p><div class="meta">${esc(p.from ? p.from + ' · ' : '')}${when(p.at)}</div></div>`).join('')
        : '<p class="empty">还没有说说。她写进 space/posts.jsonl 就会出现在这里。</p>';
    const diaryHtml = days.length
        ? days.map((d) => `<div class="card"><a class="plain" href="/diary/${esc(d.date)}?agent=${encodeURIComponent(agent ?? '')}"><div class="meta">${d.from ? esc(d.from) + ' · ' : ''}${esc(d.date)} · ${d.bytes} 字节</div><p class="text">${esc(d.excerpt)}…</p></a></div>`).join('')
        : '<p class="empty">还没有日记。</p>';
    const more = posts.next
        ? `<p class="more"><a href="/?agent=${encodeURIComponent(agent ?? '')}&before=${encodeURIComponent(posts.next)}">更早的说说 →</a></p>`
        : '';
    return layout('时间线', `<h2 style="font-size:16px;margin:18px 0 10px">说说</h2>${postHtml}${more}
<h2 style="font-size:16px;margin:22px 0 10px">最近日记</h2>${diaryHtml}`, 'home', { agent });
}

function diaryIndex({ agent, limit, before }) {
    const all = listDiary({ agent });
    const { page, next } = paginate(all, { limit, cursor: before, keyOf: (d) => d.date });
    const body = page.length
        ? page.map((d) => `<div class="card"><a class="plain" href="/diary/${esc(d.date)}?agent=${encodeURIComponent(agent ?? '')}"><div class="meta">${d.from ? esc(d.from) + ' · ' : ''}${esc(d.date)} · ${d.bytes} 字节</div><p class="text"><strong>${esc(d.title)}</strong></p><p class="text meta">${esc(d.excerpt)}…</p></a></div>`).join('')
        : '<p class="empty">还没有日记。</p>';
    const more = next
        ? `<p class="more"><a href="/diary?agent=${encodeURIComponent(agent ?? '')}&before=${encodeURIComponent(next)}">更早 →</a></p>`
        : '';
    return layout('日记', body + more, 'diary', { agent });
}

function diaryPage(date, { agent } = {}) {
    const entries = readDiary(date, { agent });
    if (!entries.length) return layout('没有这篇日记', '<div class="card"><p class="empty">没有这一天的日记。</p><p><a href="/diary">← 返回日记列表</a></p></div>', 'diary', { agent });
    const body = entries.map((entry) => `<div class="card">${entry.from ? `<div class="meta">${esc(entry.from)}</div>` : ''}<div class="meta">${esc(date)}</div><pre class="body">${esc(entry.text)}</pre></div>`).join('');
    return layout(date, `${body}<p class="meta"><a href="/diary">← 返回日记列表</a></p>`, 'diary', { agent });
}

function albumPage({ limit, before }) {
    const { page, next } = paginate(listPhotos(), { limit: limit ?? 60, cursor: before, keyOf: (p) => p.rel });
    const body = page.length
        ? `<p class="meta">共 ${listPhotos().length} 张${roomDir ? ' · ' + esc(roomDir) : ''}</p><div class="grid">${page.map((p) => `<a href="/photo/${encodeURI(p.rel)}" target="_blank" rel="noreferrer" title="${esc(p.name)}"><img src="/photo/${encodeURI(p.rel)}" alt="${esc(p.name)}" loading="lazy"></a>`).join('')}</div>`
        : '<p class="empty">房间里还没有图片。</p>';
    const more = next ? `<p class="more"><a href="/album?before=${encodeURIComponent(next)}">更早 →</a></p>` : '';
    return layout('相册', body + more, 'album');
}

function aboutPage() {
    const docs = listRoomDocs();
    const body = docs.length
        ? `<p class="meta">她房间里的 ${docs.length} 个文件</p>` + docs.map((d) => `<div class="card"><a class="plain" href="/room/${encodeURIComponent(d.name)}"><p class="text"><strong>${esc(d.name)}</strong></p><div class="meta">${d.size} 字节</div></a></div>`).join('')
        : '<p class="empty">房间里还没有 .md 文件。</p>';
    return layout('她的房间', body, 'about');
}

function roomDocPage(name) {
    const markdown = readRoomDoc(name);
    if (markdown === undefined) return layout('没有这个文件', '<div class="card"><p class="empty">没有这个文件。</p><p><a href="/about">← 返回</a></p></div>', 'about');
    return layout(name, `<div class="card"><div class="meta">${esc(name)}</div><pre class="body">${esc(markdown)}</pre></div><p class="meta"><a href="/about">← 返回</a></p>`, 'about');
}

// ---------- HTTP ----------

function send(res, status, type, body, headers) {
    res.writeHead(status, {
        'content-type': type,
        'content-length': Buffer.byteLength(body),
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        ...(headers ?? {}),
    });
    res.end(body);
}

/** 认证失败次数（按 IP，1 分钟窗口）：挡的是在线爆破。只数**失败**，成功会清零。 */
const failures = new Map();
const MAX_FAILURES = 10;
function failuresExceeded(ip) {
    const record = failures.get(ip);
    return Boolean(record && Date.now() - record.start <= 60_000 && record.count > MAX_FAILURES);
}
function noteFailure(ip) {
    const now = Date.now();
    const record = failures.get(ip);
    if (!record || now - record.start > 60_000)
        failures.set(ip, { start: now, count: 1 });
    else
        record.count += 1;
}

function authorized(req) {
    if (!hasAuth)
        return { ok: true, user: 'anonymous' };
    const verdict = verifyBasic(req.headers.authorization, users);
    if (verdict.ok) {
        failures.delete(req.socket.remoteAddress ?? '');
        return verdict;
    }
    return verdict;
}

function servePhoto(res, rawRel) {
    if (!roomDir) return send(res, 404, 'text/plain; charset=utf-8', 'no room');
    let rel;
    try { rel = decodeURIComponent(rawRel); } catch { rel = rawRel; }
    const target = resolve(join(roomDir, rel));
    if (!target.startsWith(roomDir + sep) || !IMAGE_EXT.has(extname(target).toLowerCase()) || !existsSync(target))
        return send(res, 404, 'text/plain; charset=utf-8', 'not found');
    // T02a/T04：软链不能把图片指到房间外
    try {
        if (!isInside(realPathOf(roomDir), realPathOf(target)))
            return send(res, 404, 'text/plain; charset=utf-8', 'not found');
    }
    catch {
        return send(res, 404, 'text/plain; charset=utf-8', 'not found');
    }
    let data;
    try { data = readFileSync(target); } catch { return send(res, 500, 'text/plain; charset=utf-8', 'read failed'); }
    const type = extname(target).toLowerCase() === '.png' ? 'image/png'
        : extname(target).toLowerCase() === '.gif' ? 'image/gif'
            : extname(target).toLowerCase() === '.webp' ? 'image/webp' : 'image/jpeg';
    res.writeHead(200, {
        'content-type': type,
        'content-length': data.byteLength,
        'cache-control': 'private, max-age=300',
        'x-content-type-options': 'nosniff',
    });
    res.end(data);
}

const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;
    if (req.method !== 'GET') return send(res, 405, 'text/plain; charset=utf-8', 'method not allowed');
    if (path === '/health') return send(res, 200, 'application/json; charset=utf-8', JSON.stringify({ ok: true, auth: hasAuth }));

    const ip = req.socket.remoteAddress ?? '';
    if (hasAuth) {
        if (failuresExceeded(ip))
            return send(res, 429, 'text/plain; charset=utf-8', 'too many attempts', { 'retry-after': '60' });
        const verdict = authorized(req);
        if (!verdict.ok) {
            noteFailure(ip);
            return send(res, 401, 'text/plain; charset=utf-8', '需要登录', {
                'www-authenticate': 'Basic realm="world", charset="UTF-8"',
            });
        }
    }

    const agent = url.searchParams.get('agent') || undefined;
    const limit = Number(url.searchParams.get('limit') || config.page);
    const before = url.searchParams.get('before') || undefined;

    if (path === '/api/overview') {
        return send(res, 200, 'application/json; charset=utf-8', JSON.stringify({
            root: config.root,
            posts: readPosts({ agent }),
            diary: listDiary({ agent }),
            photos: listPhotos(),
            roomDocs: listRoomDocs(),
        }));
    }
    if (path === '/' || path === '/index.html') return send(res, 200, 'text/html; charset=utf-8', homePage({ agent, limit, before }));
    if (path === '/diary' || path === '/diary/') return send(res, 200, 'text/html; charset=utf-8', diaryIndex({ agent, limit, before }));
    if (path.startsWith('/diary/')) return send(res, 200, 'text/html; charset=utf-8', diaryPage(decodeURIComponent(path.slice('/diary/'.length)), { agent }));
    if (path === '/album') return send(res, 200, 'text/html; charset=utf-8', albumPage({ limit, before }));
    if (path === '/about') return send(res, 200, 'text/html; charset=utf-8', aboutPage());
    if (path.startsWith('/room/')) return send(res, 200, 'text/html; charset=utf-8', roomDocPage(decodeURIComponent(path.slice('/room/'.length))));
    if (path.startsWith('/photo/')) return servePhoto(res, path.slice('/photo/'.length));
    return send(res, 404, 'text/html; charset=utf-8', layout('没有这一页', '<p class="empty">没有这一页。</p>', ''));
});

server.listen(config.port, config.host, () => {
    console.log(`worldhost 已启动: http://${config.host}:${config.port}  root=${config.root}  room=${roomDir ?? '(none)'}`);
    console.log(`  认证：${hasAuth ? `开（${Object.keys(users).join(', ')}）` : isLoopbackHost(config.host) ? '关（只绑回环）' : '关（--insecure）'}`);
});
