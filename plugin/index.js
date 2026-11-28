/**
 * THE WORLD · Host 半边
 *
 * 控制台后端：世界列表、时间线（读写）、日记、相册、房间自述。
 *
 *   GET    /dsh-zawaluduo/worlds              可选世界
 *   GET    /dsh-zawaluduo/overview?world=     数据总览
 *   GET    /dsh-zawaluduo/diary/<date>?world= 日记正文
 *   GET    /dsh-zawaluduo/room/<name>?world=  房间 md 正文
 *   GET    /dsh-zawaluduo/photo/<path>?world= 图片
 *   POST   /dsh-zawaluduo/posts?world=        {"text":"..."} 追加一条说说
 *   DELETE /dsh-zawaluduo/posts/<index>?world= 删除第 index 条（0 起，与列表同序）
 *   GET    /dsh-zawaluduo/health
 *
 * 数据（除说说外只读）：
 *   <DSH_HOME>/worlds/<world>/space/posts.jsonl
 *   <DSH_HOME>/worlds/<world>/diary/*.md
 *   <DSH_HOME>/worlds/<world>/room/**（图片 / 顶层 md）
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';

const PREFIX = '/dsh-zawaluduo';
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const MAX_PHOTOS = 300;
const MAX_POSTS = 200;
const MAX_BODY = 64 * 1024;

function homeDir() {
    const home = process.env.DSH_HOME?.trim();
    if (home)
        return home;
    const profile = process.env.USERPROFILE || process.env.HOME || '.';
    return join(profile, '.dsh');
}

function worldsRoot() {
    return join(homeDir(), 'worlds');
}

function listWorlds() {
    const root = worldsRoot();
    if (!existsSync(root))
        return [];
    return readdirSync(root, { withFileTypes: true })
        .filter((e) => e.isDirectory() || e.isSymbolicLink())
        .map((e) => e.name)
        .filter((name) => /^[\w.-]+$/.test(name))
        .sort();
}

function resolveWorld(requested) {
    const fallback = process.env.DSH_ZAWALUDUO_WORLD?.trim() || 'default';
    const id = requested && /^[\w.-]+$/.test(requested) ? requested : fallback;
    return { worldId: id, dir: join(worldsRoot(), id) };
}

function roomDirectory(world) {
    const explicit = process.env.DSH_ZAWALUDUO_ROOM?.trim();
    if (explicit)
        return resolve(explicit);
    const candidate = join(world.dir, 'room');
    return existsSync(candidate) ? resolve(candidate) : undefined;
}

// ---------- 说说 ----------

function postsFile(world) {
    return join(world.dir, 'space', 'posts.jsonl');
}

// ---------- 世界文件（人设 / 世界提示词 / 房间自述） ----------

function worldFiles(world) {
    const files = [];
    for (const name of ['persona.md', 'world-prompt.md']) {
        const file = join(world.dir, name);
        if (existsSync(file)) {
            try {
                files.push({ name, path: name, bytes: statSync(file).size });
            }
            catch { /* ignore */ }
        }
    }
    for (const doc of listRoomDocs(world)) {
        files.push({ name: doc.name, path: 'room/' + doc.name, bytes: doc.size, room: true });
    }
    return files;
}

function resolveWorldFile(world, relPath) {
    if (typeof relPath !== 'string' || !relPath)
        return undefined;
    if (/[\\]|\.\./.test(relPath))
        return undefined;
    if (relPath === 'persona.md' || relPath === 'world-prompt.md')
        return resolve(join(world.dir, relPath));
    const roomDoc = /^room\/([^/]+\.md)$/.exec(relPath);
    if (roomDoc) {
        const room = roomDirectory(world);
        if (!room)
            return undefined;
        const target = resolve(join(room, roomDoc[1]));
        return target.startsWith(room + sep) ? target : undefined;
    }
    return undefined;
}

function readWorldFile(file) {
    try {
        return readFileSync(file, 'utf8');
    }
    catch {
        return undefined;
    }
}

function writeWorldFile(file, text) {
    try {
        if (existsSync(file))
            writeFileSync(file + '.bak', readFileSync(file));
        writeFileSync(file, text, 'utf8');
        return true;
    }
    catch {
        return false;
    }
}

function readJsonFile(file) {
    try {
        return JSON.parse(readFileSync(file, 'utf8'));
    }
    catch {
        return undefined;
    }
}

function archiveStats(world) {
    const file = join(world.dir, 'archive.sqlite');
    let bytes = 0;
    try {
        bytes = statSync(file).size;
    }
    catch { /* 没有归档库 */ }
    let conversations = 0;
    try {
        conversations = readdirSync(join(world.dir, 'conversations')).filter((n) => n.endsWith('.jsonl')).length;
    }
    catch { /* 没有对话目录 */ }
    return { archiveBytes: bytes, conversations };
}

function readPosts(world) {
    const file = postsFile(world);
    if (!existsSync(file))
        return [];
    let text = '';
    try {
        text = readFileSync(file, 'utf8');
    }
    catch {
        return [];
    }
    const out = [];
    const lines = text.split('\n');
    lines.forEach((line, index) => {
        const raw = line.trim();
        if (!raw)
            return;
        try {
            const item = JSON.parse(raw);
            const body = String(item.text ?? item.body ?? '').trim();
            if (body)
                out.push({ index, text: body, at: typeof item.at === 'string' ? item.at : '', source: typeof item.source === 'string' ? item.source : 'agent' });
        }
        catch { /* 跳过坏行 */ }
    });
    return out.slice(-MAX_POSTS).reverse();
}

function appendPost(world, text, source) {
    const file = postsFile(world);
    mkdirSync(join(world.dir, 'space'), { recursive: true });
    const line = JSON.stringify({ text, at: new Date().toISOString(), source }) + '\n';
    writeFileSync(file, existsSync(file) ? readFileSync(file, 'utf8') + line : line, 'utf8');
}

function deletePost(world, index) {
    const file = postsFile(world);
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

// ---------- 日记 / 房间 ----------

function firstHeading(markdown, fallback) {
    for (const line of markdown.split('\n')) {
        const hit = /^#{1,3}\s+(.+)$/.exec(line.trim());
        if (hit)
            return hit[1].trim();
    }
    return fallback;
}

function excerpt(markdown) {
    return markdown.replace(/^#{1,6}\s+/gm, '').replace(/[*_`>#-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 140);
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
    return days.sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 120);
}

function readDiary(world, date) {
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

function listRoomDocs(world) {
    const room = roomDirectory(world);
    if (!room)
        return [];
    let entries = [];
    try {
        entries = readdirSync(room, { withFileTypes: true });
    }
    catch {
        return [];
    }
    return entries
        .filter((e) => e.isFile() && e.name.endsWith('.md') && !e.name.startsWith('.'))
        .map((e) => {
            let size = 0;
            try {
                size = statSync(join(room, e.name)).size;
            }
            catch { /* ignore */ }
            return { name: e.name, size };
        })
        .sort((a, b) => (a.name < b.name ? -1 : 1));
}

function readRoomDoc(world, name) {
    const room = roomDirectory(world);
    if (!room || !/^[^/\\]+\.md$/.test(name) || name.startsWith('.'))
        return undefined;
    const file = resolve(join(room, name));
    if (!file.startsWith(room + sep) || !existsSync(file))
        return undefined;
    try {
        return readFileSync(file, 'utf8');
    }
    catch {
        return undefined;
    }
}

// ---------- 相册 ----------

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
        return [];
    return walkPhotos(room, MAX_PHOTOS).map((p) => ({
        name: p.name,
        size: p.size,
        rel: p.path.slice(room.length + 1).split(sep).join('/'),
        url: `${PREFIX}/photo/${encodeURIComponent(p.path.slice(room.length + 1).split(sep).join('/'))}`,
    })).sort((a, b) => (a.rel < b.rel ? -1 : 1));
}

// ---------- HTTP ----------

function sendJson(res, status, body) {
    const text = JSON.stringify(body);
    res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'content-length': Buffer.byteLength(text),
    });
    res.end(text);
}

function readJsonBody(req) {
    return new Promise((resolve, reject) => {
        let size = 0;
        const chunks = [];
        req.on('data', (chunk) => {
            size += chunk.length;
            if (size > MAX_BODY) {
                reject(new Error('body too large'));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            try {
                resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
            }
            catch (error) {
                reject(error);
            }
        });
        req.on('error', reject);
    });
}

function servePhoto(res, world, rawRel) {
    const room = roomDirectory(world);
    if (!room) {
        sendJson(res, 404, { error: 'no room directory' });
        return;
    }
    let rel;
    try {
        rel = decodeURIComponent(rawRel);
    }
    catch {
        rel = rawRel;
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
    const lower = extname(target).toLowerCase();
    const type = lower === '.png' ? 'image/png' : lower === '.gif' ? 'image/gif' : lower === '.webp' ? 'image/webp' : 'image/jpeg';
    res.writeHead(200, { 'content-type': type, 'content-length': data.byteLength, 'cache-control': 'private, max-age=300' });
    res.end(data);
}

export function apply(ctx) {
    ctx.inject(['webServer'], (injected) => {
        const webServer = injected.webServer;
        const handler = async (req, res) => {
            const url = new URL(req.url ?? '/', 'http://localhost');
            const path = url.pathname.slice(PREFIX.length) || '/';
            const world = resolveWorld(url.searchParams.get('world'));
            const method = req.method ?? 'GET';

            if (path === '/health') {
                sendJson(res, 200, { ok: true, worldId: world.worldId, worldDir: world.dir, room: roomDirectory(world) ?? null });
                return;
            }
            if (path === '/worlds' && method === 'GET') {
                const worlds = listWorlds();
                sendJson(res, 200, { worlds: worlds.map((id) => ({ id, dir: join(worldsRoot(), id) })), current: world.worldId });
                return;
            }
            if (path === '/overview' && method === 'GET') {
                sendJson(res, 200, {
                    worldId: world.worldId,
                    worldDir: world.dir,
                    worlds: listWorlds(),
                    posts: readPosts(world),
                    diary: listDiary(world),
                    photos: listPhotos(world),
                    roomDocs: listRoomDocs(world),
                    files: worldFiles(world),
                    state: readJsonFile(join(world.dir, 'world.json')),
                    life: readJsonFile(join(world.dir, 'life.json')),
                    archive: archiveStats(world),
                });
                return;
            }
            if (path === '/file' && method === 'GET') {
                const file = resolveWorldFile(world, url.searchParams.get('path'));
                if (!file || !existsSync(file)) {
                    sendJson(res, 404, { error: 'no such file' });
                    return;
                }
                const text = readWorldFile(file);
                if (text === undefined) {
                    sendJson(res, 500, { error: 'read failed' });
                    return;
                }
                sendJson(res, 200, { path: url.searchParams.get('path'), text });
                return;
            }
            if (path === '/file' && method === 'PUT') {
                const relPath = url.searchParams.get('path');
                const file = resolveWorldFile(world, relPath);
                if (!file || !existsSync(file)) {
                    sendJson(res, 404, { error: 'no such file' });
                    return;
                }
                let body;
                try {
                    body = await readJsonBody(req);
                }
                catch {
                    sendJson(res, 400, { error: 'bad json' });
                    return;
                }
                if (typeof body.text !== 'string') {
                    sendJson(res, 400, { error: 'text required' });
                    return;
                }
                if (!writeWorldFile(file, body.text)) {
                    sendJson(res, 500, { error: 'write failed' });
                    return;
                }
                sendJson(res, 200, { ok: true, path: relPath, bytes: Buffer.byteLength(body.text) });
                return;
            }
            if (path.startsWith('/diary/') && method === 'GET') {
                const date = decodeURIComponent(path.slice('/diary/'.length));
                const markdown = readDiary(world, date);
                if (markdown === undefined) {
                    sendJson(res, 404, { error: 'no diary for ' + date });
                    return;
                }
                sendJson(res, 200, { date, markdown });
                return;
            }
            if (path.startsWith('/room/') && method === 'GET') {
                const name = decodeURIComponent(path.slice('/room/'.length));
                const markdown = readRoomDoc(world, name);
                if (markdown === undefined) {
                    sendJson(res, 404, { error: 'no room doc ' + name });
                    return;
                }
                sendJson(res, 200, { name, markdown });
                return;
            }
            if (path.startsWith('/photo/') && method === 'GET') {
                servePhoto(res, world, path.slice('/photo/'.length));
                return;
            }
            if (path === '/posts' && method === 'POST') {
                let body;
                try {
                    body = await readJsonBody(req);
                }
                catch {
                    sendJson(res, 400, { error: 'bad json' });
                    return;
                }
                const text = String(body.text ?? '').trim();
                if (!text || text.length > 4000) {
                    sendJson(res, 400, { error: 'text must be 1..4000 chars' });
                    return;
                }
                appendPost(world, text, typeof body.source === 'string' ? body.source : 'guest');
                sendJson(res, 201, { ok: true, posts: readPosts(world) });
                return;
            }
            if (path.startsWith('/posts/') && method === 'DELETE') {
                const index = Number(path.slice('/posts/'.length));
                if (!Number.isInteger(index) || index < 0 || !deletePost(world, index)) {
                    sendJson(res, 404, { error: 'no such post' });
                    return;
                }
                sendJson(res, 200, { ok: true, posts: readPosts(world) });
                return;
            }
            sendJson(res, 404, { error: 'not found' });
        };
        webServer.register({ kind: 'prefix', path: PREFIX, handler });
        ctx.logger?.info?.(`dsh-zawaluduo: serving ${PREFIX} for world ${resolveWorld().worldId}`);
    });
}
