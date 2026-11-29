#!/usr/bin/env node
/**
 * 世界宿主 · 窗户（独立服务器版）
 *
 * 一个零依赖的 Node 服务：把她世界里的说说、日记、相册做成网页，先只对局域网开放。
 *
 * 用法：
 *   node server.mjs --root /srv/world --port 8080 --host 0.0.0.0
 *
 * 路由：
 *   /                时间线（说说 + 最近日记）
 *   /diary           日记列表
 *   /diary/<date>    某天日记
 *   /album           相册
 *   /photo/<path>    图片
 *   /api/overview    数据
 *   /health          健康检查
 */
import { createServer } from 'node:http';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const MAX_PHOTOS = 300;
const MAX_POSTS = 200;

function parseArgs(argv) {
    const out = { root: process.env.WORLDHOST_ROOT || '', port: Number(process.env.WORLDHOST_PORT || 8080), host: process.env.WORLDHOST_HOST || '0.0.0.0', title: process.env.WORLDHOST_TITLE || '她的空间' };
    for (let i = 0; i < argv.length; i += 1) {
        const key = argv[i];
        const next = argv[i + 1];
        if (key === '--root' && next) out.root = next;
        else if (key === '--port' && next) out.port = Number(next);
        else if (key === '--host' && next) out.host = next;
        else if (key === '--title' && next) out.title = next;
    }
    if (!out.root) {
        console.error('用法：node server.mjs --root <世界目录> [--port 8080] [--host 0.0.0.0]');
        process.exit(2);
    }
    out.root = resolve(out.root);
    return out;
}

const config = parseArgs(process.argv.slice(2));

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
    return homes;
}

// ---------- 数据 ----------

/** 说说：v2 按角色家聚合，旧版读 <root>/space/posts.jsonl。 */
function readPosts() {
    const homes = listHomes();
    const sources = homes.length
        ? homes.map((home) => ({ from: home.name, file: join(home.dir, 'space', 'posts.jsonl') }))
        : [{ from: '', file: join(config.root, 'space', 'posts.jsonl') }];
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
function diarySources() {
    const homes = listHomes();
    return homes.length
        ? homes.map((home) => ({ from: home.name, dir: join(home.dir, 'diary') }))
        : [{ from: '', dir: join(config.root, 'diary') }];
}

function listDiary() {
    const days = [];
    for (const source of diarySources()) {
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
function readDiary(date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return [];
    const found = [];
    for (const source of diarySources()) {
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

function readRoomDoc(name) {
    if (!roomDir || !/^[^/\\]+\.md$/.test(name) || name.startsWith('.')) return undefined;
    const file = resolve(join(roomDir, name));
    if (!file.startsWith(roomDir + sep) || !existsSync(file)) return undefined;
    try { return readFileSync(file, 'utf8'); } catch { return undefined; }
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
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px 18px;margin-bottom:12px}
.meta{color:var(--muted);font-size:12.5px}
p.text{margin:0 0 8px;white-space:pre-wrap;word-break:break-word}
pre{diem:0}
pre.body{white-space:pre-wrap;word-break:break-word;margin:0;font:inherit;line-height:1.75}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px}
.grid img{width:100%;aspect-ratio:1/1;object-fit:cover;border-radius:10px;border:1px solid var(--line);display:block}
a.plain{color:inherit;text-decoration:none}
.empty{color:var(--muted);padding:14px 0}
footer{color:var(--muted);font-size:12px;margin-top:28px}
`;

function layout(title, body, active) {
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>${CSS}</style></head><body><div class="wrap">
<header><h1>${esc(config.title)}</h1>
<nav><a href="/" class="${active === 'home' ? 'on' : ''}">时间线</a><a href="/diary" class="${active === 'diary' ? 'on' : ''}">日记</a><a href="/album" class="${active === 'album' ? 'on' : ''}">相册</a><a href="/about" class="${active === 'about' ? 'on' : ''}">她的房间</a></nav></header>
${body}
<footer>世界宿主 v0.1 · 只读 · ${new Date().toISOString().slice(0, 16).replace('T', ' ')}</footer>
</div></body></html>`;
}

function homePage() {
    const posts = readPosts();
    const days = listDiary().slice(0, 6);
    const postHtml = posts.length
        ? posts.map((p) => `<div class="card"><p class="text">${esc(p.text)}</p><div class="meta">${when(p.at)}</div></div>`).join('')
        : '<p class="empty">还没有说说。她写进 space/posts.jsonl 就会出现在这里。</p>';
    const diaryHtml = days.length
        ? days.map((d) => `<div class="card"><a class="plain" href="/diary/${esc(d.date)}"><div class="meta">${d.from ? esc(d.from) + ' · ' : ''}${esc(d.date)} · ${d.bytes} 字节</div><p class="text">${esc(d.excerpt)}…</p></a></div>`).join('')
        : '<p class="empty">还没有日记。</p>';
    return layout('时间线', `<h2 style="font-size:16px;margin:18px 0 10px">说说</h2>${postHtml}
<h2 style="font-size:16px;margin:22px 0 10px">最近日记</h2>${diaryHtml}`, 'home');
}

function diaryIndex() {
    const days = listDiary();
    const body = days.length
        ? days.map((d) => `<div class="card"><a class="plain" href="/diary/${esc(d.date)}"><div class="meta">${d.from ? esc(d.from) + ' · ' : ''}${esc(d.date)} · ${d.bytes} 字节</div><p class="text"><strong>${esc(d.title)}</strong></p><p class="text meta">${esc(d.excerpt)}…</p></a></div>`).join('')
        : '<p class="empty">还没有日记。</p>';
    return layout('日记', body, 'diary');
}

function diaryPage(date) {
    const entries = readDiary(date);
    if (!entries.length) return layout('没有这篇日记', '<div class="card"><p class="empty">没有这一天的日记。</p><p><a href="/diary">← 返回日记列表</a></p></div>', 'diary');
    const body = entries.map((entry) => `<div class="card">${entry.from ? `<div class="meta">${esc(entry.from)}</div>` : ''}<div class="meta">${esc(date)}</div><pre class="body">${esc(entry.text)}</pre></div>`).join('');
    return layout(date, `${body}<p class="meta"><a href="/diary">← 返回日记列表</a></p>`, 'diary');
}

function albumPage() {
    const photos = listPhotos();
    const body = photos.length
        ? `<p class="meta">共 ${photos.length} 张${roomDir ? ' · ' + esc(roomDir) : ''}</p><div class="grid">${photos.map((p) => `<a href="/photo/${encodeURI(p.rel)}" target="_blank" rel="noreferrer" title="${esc(p.name)}"><img src="/photo/${encodeURI(p.rel)}" alt="${esc(p.name)}" loading="lazy"></a>`).join('')}</div>`
        : '<p class="empty">房间里还没有图片。</p>';
    return layout('相册', body, 'album');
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

function send(res, status, type, body) {
    res.writeHead(status, { 'content-type': type, 'content-length': Buffer.byteLength(body), 'cache-control': 'no-store' });
    res.end(body);
}

function servePhoto(res, rawRel) {
    if (!roomDir) return send(res, 404, 'text/plain; charset=utf-8', 'no room');
    let rel;
    try { rel = decodeURIComponent(rawRel); } catch { rel = rawRel; }
    const target = resolve(join(roomDir, rel));
    if (!target.startsWith(roomDir + sep) || !IMAGE_EXT.has(extname(target).toLowerCase()) || !existsSync(target)) {
        return send(res, 404, 'text/plain; charset=utf-8', 'not found');
    }
    let data;
    try { data = readFileSync(target); } catch { return send(res, 500, 'text/plain; charset=utf-8', 'read failed'); }
    const type = extname(target).toLowerCase() === '.png' ? 'image/png'
        : extname(target).toLowerCase() === '.gif' ? 'image/gif'
            : extname(target).toLowerCase() === '.webp' ? 'image/webp' : 'image/jpeg';
    res.writeHead(200, { 'content-type': type, 'content-length': data.byteLength, 'cache-control': 'private, max-age=300' });
    res.end(data);
}

const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;
    if (req.method !== 'GET') return send(res, 405, 'text/plain; charset=utf-8', 'method not allowed');
    if (path === '/health') return send(res, 200, 'application/json; charset=utf-8', JSON.stringify({ ok: true, root: config.root, room: roomDir ?? null }));
    if (path === '/api/overview') {
        return send(res, 200, 'application/json; charset=utf-8', JSON.stringify({ root: config.root, posts: readPosts(), diary: listDiary(), photos: listPhotos(), roomDocs: listRoomDocs() }));
    }
    if (path === '/' || path === '/index.html') return send(res, 200, 'text/html; charset=utf-8', homePage());
    if (path === '/diary' || path === '/diary/') return send(res, 200, 'text/html; charset=utf-8', diaryIndex());
    if (path.startsWith('/diary/')) return send(res, 200, 'text/html; charset=utf-8', diaryPage(decodeURIComponent(path.slice('/diary/'.length))));
    if (path === '/album') return send(res, 200, 'text/html; charset=utf-8', albumPage());
    if (path === '/about') return send(res, 200, 'text/html; charset=utf-8', aboutPage());
    if (path.startsWith('/room/')) return send(res, 200, 'text/html; charset=utf-8', roomDocPage(decodeURIComponent(path.slice('/room/'.length))));
    if (path.startsWith('/photo/')) return servePhoto(res, path.slice('/photo/'.length));
    return send(res, 404, 'text/html; charset=utf-8', layout('没有这一页', '<p class="empty">没有这一页。</p>', ''));
});

server.listen(config.port, config.host, () => {
    console.log(`worldhost 已启动: http://${config.host}:${config.port}  root=${config.root}  room=${roomDir ?? '(none)'}`);
});
