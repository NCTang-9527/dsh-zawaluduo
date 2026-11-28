/**
 * 她的空间 · Host 半边
 *
 * 只读地把她世界里的东西端出来给 DSH 的网页看：
 *   /dsh-zawaluduo/overview          时间线 + 日记列表 + 相册列表
 *   /dsh-zawaluduo/diary/<date>      某一天的日记正文
 *   /dsh-zawaluduo/photo/<name>      房间里的图片
 *   /dsh-zawaluduo/health            健康检查
 *
 * 数据来源（全部只读）：
 *   <DSH_HOME>/worlds/<world>/space/posts.jsonl   说说（一行一条，她自己写）
 *   <DSH_HOME>/worlds/<world>/diary/*.md          日记
 *   <DSH_HOME>/worlds/<world>/room/**             房间里的图片
 *
 * 环境变量（都可选）：
 *   DSH_ZAWALUDUO_WORLD   世界 id，默认 default
 *   DSH_ZAWALUDUO_ROOM    房间目录，默认 <world>/room
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';

const PREFIX = '/dsh-zawaluduo';
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const MAX_PHOTOS = 200;
const MAX_POSTS = 100;

function homeDir() {
    const home = process.env.DSH_HOME?.trim();
    if (home)
        return home;
    const profile = process.env.USERPROFILE || process.env.HOME || '.';
    return join(profile, '.dsh');
}

function worldInfo() {
    const worldId = process.env.DSH_ZAWALUDUO_WORLD?.trim() || 'default';
    return { worldId, dir: join(homeDir(), 'worlds', worldId) };
}

function roomDirectory(world) {
    const explicit = process.env.DSH_ZAWALUDUO_ROOM?.trim();
    if (explicit)
        return resolve(explicit);
    const candidate = join(world.dir, 'room');
    return existsSync(candidate) ? resolve(candidate) : undefined;
}

function readPosts(world) {
    const file = join(world.dir, 'space', 'posts.jsonl');
    if (!existsSync(file))
        return [];
    const out = [];
    let text;
    try {
        text = readFileSync(file, 'utf8');
    }
    catch {
        return [];
    }
    for (const line of text.split('\n')) {
        const raw = line.trim();
        if (!raw)
            continue;
        try {
            const item = JSON.parse(raw);
            const body = String(item.text ?? item.body ?? '').trim();
            if (!body)
                continue;
            out.push({ text: body, at: typeof item.at === 'string' ? item.at : '', source: typeof item.source === 'string' ? item.source : 'agent' });
        }
        catch { /* 半行、坏行跳过 */ }
    }
    return out.slice(-MAX_POSTS).reverse();
}

function firstHeading(markdown, fallback) {
    for (const line of markdown.split('\n')) {
        const hit = /^#{1,3}\s+(.+)$/.exec(line.trim());
        if (hit)
            return hit[1].trim();
    }
    return fallback;
}

function excerpt(markdown) {
    return markdown
        .replace(/^#{1,6}\s+/gm, '')
        .replace(/[*_`>#-]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 140);
}

function listDiary(world) {
    const dir = join(world.dir, 'diary');
    if (!existsSync(dir))
        return [];
    const days = [];
    for (const name of readdirSync(dir)) {
        if (!name.endsWith('.md'))
            continue;
        const date = name.slice(0, -3);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
            continue;
        let markdown = '';
        try {
            markdown = readFileSync(join(dir, name), 'utf8');
        }
        catch { /* 读不到就只给日期 */ }
        days.push({ date, title: firstHeading(markdown, date), excerpt: excerpt(markdown), bytes: Buffer.byteLength(markdown) });
    }
    days.sort((a, b) => (a.date < b.date ? 1 : -1));
    return days.slice(0, 120);
}

function walkPhotos(root, limit) {
    const found = [];
    const walk = (dir, depth) => {
        if (found.length >= limit || depth > 3)
            return;
        let entries;
        try {
            entries = readdirSync(dir, { withFileTypes: true });
        }
        catch {
            return;
        }
        for (const entry of entries) {
            if (found.length >= limit)
                return;
            if (entry.name.startsWith('.'))
                continue;
            const full = join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(full, depth + 1);
                continue;
            }
            if (!entry.isFile() || !IMAGE_EXT.has(extname(entry.name).toLowerCase()))
                continue;
            let size = 0;
            try {
                size = statSync(full).size;
            }
            catch {
                continue;
            }
            found.push({ path: full, name: entry.name, size });
        }
    };
    walk(root, 0);
    return found;
}

function listPhotos(world) {
    const room = roomDirectory(world);
    if (!room)
        return { room: null, items: [] };
    const photos = walkPhotos(room, MAX_PHOTOS).map((photo) => ({
        name: photo.name,
        size: photo.size,
        url: `${PREFIX}/photo/${encodeURIComponent(photo.path.slice(room.length + 1).split(sep).join('/'))}`,
        rel: photo.path.slice(room.length + 1).split(sep).join('/'),
    }));
    photos.sort((a, b) => (a.rel < b.rel ? 1 : -1));
    return { room, items: photos };
}

function sendJson(res, status, body) {
    const text = JSON.stringify(body);
    res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'content-length': Buffer.byteLength(text),
    });
    res.end(text);
}

function readDiaryDay(world, date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
        return undefined;
    const file = join(world.dir, 'diary', `${date}.md`);
    if (!existsSync(file))
        return undefined;
    try {
        return readFileSync(file, 'utf8');
    }
    catch {
        return undefined;
    }
}

function servePhoto(world, res, rawName) {
    const room = roomDirectory(world);
    if (!room) {
        sendJson(res, 404, { error: 'no room directory' });
        return;
    }
    let rel;
    try {
        rel = decodeURIComponent(rawName);
    }
    catch {
        rel = rawName;
    }
    const target = resolve(join(room, rel));
    if (!target.startsWith(room + sep) || !IMAGE_EXT.has(extname(target).toLowerCase()) || !existsSync(target)) {
        sendJson(res, 404, { error: 'not found' });
        return;
    }
    let data;
    try {
        data = readFileSync(target);
    }
    catch {
        sendJson(res, 500, { error: 'read failed' });
        return;
    }
    const type = extname(target).toLowerCase() === '.png' ? 'image/png'
        : extname(target).toLowerCase() === '.gif' ? 'image/gif'
            : extname(target).toLowerCase() === '.webp' ? 'image/webp'
                : 'image/jpeg';
    res.writeHead(200, { 'content-type': type, 'content-length': data.byteLength, 'cache-control': 'private, max-age=300' });
    res.end(data);
}

export function apply(ctx) {
    ctx.inject(['webServer'], (injected) => {
        const webServer = injected.webServer;
        const handler = async (req, res) => {
            const url = new URL(req.url ?? '/', 'http://localhost');
            const path = url.pathname.slice(PREFIX.length) || '/';
            const world = worldInfo();
            if (req.method !== 'GET') {
                sendJson(res, 405, { error: 'method not allowed' });
                return;
            }
            if (path === '/health') {
                sendJson(res, 200, { ok: true, worldId: world.worldId, worldDir: world.dir, room: roomDirectory(world) ?? null });
                return;
            }
            if (path === '/overview') {
                sendJson(res, 200, {
                    worldId: world.worldId,
                    worldDir: world.dir,
                    posts: readPosts(world),
                    diary: listDiary(world),
                    photos: listPhotos(world).items,
                });
                return;
            }
            if (path.startsWith('/diary/')) {
                const date = path.slice('/diary/'.length);
                const markdown = readDiaryDay(world, date);
                if (markdown === undefined) {
                    sendJson(res, 404, { error: 'no diary for ' + date });
                    return;
                }
                sendJson(res, 200, { date, markdown });
                return;
            }
            if (path.startsWith('/photo/')) {
                servePhoto(world, res, path.slice('/photo/'.length));
                return;
            }
            sendJson(res, 404, { error: 'not found' });
        };
        webServer.register({ kind: 'prefix', path: PREFIX, handler });
        ctx.logger?.info?.(`dsh-zawaluduo: serving ${PREFIX} for world ${worldInfo().worldId}`);
    });
}
