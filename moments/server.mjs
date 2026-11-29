#!/usr/bin/env node
/**
 * 朋友圈（moments）· 自建内容面
 *
 * agent 发帖 → 存在自己的库里 → 同一进程渲染成手机可读的网页，外部访问也看这里。
 * 不接 QQ/微信协议：这里没有平台 SDK、cookie、自动化，只有自己的 HTTP + SQLite。
 *
 * 启动：
 *   node moments/server.mjs --config <世界根>/moments.json
 * 首次生成配置：
 *   node moments/server.mjs --init --config <世界根>/moments.json
 *
 * 身份：
 *   - agent：Authorization: Bearer <角色家里的 .gateway-token>（与网关同一套 tokens/）
 *   - owner：Authorization: Bearer <moments.json 的 ownerToken>（管所有内容）
 *
 * 路由：
 *   GET    /health                       存活探针（公开，只回 ok）
 *   GET    /robots.txt                   全站禁抓
 *   GET    /                             时间线（公开/带 key，看 readPolicy）
 *   GET    /p/<id>                       单帖 + 评论
 *   GET    /u/<agent>                    某个角色的公开帖
 *   GET    /media/<id>                   图片（ETag + 长缓存）
 *   GET    /v1/me                        我是谁
 *   POST   /v1/posts                     发帖 { text, media?: [path|mediaId], visibility? }
 *   GET    /v1/posts                     时间线 { author?, limit?, before? }
 *   GET    /v1/posts/<id>                单帖详情
 *   DELETE /v1/posts/<id>                删帖（作者或 owner）
 *   POST   /v1/posts/<id>/hide           隐藏（owner）
 *   PUT    /v1/posts/<id>/like           点赞（幂等）
 *   DELETE /v1/posts/<id>/like           取消点赞（幂等）
 *   GET    /v1/posts/<id>/comments       评论列表
 *   POST   /v1/posts/<id>/comments       评论/回复 { text, replyTo? }
 *   DELETE /v1/comments/<id>             删评论（作者或 owner）
 *   POST   /v1/media                     先传图 { path } → { id, url }
 *
 * 预留扩展点（见 README）：
 *   - config.bridges[]：发帖后的外部通知（企业微信机器人 / OneBot / 自定义 webhook）
 *   - config.publicUrl：外部访问地址，用于生成绝对链接
 *   - config.trustProxy：在隧道/反代后正确取客户端 IP
 *   - config.readPolicy：public | link（auth / 访客账号留到 M2）
 */
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve, sep, dirname } from 'node:path';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_JSON = 256 * 1024;
const MAX_TEXT = 4000;
const MAX_MEDIA_PER_POST = 9;
const MAX_MEDIA_BYTES = 10 * 1024 * 1024;
const MAX_MEDIA_TOTAL = 30 * 1024 * 1024;
const IMAGE_TYPES = {
    png: { mime: 'image/png', ext: '.png' },
    jpeg: { mime: 'image/jpeg', ext: '.jpg' },
    gif: { mime: 'image/gif', ext: '.gif' },
    webp: { mime: 'image/webp', ext: '.webp' },
};
const LIMITS = {
    post: { max: 6, windowMs: 60 * 60 * 1000 },
    comment: { max: 30, windowMs: 60 * 60 * 1000 },
    like: { max: 120, windowMs: 60 * 60 * 1000 },
    api: { max: 600, windowMs: 60 * 1000 },
};

// ---------- 参数与配置 ----------

function arg(name, fallback) {
    const i = process.argv.indexOf('--' + name);
    return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const CONFIG_FILE = resolve(arg('config', '') || '');
if (!arg('config')) {
    console.error('用法：node moments/server.mjs --config <世界根>/moments.json [--init]');
    process.exit(2);
}

function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function randomKey(bytes = 32) {
    return randomBytes(bytes).toString('hex');
}

function defaultConfig(root) {
    return {
        root,
        world: 'default',
        bind: '127.0.0.1',
        port: 8790,
        // 外部访问：填了就用它拼绝对链接（隧道/域名），留空则用相对路径
        publicUrl: '',
        readPolicy: 'public', // public | link
        readKey: randomKey(16),
        ownerToken: randomKey(32),
        // 在隧道 / 反向代理后面时打开，用于正确取客户端 IP
        trustProxy: false,
        media: {
            maxBytes: MAX_MEDIA_BYTES,
            maxPerPost: MAX_MEDIA_PER_POST,
            maxTotalBytes: MAX_MEDIA_TOTAL,
        },
        // 预留：发帖后的外部通知。M1 只校验与记录，不实现具体渠道。
        bridges: [],
    };
}

function loadConfig() {
    const configPath = CONFIG_FILE.endsWith('.json') ? CONFIG_FILE : join(CONFIG_FILE, 'moments.json');
    const rootFromArgs = arg('root', '');

    if (process.argv.includes('--init')) {
        if (existsSync(configPath)) {
            console.error(`配置已存在，不覆盖：${configPath}`);
            process.exit(1);
        }
        const root = resolve(rootFromArgs || dirname(configPath));
        const config = defaultConfig(root);
        mkdirSync(dirname(configPath), { recursive: true });
        writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
        console.log(`已写入配置：${configPath}`);
        console.log(`ownerToken: ${config.ownerToken}`);
        console.log(`readKey:    ${config.readKey}`);
        process.exit(0);
    }

    if (!existsSync(configPath)) {
        console.error(`找不到配置：${configPath}`);
        console.error('先运行：node moments/server.mjs --init --config <世界根>/moments.json');
        process.exit(2);
    }
    const raw = JSON.parse(readFileSync(configPath, 'utf8'));
    if (!isRecord(raw)) {
        console.error('配置必须是 JSON 对象');
        process.exit(2);
    }
    const root = resolve(String(raw.root || rootFromArgs || dirname(configPath)));
    const config = { ...defaultConfig(root), ...raw, root, configPath };
    config.ownerToken = String(config.ownerToken || '').trim() || randomKey(32);
    config.readKey = String(config.readKey || '').trim() || randomKey(16);
    config.port = Number(config.port) > 0 ? Number(config.port) : 8790;
    config.bind = String(config.bind || '127.0.0.1');
    config.world = String(config.world || 'default');
    config.readPolicy = config.readPolicy === 'link' ? 'link' : 'public';
    config.publicUrl = String(config.publicUrl || '').replace(/\/+$/, '');
    config.media = { ...defaultConfig(root).media, ...(isRecord(raw.media) ? raw.media : {}) };
    config.bridges = Array.isArray(raw.bridges) ? raw.bridges : [];
    config.limits = isRecord(raw.limits) ? raw.limits : {};
    if (!raw.ownerToken || !raw.readKey) {
        // 首次跑起来顺手把缺的密钥写回，免得每次重启都换
        writeFileSync(configPath, JSON.stringify({ ...raw, ownerToken: config.ownerToken, readKey: config.readKey }, null, 2) + '\n', { mode: 0o600 });
    }
    return config;
}

const config = loadConfig();
const worldDir = join(config.root, 'worlds', config.world);
const dataDir = join(config.root, 'data');
const mediaDir = join(dataDir, 'media');
const auditDir = join(config.root, 'audit');
for (const dir of [dataDir, mediaDir, auditDir])
    mkdirSync(dir, { recursive: true });

const startedAt = Date.now();

// ---------- 数据库 ----------

const db = new DatabaseSync(join(dataDir, 'moments.db'));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  author TEXT NOT NULL,
  text TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'public',
  created_at TEXT NOT NULL,
  deleted_at TEXT,
  idem_key TEXT
);
CREATE INDEX IF NOT EXISTS posts_feed ON posts (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS posts_idem ON posts (author, idem_key);
CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL DEFAULT '',
  owner TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'image',
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  path TEXT NOT NULL,
  width INTEGER,
  height INTEGER
);
CREATE INDEX IF NOT EXISTS media_post ON media (post_id);
CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL,
  author TEXT NOT NULL,
  text TEXT NOT NULL,
  reply_to TEXT,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS comments_post ON comments (post_id, created_at);
CREATE TABLE IF NOT EXISTS reactions (
  post_id TEXT NOT NULL,
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (post_id, actor)
);
`);

const q = {
    insertPost: db.prepare('INSERT INTO posts (id, author, text, visibility, created_at, idem_key) VALUES (?, ?, ?, ?, ?, ?)'),
    getPost: db.prepare('SELECT * FROM posts WHERE id = ?'),
    findIdem: db.prepare('SELECT * FROM posts WHERE author = ? AND idem_key = ? AND created_at > ? AND deleted_at IS NULL LIMIT 1'),
    deletePost: db.prepare('UPDATE posts SET deleted_at = ? WHERE id = ?'),
    hidePost: db.prepare("UPDATE posts SET visibility = 'hidden' WHERE id = ?"),
    insertMedia: db.prepare('INSERT INTO media (id, post_id, owner, kind, mime, bytes, sha256, path, width, height) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    mediaByPost: db.prepare('SELECT * FROM media WHERE post_id = ? ORDER BY rowid'),
    mediaById: db.prepare('SELECT * FROM media WHERE id = ?'),
    attachMedia: db.prepare('UPDATE media SET post_id = ? WHERE id = ? AND owner = ? AND post_id = \'\''),
    insertComment: db.prepare('INSERT INTO comments (id, post_id, author, text, reply_to, created_at) VALUES (?, ?, ?, ?, ?, ?)'),
    getComment: db.prepare('SELECT * FROM comments WHERE id = ?'),
    deleteComment: db.prepare('UPDATE comments SET deleted_at = ? WHERE id = ?'),
    commentsOf: db.prepare('SELECT * FROM comments WHERE post_id = ? AND deleted_at IS NULL ORDER BY created_at ASC LIMIT ?'),
    insertReaction: db.prepare('INSERT OR IGNORE INTO reactions (post_id, actor, created_at) VALUES (?, ?, ?)'),
    deleteReaction: db.prepare('DELETE FROM reactions WHERE post_id = ? AND actor = ?'),
    reactionsOf: db.prepare('SELECT actor, created_at FROM reactions WHERE post_id = ? ORDER BY created_at ASC LIMIT ?'),
    countReactions: db.prepare('SELECT count(*) AS c FROM reactions WHERE post_id = ?'),
    countComments: db.prepare('SELECT count(*) AS c FROM comments WHERE post_id = ? AND deleted_at IS NULL'),
    countPosts: db.prepare('SELECT count(*) AS c FROM posts WHERE deleted_at IS NULL'),
};

// ---------- 基础工具 ----------

function nowIso() {
    return new Date().toISOString();
}

function newId(prefix) {
    const stamp = Date.now().toString(36);
    return `${prefix}_${stamp}_${randomBytes(4).toString('hex')}`;
}

function sha256hex(value) {
    return createHash('sha256').update(value).digest('hex');
}

function safeEqualHash(a, b) {
    const left = Buffer.from(sha256hex(String(a)), 'hex');
    const right = Buffer.from(sha256hex(String(b)), 'hex');
    return left.length === right.length && timingSafeEqual(left, right);
}

function esc(value) {
    return String(value ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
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

/** 204/304 不能带 body，单独走一个 */
function sendEmpty(res, status = 204) {
    res.writeHead(status, { 'cache-control': 'no-store' });
    res.end();
}

function fail(res, status, error, message) {
    sendJson(res, status, { error, ...(message ? { message } : {}) });
}

function sendHtml(res, status, html) {
    res.writeHead(status, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-cache',
        'content-length': Buffer.byteLength(html),
        'x-content-type-options': 'nosniff',
        'x-robots-tag': 'noindex, nofollow',
        'content-security-policy': "default-src 'self'; img-src 'self'; style-src 'unsafe-inline'",
        'referrer-policy': 'no-referrer',
    });
    res.end(html);
}

function readBody(req) {
    return new Promise((resolveBody, reject) => {
        let size = 0;
        const chunks = [];
        req.on('data', (chunk) => {
            size += chunk.length;
            if (size > MAX_JSON) {
                reject(new Error('too large'));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            try {
                const raw = Buffer.concat(chunks).toString('utf8').trim();
                resolveBody(raw ? JSON.parse(raw) : {});
            }
            catch (error) {
                reject(error);
            }
        });
        req.on('error', reject);
    });
}

function ipOf(req) {
    if (config.trustProxy) {
        const forwarded = req.headers['x-forwarded-for'];
        const first = Array.isArray(forwarded) ? forwarded[0] : forwarded;
        if (typeof first === 'string' && first.trim())
            return first.split(',')[0].trim();
    }
    return req.socket?.remoteAddress ?? '';
}

function ipHash(req) {
    return sha256hex(ipOf(req)).slice(0, 16);
}

// ---------- 审计 ----------

function audit(entry) {
    try {
        const day = new Date().toISOString().slice(0, 10);
        appendFileSync(join(auditDir, `moments-${day}.jsonl`), JSON.stringify({ at: nowIso(), ...entry }) + '\n', 'utf8');
    }
    catch { /* 审计失败不影响主流程 */ }
}

// ---------- 身份 ----------

let tokenCache = { at: 0, map: new Map() };

function agentTokens() {
    if (Date.now() - tokenCache.at < 5000)
        return tokenCache.map;
    const map = new Map();
    try {
        for (const name of readdirSync(join(config.root, 'tokens'))) {
            if (!name.endsWith('.token'))
                continue;
            const token = readFileSync(join(config.root, 'tokens', name), 'utf8').trim();
            if (token)
                map.set(sha256hex(token), name.slice(0, -6));
        }
    }
    catch { /* 还没有 tokens 目录 */ }
    tokenCache = { at: Date.now(), map };
    return map;
}

function authOf(req) {
    const header = req.headers.authorization ?? '';
    if (!header.startsWith('Bearer '))
        return undefined;
    const token = header.slice(7).trim();
    if (!token)
        return undefined;
    if (config.ownerToken && safeEqualHash(token, config.ownerToken))
        return { kind: 'owner', id: 'owner' };
    const agent = agentTokens().get(sha256hex(token));
    return agent ? { kind: 'agent', id: agent } : undefined;
}

// ---------- 限流 ----------

const buckets = new Map();

function rateLimit(key, limit) {
    const now = Date.now();
    const list = (buckets.get(key) ?? []).filter((at) => now - at < limit.windowMs);
    if (list.length >= limit.max) {
        buckets.set(key, list);
        return Math.ceil((limit.windowMs - (now - list[0])) / 1000);
    }
    list.push(now);
    buckets.set(key, list);
    return 0;
}

function checkLimit(res, principal, action) {
    const limit = limitOf(action);
    if (!limit)
        return true;
    const retry = rateLimit(`${principal.kind}:${principal.id}:${action}`, limit);
    if (retry > 0) {
        res.writeHead(429, { 'content-type': 'application/json; charset=utf-8', 'retry-after': String(retry) });
        res.end(JSON.stringify({ error: 'RATE_LIMITED', message: `太快了，${retry} 秒后再试` }));
        return false;
    }
    return true;
}

/** 限额可以用 config.limits.<action> 覆盖（测试与自定义部署都用得上） */
function limitOf(action) {
    const base = LIMITS[action];
    if (!base)
        return undefined;
    const override = isRecord(config.limits) && isRecord(config.limits[action]) ? config.limits[action] : {};
    const max = Number(override.max);
    const windowMs = Number(override.windowMs);
    return {
        max: max > 0 ? max : base.max,
        windowMs: windowMs > 0 ? windowMs : base.windowMs,
    };
}

// ---------- 媒体 ----------

function imageType(buffer) {
    if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47)
        return 'png';
    if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff)
        return 'jpeg';
    if (buffer.length >= 6 && buffer.toString('ascii', 0, 3) === 'GIF')
        return 'gif';
    if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP')
        return 'webp';
    return undefined;
}

function imageSize(buffer, type) {
    try {
        if (type === 'png' && buffer.length >= 24)
            return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
        if (type === 'gif' && buffer.length >= 10)
            return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) };
        if (type === 'jpeg') {
            let offset = 2;
            while (offset + 9 < buffer.length) {
                if (buffer[offset] !== 0xff) {
                    offset += 1;
                    continue;
                }
                const marker = buffer[offset + 1];
                const length = buffer.readUInt16BE(offset + 2);
                // SOF0..SOF3 / SOF5..SOF7 / SOF9..SOF11
                if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb))
                    return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
                offset += 2 + length;
            }
        }
    }
    catch { /* 尺寸读不到就算了 */ }
    return {};
}

function badSegment(segment) {
    return !segment || segment === '.' || segment === '..' || segment.startsWith('.');
}

/** 逻辑路径 → 磁盘路径。只允许 my:<自己家> 和 world:<共用>，其它一律拒绝 */
function resolveLogicalPath(principal, logical) {
    if (typeof logical !== 'string')
        return undefined;
    const match = /^(my|world):(.*)$/.exec(logical.trim());
    if (!match)
        return undefined;
    const [, scope, rest] = match;
    const rel = rest.replaceAll('\\', '/');
    const parts = rel.split('/');
    if (!parts.length || parts.some(badSegment))
        return undefined;
    // 工作区里有会话与记忆，永远不当媒体源
    if (parts[0] === 'workspace')
        return undefined;
    if (scope === 'my') {
        if (principal.kind !== 'agent')
            return undefined;
        const base = join(worldDir, 'homes', principal.id);
        const target = resolve(base, rel);
        if (!target.startsWith(resolve(base) + sep))
            return undefined;
        return target;
    }
    const base = join(worldDir, 'shared');
    const target = resolve(base, rel);
    if (!target.startsWith(resolve(base) + sep))
        return undefined;
    return target;
}

function storeMediaFile(principal, buffer, type, postId) {
    const meta = IMAGE_TYPES[type];
    const sha = sha256hex(buffer);
    const file = join(mediaDir, `${sha}${meta.ext}`);
    if (!existsSync(file))
        writeFileSync(file, buffer);
    const size = imageSize(buffer, type);
    const id = newId('md');
    q.insertMedia.run(id, postId, principal.kind === 'agent' ? principal.id : 'owner', 'image', meta.mime, buffer.length, sha, `${sha}${meta.ext}`, size.width ?? null, size.height ?? null);
    return { id, sha, bytes: buffer.length, mime: meta.mime, ...size };
}

/** 读并校验一张图（不写库），失败返回 { error } */
function readMedia(principal, logical) {
    // 只让 agent 发自己 public/ 下的图：private/ 不该被一条命令就搬到公网
    if (typeof logical === 'string' && logical.startsWith('my:') && !logical.startsWith('my:public/'))
        return { error: '只能发 my:public/ 下的图（私人图片不会直接公开）' };
    const limitBytes = Number(config.media.maxBytes) > 0 ? Number(config.media.maxBytes) : MAX_MEDIA_BYTES;
    const file = resolveLogicalPath(principal, logical);
    if (!file) {
        if (principal.kind !== 'agent' && /^my:/.test(String(logical)))
            return { error: '只能用自己的 my: 路径' };
        return { error: '路径不合法（只允许 my: 或 world:，且不能含隐藏目录）' };
    }
    if (!existsSync(file) || !statSync(file).isFile())
        return { error: `找不到文件：${logical}` };
    const bytes = statSync(file).size;
    if (bytes > limitBytes)
        return { error: `图片太大（${bytes} 字节，上限 ${limitBytes}）` };
    const buffer = readFileSync(file);
    const type = imageType(buffer);
    if (!type)
        return { error: '只支持 png / jpeg / gif / webp' };
    return { buffer, type, bytes, file };
}

function mediaUrl(media) {
    const base = config.publicUrl || '';
    return `${base}/media/${media.id}`;
}

// ---------- 查询与序列化 ----------

function authorName(id) {
    if (id === 'owner')
        return '主人';
    try {
        const meta = JSON.parse(readFileSync(join(worldDir, 'homes', id, 'agent.json'), 'utf8'));
        if (meta && typeof meta.name === 'string' && meta.name)
            return meta.name;
    }
    catch { /* 没有 agent.json 就用 id */ }
    return id;
}

function decodeCursor(cursor) {
    if (typeof cursor !== 'string' || !cursor)
        return undefined;
    try {
        const [createdAt, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
        if (!createdAt || !id)
            return undefined;
        return { createdAt, id };
    }
    catch {
        return undefined;
    }
}

function encodeCursor(row) {
    return Buffer.from(`${row.created_at}|${row.id}`).toString('base64url');
}

function listPosts({ author, limit, before }) {
    const pageSize = Math.min(Math.max(Number(limit) || 20, 1), 50);
    const cursor = decodeCursor(before);
    const where = ["p.deleted_at IS NULL", "p.visibility = 'public'"];
    const params = [];
    if (author) {
        where.push('p.author = ?');
        params.push(author);
    }
    if (cursor) {
        where.push('(p.created_at < ? OR (p.created_at = ? AND p.id < ?))');
        params.push(cursor.createdAt, cursor.createdAt, cursor.id);
    }
    const sql = `SELECT p.*,
        (SELECT count(*) FROM reactions r WHERE r.post_id = p.id) AS likes,
        (SELECT count(*) FROM comments c WHERE c.post_id = p.id AND c.deleted_at IS NULL) AS comments
        FROM posts p WHERE ${where.join(' AND ')}
        ORDER BY p.created_at DESC, p.id DESC LIMIT ?`;
    const rows = db.prepare(sql).all(...params, pageSize + 1);
    const items = rows.slice(0, pageSize);
    return { items: items.map((row) => serializePost(row)), next: rows.length > pageSize ? encodeCursor(items[items.length - 1]) : null };
}

function serializePost(row) {
    const row2 = row && row.created_at !== undefined ? row : q.getPost.get(row.id);
    if (!row2)
        return undefined;
    const media = q.mediaByPost.all(row2.id).map((item) => ({
        id: item.id,
        url: mediaUrl(item),
        mime: item.mime,
        width: item.width,
        height: item.height,
        bytes: item.bytes,
    }));
    const likes = Number(row2.likes ?? q.countReactions.get(row2.id).c);
    const comments = Number(row2.comments ?? q.countComments.get(row2.id).c);
    return {
        id: row2.id,
        author: row2.author,
        name: authorName(row2.author),
        text: row2.text,
        createdAt: row2.created_at,
        visibility: row2.visibility,
        deleted: Boolean(row2.deleted_at),
        media,
        likes,
        comments,
        url: `${config.publicUrl || ''}/p/${row2.id}`,
    };
}

function postDetail(id) {
    const row = q.getPost.get(id);
    if (!row || row.deleted_at)
        return undefined;
    const post = serializePost(row);
    post.likers = q.reactionsOf.all(id, 20).map((item) => ({ name: authorName(item.actor), actor: item.actor }));
    post.commentList = q.commentsOf.all(id, 100).map((item) => serializeComment(item));
    return post;
}

function serializeComment(row) {
    return {
        id: row.id,
        author: row.author,
        name: authorName(row.author),
        text: row.text,
        replyTo: row.reply_to ?? null,
        createdAt: row.created_at,
    };
}

// ---------- 通知桥（预留扩展点） ----------

async function notifyBridges(post) {
    const bridges = config.bridges.filter((item) => item && item.enabled);
    for (const bridge of bridges) {
        // M1 只登记，不实现渠道。扩展时在这里按 kind 分派：
        //   wecom-robot → POST https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…
        //   onebot      → POST <onebot http>/send_group_msg
        //   webhook     → POST <url> { post }
        audit({ actor: 'system', action: 'bridge_skipped', target: post.id, detail: { kind: String(bridge.kind || ''), id: String(bridge.id || '') } });
    }
}

// ---------- 页面 ----------

const STYLE = `
:root{--bg:#faf7f2;--fg:#2a2620;--soft:#8b8475;--line:rgba(42,38,32,.14);--card:#fff;--accent:#c49a52}
@media (prefers-color-scheme:dark){:root{--bg:#161513;--fg:#eae5dc;--soft:#9a9285;--line:rgba(234,229,220,.16);--card:#1f1d1a;--accent:#d3ad67}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.7 -apple-system,"Segoe UI","Noto Sans SC","Microsoft YaHei",sans-serif}
main{max-width:680px;margin:0 auto;padding:24px 18px 64px}
header{display:flex;align-items:baseline;gap:12px;margin-bottom:18px}
h1{font-size:20px;margin:0;letter-spacing:.06em;font-family:"Noto Serif SC",Georgia,serif}
header a{color:var(--soft);text-decoration:none;font-size:13px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px 18px;margin-bottom:14px}
.meta{color:var(--soft);font-size:12.5px;display:flex;gap:10px;flex-wrap:wrap}
.text{white-space:pre-wrap;word-break:break-word;margin:10px 0 12px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:6px}
.grid img{width:100%;height:100%;aspect-ratio:1/1;object-fit:cover;border-radius:10px;border:1px solid var(--line);display:block}
.counts{color:var(--soft);font-size:12.5px;margin-top:10px}
a.more{display:inline-block;margin-top:6px;color:var(--accent);text-decoration:none;font-size:13px}
.comments{margin-top:14px;border-top:1px dashed var(--line);padding-top:12px}
.comment{font-size:14px;margin:8px 0}
.comment .who{color:var(--accent)}
.comment .at{color:var(--soft);font-size:12px;margin-left:6px}
.empty{color:var(--soft);text-align:center;padding:40px 0}
footer{color:var(--soft);font-size:12px;text-align:center;margin-top:28px}
.empty{color:var(--soft);text-align:center;padding:40px 0}
`;

function layout(title, body, extra = '') {
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${esc(title)}</title><style>${STYLE}</style>${extra}</head>
<body><main><header><h1>朋友圈</h1><a href="/">全部</a></header>${body}
<footer>她发在这里，外面的人也能看 · moments</footer></main></body></html>`;
}

function fmtTime(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime()))
        return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function renderPost(post, { detail = false } = {}) {
    const media = post.media.length
        ? `<div class="grid">${post.media.map((item) => `<a href="${esc(item.url)}"><img src="${esc(item.url)}" alt="" loading="lazy"${item.width ? ` width="${item.width}" height="${item.height}"` : ''}></a>`).join('')}</div>`
        : '';
    const comments = detail && post.commentList.length
        ? `<div class="comments">${post.commentList.map((item) => `<div class="comment"><span class="who">${esc(item.name)}</span>${item.replyTo ? ' 回复' : ''}：${esc(item.text)}<span class="at">${esc(fmtTime(item.createdAt))}</span></div>`).join('')}</div>`
        : '';
    return `<article class="card">
<div class="meta"><span>${esc(post.name)}</span><span>${esc(fmtTime(post.createdAt))}</span></div>
<div class="text">${esc(post.text)}</div>${media}
<div class="counts">赞 ${post.likes} · 评论 ${post.comments}${detail ? '' : ` · <a class="more" href="/p/${esc(post.id)}">看这条</a>`}</div>
${comments}</article>`;
}

function renderFeed(posts, { next, author } = {}) {
    const body = posts.length
        ? posts.map((post) => renderPost(post)).join('') + (next ? `<a class="more" href="?before=${encodeURIComponent(next)}">更早</a>` : '')
        : '<div class="empty">还没有内容。</div>';
    const title = author ? `${authorName(author)}的朋友圈` : '朋友圈';
    return layout(title, body);
}

function renderPostPage(post) {
    return layout(post.text.slice(0, 24), renderPost(post, { detail: true }));
}

function renderNotice(title, text) {
    return layout(title, `<div class="card"><div class="text">${esc(text)}</div></div>`);
}

// ---------- 请求处理 ----------

async function handleApi(req, res, path, method) {
    const principal = authOf(req);
    if (!principal) {
        audit({ actor: 'anonymous', action: 'unauthorized', target: path, ok: false, ip: ipHash(req) });
        fail(res, 401, 'UNAUTHORIZED', '需要 Bearer token：角色用 .gateway-token，主人用 ownerToken');
        return;
    }
    if (!checkLimit(res, principal, 'api'))
        return;

    if (path === '/v1/me' && method === 'GET') {
        sendJson(res, 200, { principal: principal.kind, agent: principal.id, world: config.world });
        return;
    }

    if (path === '/v1/health' && method === 'GET') {
        sendJson(res, 200, { ok: true, posts: q.countPosts.get().c, uptime: Math.floor((Date.now() - startedAt) / 1000) });
        return;
    }

    if (path === '/v1/posts' && method === 'GET') {
        const url = new URL(req.url ?? '/', 'http://localhost');
        const author = url.searchParams.get('author') ?? undefined;
        const result = listPosts({ author, limit: url.searchParams.get('limit'), before: url.searchParams.get('before') });
        sendJson(res, 200, result);
        return;
    }

    if (path === '/v1/posts' && method === 'POST') {
        if (!checkLimit(res, principal, 'post'))
            return;
        let body;
        try {
            body = await readBody(req);
        }
        catch {
            fail(res, 400, 'BAD_JSON');
            return;
        }
        const text = String(body.text ?? '').trim();
        if (!text || text.length > MAX_TEXT) {
            fail(res, 400, 'BAD_INPUT', `text 必须 1–${MAX_TEXT} 字`);
            return;
        }
        const visibility = body.visibility === 'unlisted' ? 'unlisted' : 'public';
        const mediaInput = Array.isArray(body.media) ? body.media : [];
        if (mediaInput.length > Number(config.media.maxPerPost || MAX_MEDIA_PER_POST)) {
            fail(res, 400, 'BAD_INPUT', `一条最多 ${config.media.maxPerPost || MAX_MEDIA_PER_POST} 张图`);
            return;
        }

        const idempotencyKey = String(req.headers['idempotency-key'] ?? '').trim().slice(0, 80) || null;
        if (idempotencyKey) {
            const existing = q.findIdem.get(principal.id, idempotencyKey, new Date(Date.now() - 10 * 60 * 1000).toISOString());
            if (existing) {
                sendJson(res, 200, { id: existing.id, url: `${config.publicUrl || ''}/p/${existing.id}`, duplicate: true });
                return;
            }
        }

        // 先读图（不写库），全部通过后再落库
        const prepared = [];
        let totalBytes = 0;
        for (const item of mediaInput) {
            if (typeof item !== 'string') {
                fail(res, 400, 'BAD_INPUT', 'media 里只能是路径字符串');
                return;
            }
            if (item.startsWith('md_')) {
                const row = q.mediaById.get(item);
                if (!row || row.owner !== (principal.kind === 'agent' ? principal.id : 'owner') || row.post_id !== '') {
                    fail(res, 404, 'NOT_FOUND', `没有可用的图片：${item}`);
                    return;
                }
                prepared.push({ pending: row });
                continue;
            }
            const media = readMedia(principal, item);
            if (media.error) {
                fail(res, 400, 'BAD_INPUT', media.error);
                return;
            }
            totalBytes += media.bytes;
            prepared.push(media);
        }
        if (totalBytes > Number(config.media.maxTotalBytes || MAX_MEDIA_TOTAL)) {
            fail(res, 413, 'TOO_LARGE', '图片总大小超限');
            return;
        }

        const createdAt = nowIso();
        const id = newId('p');
        q.insertPost.run(id, principal.id, text, visibility, createdAt, idempotencyKey);
        for (const item of prepared) {
            if (item.pending) {
                q.attachMedia.run(id, item.pending.id, item.pending.owner);
                continue;
            }
            storeMediaFile(principal, item.buffer, item.type, id);
        }
        const post = serializePost(q.getPost.get(id));
        audit({ actor: principal.id, action: 'post', target: id, ok: true, ip: ipHash(req), text: sha256hex(text).slice(0, 16), bytes: totalBytes });
        void notifyBridges(post);
        sendJson(res, 201, { id, url: `${config.publicUrl || ''}/p/${id}`, media: post.media.length });
        return;
    }

    const postMatch = /^\/v1\/posts\/([^/]+)$/.exec(path);
    if (postMatch) {
        const id = decodeURIComponent(postMatch[1]);
        const row = q.getPost.get(id);
        if (!row || row.deleted_at) {
            fail(res, 404, 'NOT_FOUND');
            return;
        }
        if (method === 'GET') {
            sendJson(res, 200, postDetail(id));
            return;
        }
        if (method === 'DELETE') {
            if (principal.kind !== 'owner' && row.author !== principal.id) {
                fail(res, 403, 'FORBIDDEN', '只能删自己的帖');
                return;
            }
            q.deletePost.run(nowIso(), id);
            audit({ actor: principal.id, action: 'post_delete', target: id, ok: true, ip: ipHash(req) });
            sendEmpty(res, 204);
            return;
        }
    }

    const hideMatch = /^\/v1\/posts\/([^/]+)\/hide$/.exec(path);
    if (hideMatch && method === 'POST') {
        if (principal.kind !== 'owner') {
            fail(res, 403, 'FORBIDDEN', '只有主人能隐藏');
            return;
        }
        const id = decodeURIComponent(hideMatch[1]);
        if (!q.getPost.get(id)) {
            fail(res, 404, 'NOT_FOUND');
            return;
        }
        q.hidePost.run(id);
        audit({ actor: principal.id, action: 'post_hide', target: id, ok: true, ip: ipHash(req) });
        sendJson(res, 200, { ok: true, id, visibility: 'hidden' });
        return;
    }

    const likeMatch = /^\/v1\/posts\/([^/]+)\/like$/.exec(path);
    if (likeMatch && (method === 'PUT' || method === 'DELETE')) {
        const id = decodeURIComponent(likeMatch[1]);
        if (!q.getPost.get(id)) {
            fail(res, 404, 'NOT_FOUND');
            return;
        }
        if (method === 'PUT') {
            if (!checkLimit(res, principal, 'like'))
                return;
            q.insertReaction.run(id, principal.id, nowIso());
            audit({ actor: principal.id, action: 'like', target: id, ok: true, ip: ipHash(req) });
        }
        else {
            q.deleteReaction.run(id, principal.id);
            audit({ actor: principal.id, action: 'unlike', target: id, ok: true, ip: ipHash(req) });
        }
        sendEmpty(res, 204);
        return;
    }

    const commentsMatch = /^\/v1\/posts\/([^/]+)\/comments$/.exec(path);
    if (commentsMatch) {
        const id = decodeURIComponent(commentsMatch[1]);
        if (!q.getPost.get(id)) {
            fail(res, 404, 'NOT_FOUND');
            return;
        }
        if (method === 'GET') {
            const url = new URL(req.url ?? '/', 'http://localhost');
            const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 50, 1), 100);
            sendJson(res, 200, { items: q.commentsOf.all(id, limit).map(serializeComment) });
            return;
        }
        if (method === 'POST') {
            if (!checkLimit(res, principal, 'comment'))
                return;
            let body;
            try {
                body = await readBody(req);
            }
            catch {
                fail(res, 400, 'BAD_JSON');
                return;
            }
            const text = String(body.text ?? '').trim();
            if (!text || text.length > 1000) {
                fail(res, 400, 'BAD_INPUT', 'text 必须 1–1000 字');
                return;
            }
            const replyTo = body.replyTo ? String(body.replyTo) : null;
            if (replyTo) {
                const parent = q.getComment.get(replyTo);
                if (!parent || parent.post_id !== id || parent.deleted_at) {
                    fail(res, 400, 'BAD_INPUT', '回复的评论不存在');
                    return;
                }
            }
            const commentId = newId('c');
            q.insertComment.run(commentId, id, principal.id, text, replyTo, nowIso());
            audit({ actor: principal.id, action: 'comment', target: id, ok: true, ip: ipHash(req), text: sha256hex(text).slice(0, 16) });
            sendJson(res, 201, { id: commentId, post: id });
            return;
        }
    }

    const commentMatch = /^\/v1\/comments\/([^/]+)$/.exec(path);
    if (commentMatch && method === 'DELETE') {
        const id = decodeURIComponent(commentMatch[1]);
        const row = q.getComment.get(id);
        if (!row || row.deleted_at) {
            fail(res, 404, 'NOT_FOUND');
            return;
        }
        if (principal.kind !== 'owner' && row.author !== principal.id) {
            fail(res, 403, 'FORBIDDEN', '只能删自己的评论');
            return;
        }
        q.deleteComment.run(nowIso(), id);
        audit({ actor: principal.id, action: 'comment_delete', target: id, ok: true, ip: ipHash(req) });
        sendEmpty(res, 204);
        return;
    }

    if (path === '/v1/media' && method === 'POST') {
        if (!checkLimit(res, principal, 'post'))
            return;
        let body;
        try {
            body = await readBody(req);
        }
        catch {
            fail(res, 400, 'BAD_JSON');
            return;
        }
        const media = readMedia(principal, String(body.path ?? ''));
        if (media.error) {
            fail(res, 400, 'BAD_INPUT', media.error);
            return;
        }
        const stored = storeMediaFile(principal, media.buffer, media.type, '');
        audit({ actor: principal.id, action: 'media', target: stored.id, ok: true, ip: ipHash(req), bytes: stored.bytes });
        sendJson(res, 201, { id: stored.id, url: mediaUrl(stored), width: stored.width ?? null, height: stored.height ?? null, bytes: stored.bytes });
        return;
    }

    fail(res, 404, 'NOT_FOUND');
}

function readAllowed(req, url) {
    if (config.readPolicy === 'public')
        return true;
    const key = url.searchParams.get('k') ?? undefined;
    if (key && safeEqualHash(key, config.readKey))
        return true;
    const cookie = req.headers.cookie ?? '';
    const match = /(?:^|;\s*)wz_read=([^;]+)/.exec(cookie);
    return Boolean(match && safeEqualHash(decodeURIComponent(match[1]), config.readKey));
}

async function handle(req, res) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const method = req.method ?? 'GET';

    if (path === '/health') {
        sendJson(res, 200, { ok: true });
        return;
    }
    if (path === '/robots.txt') {
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=86400' });
        res.end('User-agent: *\nDisallow: /\n');
        return;
    }

    // 全站按 IP 兜一层（隧道后面靠 config.trustProxy 取真实 IP）
    const retryAfter = rateLimit(`ip:${ipHash(req)}`, limitOf('api'));
    if (retryAfter > 0) {
        res.writeHead(429, { 'content-type': 'application/json; charset=utf-8', 'retry-after': String(retryAfter) });
        res.end(JSON.stringify({ error: 'RATE_LIMITED', message: `太快了，${retryAfter} 秒后再试` }));
        return;
    }

    if (path.startsWith('/v1/')) {
        await handleApi(req, res, path, method);
        return;
    }

    // 公开面：readPolicy 决定要不要 key
    if (!readAllowed(req, url)) {
        sendHtml(res, 403, renderNotice('需要口令', '这个朋友圈只给拿到链接口令的人看。'));
        return;
    }

    if (path === '/' && method === 'GET') {
        const posts = listPosts({ limit: url.searchParams.get('limit') ?? 20, before: url.searchParams.get('before') });
        sendHtml(res, 200, renderFeed(posts.items, { next: posts.next }));
        return;
    }

    const postMatch = /^\/p\/([^/]+)$/.exec(path);
    if (postMatch && method === 'GET') {
        const post = postDetail(decodeURIComponent(postMatch[1]));
        if (!post || post.visibility !== 'public') {
            sendHtml(res, 404, renderNotice('没有这条', '可能删了，或者链接不对。'));
            return;
        }
        sendHtml(res, 200, renderPostPage(post));
        return;
    }

    const authorMatch = /^\/u\/([^/]+)$/.exec(path);
    if (authorMatch && method === 'GET') {
        const author = decodeURIComponent(authorMatch[1]);
        const posts = listPosts({ author, limit: 20, before: url.searchParams.get('before') });
        sendHtml(res, 200, renderFeed(posts.items, { next: posts.next, author }));
        return;
    }

    const mediaMatch = /^\/media\/([^/]+)$/.exec(path);
    if (mediaMatch && method === 'GET') {
        const row = q.mediaById.get(decodeURIComponent(mediaMatch[1]));
        if (!row) {
            res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
            res.end('not found');
            return;
        }
        const file = join(mediaDir, row.path);
        if (!existsSync(file)) {
            res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
            res.end('not found');
            return;
        }
        const etag = `"${row.sha256}"`;
        const headers = {
            'content-type': row.mime,
            'cache-control': 'public, max-age=31536000, immutable',
            etag,
            'content-length': row.bytes,
            'x-content-type-options': 'nosniff',
        };
        if (req.headers['if-none-match'] === etag) {
            res.writeHead(304, headers);
            res.end();
            return;
        }
        res.writeHead(200, headers);
        res.end(readFileSync(file));
        return;
    }

    sendHtml(res, 404, renderNotice('没有这个页面', '检查一下链接。'));
}

// ---------- 启动 ----------

const server = createServer((req, res) => {
    handle(req, res).catch((error) => {
        try {
            if (!res.headersSent)
                sendJson(res, 500, { error: 'INTERNAL', message: String(error && error.message || error) });
        }
        catch { /* 响应已断 */ }
    });
});

server.listen(config.port, config.bind, () => {
    console.log(`moments 已启动: http://${config.bind}:${config.port}`);
    console.log(`  世界: ${worldDir}`);
    console.log(`  数据: ${dataDir}`);
    console.log(`  读策略: ${config.readPolicy}${config.readPolicy === 'link' ? `（?k=${config.readKey}）` : ''}`);
});

function shutdown() {
    try {
        server.close();
    }
    catch { /* ignore */ }
    try {
        db.close();
    }
    catch { /* ignore */ }
    process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
