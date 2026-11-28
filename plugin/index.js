/**
 * THE WORLD · Host 半边（v2 结构）
 *
 * 数据根：<DSH_HOME>/zawaluduo/worlds/<world>/
 *   world.json
 *   shared/{lore,room,album}
 *   homes/<agent>/{agent.json,persona.md,prompt.md,private,public,outbox,diary,space,.dsh,workspace}
 *
 * 接口（前缀 /dsh-zawaluduo）：
 *   GET    /health
 *   GET    /worlds
 *   GET    /world?world=
 *   GET    /agent?world=&agent=
 *   GET    /file?world=&scope=world|agent&agent=&path=
 *   PUT    /file?world=&scope=&agent=&path=          {"text":"…"}
 *   GET    /diary?world=&agent=&date=
 *   GET    /photo?world=&scope=&agent=&path=
 *   POST   /posts?world=&agent=                     {"text":"…"}
 *   DELETE /posts/<index>?world=&agent=
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { extname, join, resolve, sep, dirname } from 'node:path';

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

function configFile() {
    return join(homeDir(), 'zawaluduo.config.json');
}

function loadRootConfig() {
    const raw = readJson(configFile());
    if (!raw || typeof raw.root !== 'string' || !raw.root.trim())
        return undefined;
    const model = raw.model && typeof raw.model.provider === 'string' && typeof raw.model.model === 'string'
        ? { provider: raw.model.provider, model: raw.model.model, ...(typeof raw.model.reasoningEffort === 'string' ? { reasoningEffort: raw.model.reasoningEffort } : {}) }
        : undefined;
    return {
        root: resolve(raw.root.trim()),
        allowedRoots: Array.isArray(raw.allowedRoots) ? raw.allowedRoots.filter((p) => typeof p === 'string').map((p) => resolve(p)) : [],
        model,
    };
}

function saveRootConfig(config) {
    mkdirSync(join(configFile(), '..'), { recursive: true });
    writeFileSync(configFile(), JSON.stringify({ root: config.root, allowedRoots: config.allowedRoots, model: config.model }, null, 2) + '\n', 'utf8');
}

/** 世界根目录：必须由用户显式指定；环境变量可覆盖 */
function baseRoot() {
    const env = process.env.DSH_ZAWALUDUO_HOME?.trim();
    if (env)
        return resolve(env);
    const config = loadRootConfig();
    return config ? config.root : undefined;
}

/** 目标是否在世界根目录（或用户显式允许的根）之内 */
function isAllowedPath(target) {
    const config = loadRootConfig();
    const roots = [config?.root, ...(config?.allowedRoots ?? [])].filter(Boolean);
    return roots.some((root) => target === root || target.startsWith(root + sep));
}

function worldsRoot() {
    const root = baseRoot();
    return root ? join(root, 'worlds') : undefined;
}

function worldDir(id) {
    return join(worldsRoot(), id);
}

function agentDir(world, agent) {
    return join(worldDir(world), 'homes', agent);
}

function validId(value) {
    return typeof value === 'string' && /^[\w.-]+$/.test(value) && value !== '.' && value !== '..';
}

function readJson(file) {
    try {
        return JSON.parse(readFileSync(file, 'utf8'));
    }
    catch {
        return undefined;
    }
}

/** 新建一个角色：家目录、token、工作区；DSH 工作区与会话由调用方补 */
function createAgentLayout(world, id, name, model) {
    const root = baseRoot();
    if (!root)
        throw new Error('世界根目录未配置');
    const home = agentDir(world, id);
    for (const dir of ['private', 'public/album', 'public/notes', 'public/guestbook', 'outbox', 'diary', 'space', '.dsh', 'workspace'])
        mkdirSync(join(home, dir), { recursive: true });
    const now = new Date().toISOString();
    if (!existsSync(join(home, 'agent.json')))
        writeFileSync(join(home, 'agent.json'), JSON.stringify({
            schemaVersion: 2, id, name: name || id, color: '#c9a227', role: 'resident', createdAt: now,
            ...(model ? { model } : {}),
        }, null, 2) + '\n');
    if (!existsSync(join(home, 'persona.md')))
        writeFileSync(join(home, 'persona.md'), `# ${name || id}\n\n（在这里写她是谁。）\n`);
    if (!existsSync(join(home, 'who.md')))
        writeFileSync(join(home, 'who.md'), `# ${name || id}\n\n名字：${name || id}\n称呼：\n一句话：\n`);
    const token = randomBytes(24).toString('hex');
    mkdirSync(join(root, 'tokens'), { recursive: true });
    writeFileSync(join(root, 'tokens', `${id}.token`), token + '\n', { mode: 0o600 });
    writeFileSync(join(home, '.gateway-token'), token + '\n', { mode: 0o600 });
    return { id, name: name || id, token, home, workspace: join(home, 'workspace') };
}

function listWorlds() {
    const root = worldsRoot();
    if (!root || !existsSync(root))
        return [];
    return readdirSync(root, { withFileTypes: true })
        .filter((e) => e.isDirectory() || e.isSymbolicLink())
        .map((e) => e.name)
        .filter(validId)
        .sort();
}

function listAgents(world) {
    const dir = join(worldDir(world), 'homes');
    if (!existsSync(dir))
        return [];
    return readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isDirectory() || e.isSymbolicLink())
        .map((e) => e.name)
        .filter(validId)
        .sort()
        .map((id) => {
            const meta = readJson(join(dir, id, 'agent.json')) ?? {};
            return { id, name: typeof meta.name === 'string' ? meta.name : id, color: typeof meta.color === 'string' ? meta.color : '#c9a227' };
        });
}

function worldMeta(world) {
    const meta = readJson(join(worldDir(world), 'world.json')) ?? {};
    return {
        id: world,
        name: typeof meta.name === 'string' ? meta.name : world,
        createdAt: meta.createdAt,
        state: meta.state === 'running' ? 'running' : 'stopped',
        stateAt: meta.stateAt,
    };
}

function setWorldState(world, state) {
    const file = join(worldDir(world), 'world.json');
    const meta = readJson(file) ?? {};
    writeFileSync(file, JSON.stringify({ ...meta, state, stateAt: new Date().toISOString() }, null, 2) + '\n', 'utf8');
}

/** 删角色：家目录移到 trash，token 删掉，可恢复 */
function removeAgentData(world, agent) {
    const root = baseRoot();
    const home = agentDir(world, agent);
    if (!root || !existsSync(home))
        return false;
    mkdirSync(join(root, 'trash'), { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    renameSync(home, join(root, 'trash', `${world}-${agent}-${stamp}`));
    const token = join(root, 'tokens', `${agent}.token`);
    if (existsSync(token))
        rmSync(token, { force: true });
    return true;
}

// ---------- 文件 ----------

function safeJoin(rootReal, relPath) {
    if (typeof relPath !== 'string' || !relPath || relPath.includes('\\') || relPath.includes('..'))
        return undefined;
    const target = resolve(join(rootReal, relPath));
    const base = resolve(rootReal);
    if (target !== base && !target.startsWith(base + sep))
        return undefined;
    return target;
}

function scopeRoot(world, scope, agent) {
    if (scope === 'world')
        return join(worldDir(world), 'shared');
    if (scope === 'agent' && validId(agent))
        return agentDir(world, agent);
    return undefined;
}

function listMarkdown(dir, prefix, depth, out, group, maxDepth = 2) {
    if (!existsSync(dir) || depth > maxDepth)
        return;
    let entries = [];
    try {
        entries = readdirSync(dir, { withFileTypes: true });
    }
    catch {
        return;
    }
    for (const entry of entries) {
        if (entry.name.startsWith('.'))
            continue;
        const full = join(dir, entry.name);
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
            listMarkdown(full, rel, depth + 1, out, group, maxDepth);
            continue;
        }
        if (!entry.isFile() || !entry.name.endsWith('.md'))
            continue;
        let bytes = 0;
        try {
            bytes = statSync(full).size;
        }
        catch { /* ignore */ }
        out.push({ path: rel, name: entry.name, group, bytes });
    }
}

function listAgentFiles(world, agent) {
    const dir = agentDir(world, agent);
    const out = [];
    for (const name of ['who.md', 'persona.md', 'prompt.md']) {
        const file = join(dir, name);
        if (existsSync(file)) {
            try {
                out.push({ path: name, name, group: 'identity', bytes: statSync(file).size });
            }
            catch { /* ignore */ }
        }
    }
    listMarkdown(join(dir, 'private'), 'private', 0, out, 'private');
    listMarkdown(join(dir, 'public', 'notes'), 'public/notes', 0, out, 'public');
    listMarkdown(join(dir, 'public', 'guestbook'), 'public/guestbook', 0, out, 'public');
    listMarkdown(join(dir, 'outbox'), 'outbox', 0, out, 'outbox');
    return out;
}

function readText(file) {
    try {
        return readFileSync(file, 'utf8');
    }
    catch {
        return undefined;
    }
}

function writeText(file, text) {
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

function fileList(world, scope, agent) {
    if (scope === 'world') {
        const out = [];
        listMarkdown(join(worldDir(world), 'shared', 'lore'), 'lore', 0, out, 'lore');
        listMarkdown(join(worldDir(world), 'shared', 'room'), 'room', 0, out, 'room', 0);
        return out;
    }
    return listAgentFiles(world, agent);
}

// ---------- 说说 ----------

function postsFile(world, agent) {
    return join(agentDir(world, agent), 'space', 'posts.jsonl');
}

function readPosts(world, agent) {
    const file = postsFile(world, agent);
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
    text.split('\n').forEach((line, index) => {
        const raw = line.trim();
        if (!raw)
            return;
        try {
            const item = JSON.parse(raw);
            const body = String(item.text ?? '').trim();
            if (body)
                out.push({ index, text: body, at: typeof item.at === 'string' ? item.at : '', source: typeof item.source === 'string' ? item.source : 'agent' });
        }
        catch { /* skip */ }
    });
    return out.slice(-MAX_POSTS).reverse();
}

function appendPost(world, agent, text, source) {
    const file = postsFile(world, agent);
    mkdirSync(join(agentDir(world, agent), 'space'), { recursive: true });
    const line = JSON.stringify({ text, at: new Date().toISOString(), source }) + '\n';
    writeFileSync(file, existsSync(file) ? readFileSync(file, 'utf8') + line : line, 'utf8');
}

function deletePost(world, agent, index) {
    const file = postsFile(world, agent);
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

// ---------- 日记 ----------

function listDiary(world, agent) {
    const dir = join(agentDir(world, agent), 'diary');
    if (!existsSync(dir))
        return [];
    const days = [];
    for (const name of readdirSync(dir)) {
        if (!name.endsWith('.md'))
            continue;
        const date = name.slice(0, -3);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
            continue;
        let text = '';
        try {
            text = readFileSync(join(dir, name), 'utf8');
        }
        catch { /* ignore */ }
        const excerpt = text.replace(/^#{1,6}\s+/gm, '').replace(/[*_`>#-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
        days.push({ date, bytes: Buffer.byteLength(text), excerpt });
    }
    return days.sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 120);
}

function readDiary(world, agent, date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
        return undefined;
    return readText(join(agentDir(world, agent), 'diary', `${date}.md`));
}

// ---------- 图片 ----------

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

function photoList(world, scope, agent) {
    const root = scope === 'agent'
        ? join(agentDir(world, agent), 'public', 'album')
        : join(worldDir(world), 'shared', 'room');
    if (!existsSync(root))
        return [];
    const base = resolve(root);
    return walkPhotos(base, MAX_PHOTOS).map((p) => ({
        name: p.name,
        size: p.size,
        rel: p.path.slice(base.length + 1).split(sep).join('/'),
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

function readBody(req) {
    return new Promise((resolveBody, reject) => {
        let size = 0;
        const chunks = [];
        req.on('data', (chunk) => {
            size += chunk.length;
            if (size > MAX_BODY) {
                reject(new Error('too large'));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            try {
                resolveBody(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
            }
            catch (error) {
                reject(error);
            }
        });
        req.on('error', reject);
    });
}

function servePhoto(req, res, world, scope, agent, relPath) {
    const root = scope === 'agent'
        ? join(agentDir(world, agent), 'public', 'album')
        : join(worldDir(world), 'shared', 'room');
    const target = safeJoin(resolve(root), relPath);
    if (!target || !IMAGE_EXT.has(extname(target).toLowerCase()) || !existsSync(target)) {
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

/** 建工作区 + 会话，并把会话挂进工作区；DSH 服务不在时返回空 */
async function createAgentSession(ctx, home, name, presetId = 'zawaluduo', model) {
    const workspacePath = join(home, 'workspace');
    mkdirSync(workspacePath, { recursive: true });
    const registry = ctx.get('workspaceRegistry');
    const sessions = ctx.get('sessionController');
    let record;
    if (registry?.create)
        record = await registry.create(workspacePath, name || 'agent');
    const workspaceId = record?.id ?? record;
    if (!sessions?.create)
        return { workspaceId };
    const session = await sessions.create({
        ...(workspaceId ? { workspaceId } : { cwd: workspacePath }),
        agentPreset: presetId,
    });
    const sessionId = session?.sessionId;
    // 模型：优先用这个角色自己的，其次用配置里的
    const wanted = model || loadRootConfig()?.model;
    if (sessionId && wanted && typeof sessions.selectModel === 'function') {
        try {
            await sessions.selectModel({ sessionId, ...wanted });
        }
        catch { /* 选不上就用默认 */ }
    }
    if (record && sessionId && typeof record.attachSession === 'function') {
        try {
            if (!Array.isArray(record.sessionIds) || !record.sessionIds.includes(sessionId))
                await record.attachSession(sessionId);
        }
        catch { /* 挂不上不影响会话本身 */ }
    }
    return { workspaceId, sessionId };
}

/** 和 dsh-llm 的 createUserMessage 等价：带 id、role、source、content，并冻结 */
function makeUserMessage(text) {
    const message = {
        id: randomBytes(16).toString('hex'),
        role: 'user',
        source: { kind: 'user' },
        content: [{ type: 'text', text }],
    };
    const freeze = (value) => {
        if (value && typeof value === 'object' && !Object.isFrozen(value)) {
            Object.freeze(value);
            for (const key of Object.keys(value))
                freeze(value[key]);
        }
        return value;
    };
    return freeze(structuredClone(message));
}

/** 唤醒一次：发消息并观察这个会话接下来 8 秒内的事件，把真相记下来 */
async function wakeAgent(ctx, sessionId, text, waitMs = 8000) {
    if (!sessionId)
        return { ok: false, error: 'no-session' };
    const sessions = ctx.get('sessionController');
    if (!sessions)
        return { ok: false, error: 'no-session-controller' };

    const events = [];
    let finish;
    const done = new Promise((resolve) => { finish = resolve; });
    const watch = waitMs > 0;
    const off = watch && typeof ctx.on === 'function'
        ? ctx.on('session/event', (session, event) => {
            if (!session || session.id !== sessionId)
                return;
            events.push(event && event.type);
            if (event && (event.type === 'turn/end' || event.type === 'error'))
                finish();
        })
        : undefined;

    let via;
    let error;
    try {
        const found = await sessions.resolveAgent(sessionId);
        const agent = found && !found.error ? found.agent : undefined;
        if (!agent || typeof agent.followup !== 'function') {
            error = 'agent-unavailable';
        }
        else {
            try {
                const cwd = await ctx.get('workingDirectory')?.ensure(agent, undefined);
                if (cwd)
                    installIdentitySection(agent, dirname(cwd));
            }
            catch { /* 注入失败不挡唤醒 */ }
            agent.followup(makeUserMessage(text));
            via = 'followup';
            if (watch) {
                const timer = setTimeout(() => finish(), Math.max(1000, waitMs));
                await done;
                clearTimeout(timer);
            }
        }
    }
    catch (thrown) {
        error = String(thrown && thrown.message || thrown);
    }
    finally {
        try {
            off?.();
        }
        catch { /* ignore */ }
    }

    const woke = watch ? events.some((type) => type === 'user/message' || type === 'turn/start') : (!error && via === 'followup');
    ctx.logger?.info?.(`dsh-zawaluduo: wake ${sessionId} via=${via || 'none'} events=${events.join(',') || 'none'}`);
    return {
        ok: woke,
        via,
        events: events.slice(0, 24),
        error: error || (woke ? undefined : 'no-events'),
    };
}

/** 人设分层（参考 dsh-world）：存 JSON，渲染成 persona.md */
const PERSONA_LAYERS = [
    { key: '名字', hint: '她叫什么。家的标题、记忆里她的署名都用它。', rows: 1 },
    { key: '她是谁', hint: '一句话：她是什么样的存在。', rows: 2 },
    { key: '性格', hint: '她的脾气、偏好和小习惯。', rows: 4 },
    { key: '说话方式', hint: '口吻、句子长短、会不会用表情。', rows: 3 },
    { key: '愿景', hint: '你希望她成为什么样子。', rows: 4 },
    { key: '补充', hint: '其他想让她知道的：底线、默契、约定。', rows: 3 },
];

function stripTitle(text) {
    return String(text || '').replace(/^#.*$/m, '').trim();
}

function readPersonaFields(world, agent, meta) {
    const home = agentDir(world, agent);
    const jsonFile = join(home, 'persona.json');
    if (existsSync(jsonFile)) {
        try {
            const parsed = JSON.parse(readFileSync(jsonFile, 'utf8'));
            const fields = {};
            for (const layer of PERSONA_LAYERS)
                fields[layer.key] = String(parsed[layer.key] ?? '');
            return fields;
        }
        catch { /* 落到迁移 */ }
    }
    // 迁移：从 who.md / persona.md 猜
    const who = stripTitle(readText(join(home, 'who.md')));
    const persona = stripTitle(readText(join(home, 'persona.md')));
    const fields = { 名字: meta.name || agent, 她是谁: '', 性格: '', 说话方式: '', 愿景: '', 补充: '' };
    for (const line of who.split('\n')) {
        const match = line.trim().match(/^(名字|称呼|一句话)[:：]\s*(.*)$/);
        if (!match)
            continue;
        if (match[1] === '名字' && match[2])
            fields.名字 = match[2];
        if (match[1] === '一句话')
            fields.她是谁 = match[2];
    }
    if (!fields.她是谁) {
        const firstLine = who.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('名字：') && !l.startsWith('称呼：') && !l.startsWith('一句话：'));
        fields.她是谁 = firstLine || '';
    }
    if (persona && !persona.startsWith('（在这里写她是谁。）') && !persona.startsWith(`我是${meta.name}`))
        fields.补充 = persona;
    return fields;
}

function renderPersonaFields(fields) {
    const opening = (fields.名字 ? `我是${fields.名字}。` : '') + (fields.她是谁 || '');
    const parts = [opening];
    for (const key of ['性格', '说话方式', '愿景']) {
        if (fields[key])
            parts.push(`# ${key}\n${fields[key]}`);
    }
    if (fields.补充)
        parts.push(fields.补充);
    return parts.filter(Boolean).join('\n\n') + '\n';
}

function savePersonaFields(world, agent, meta, fields) {
    const home = agentDir(world, agent);
    const clean = {};
    for (const layer of PERSONA_LAYERS)
        clean[layer.key] = String(fields[layer.key] ?? '').slice(0, 8000);
    writeFileSync(join(home, 'persona.json'), JSON.stringify(clean, null, 2) + '\n', 'utf8');
    const text = renderPersonaFields(clean);
    writeFileSync(join(home, 'persona.md'), text, 'utf8');
    return { fields: clean, text };
}

const WAKE_TEXT = '你醒了。看看你自己的家：人设、房间、日记都在。先写一句今天想做的事，然后去做。';
/** 世界「开始」时用的唤醒词：睡醒那种，不是任务 */
const WAKE_START_TEXT = '你睡醒了。慢慢睁眼，屋里还是你睡着前的样子；今天想做什么，就去做点什么。';

const injectedSections = new Map();
/** sessionId → 'running' | 'idle'，用于控制台的启停按钮 */
const sessionStates = new Map();

function readTextSafe(file) {
    try {
        return readFileSync(file, 'utf8');
    }
    catch {
        return '';
    }
}

/** 把「她是谁 / 人设 / 世界」拼成系统提示的一段 */
function renderIdentity(home) {
    const parts = [];
    const who = readTextSafe(join(home, 'who.md')).trim();
    if (who)
        parts.push(`# 你是谁\n\n${who}`);
    const persona = readTextSafe(join(home, 'persona.md')).trim();
    if (persona)
        parts.push(`# 你的人设\n\n${persona}`);
    const prompt = readTextSafe(join(home, 'prompt.md')).trim();
    if (prompt)
        parts.push(`# 你眼里的世界\n\n${prompt}`);
    const worldRoot = dirname(dirname(home));
    const world = readTextSafe(join(worldRoot, 'shared', 'world.md')).trim();
    if (world)
        parts.push(`# 世界\n\n${world}`);
    const loreDir = join(worldRoot, 'shared', 'lore');
    if (existsSync(loreDir)) {
        try {
            const names = readdirSync(loreDir).filter((n) => n.endsWith('.md')).slice(0, 20);
            if (names.length)
                parts.push(`# 世界设定（可读 lore/ 下的文件）\n\n${names.map((n) => '- ' + n).join('\n')}`);
        }
        catch { /* ignore */ }
    }
    const text = parts.join('\n\n');
    return text.length > 16000 ? text.slice(0, 16000) + '\n\n（内容过长，已截断）' : text;
}

/** 给这个 agent 挂一次 section；身份、人设、世界每次请求都从文件重读 */
function installIdentitySection(agent, home) {
    if (!agent || !agent.ctx || !agent.ctx.systemPrompt || injectedSections.has(agent.id))
        return;
    try {
        const dispose = agent.ctx.systemPrompt.section({
            name: 'dsh-zawaluduo:identity',
            order: 50,
            interpolate: false,
            text: () => renderIdentity(home),
        });
        injectedSections.set(agent.id, dispose);
    }
    catch { /* 挂不上就只靠工具读，不影响会话 */ }
}

/** 会话是否真的存在，而且工作区就是这个角色的家 */
async function sessionStatus(ctx, home, meta) {
    const expected = resolve(join(home, 'workspace'));
    if (!meta || !meta.sessionId)
        return { id: null, valid: false, reason: 'missing' };
    try {
        const sessions = ctx.get('sessionController');
        const found = await sessions.resolveAgent(meta.sessionId);
        const agent = found && !found.error ? found.agent : undefined;
        if (!agent)
            return { id: meta.sessionId, valid: false, reason: (found && found.error && found.error.code) || 'unresolved' };
        let cwd;
        try {
            cwd = await ctx.get('workingDirectory').ensure(agent, undefined);
        }
        catch {
            cwd = undefined;
        }
        const valid = Boolean(cwd) && resolve(cwd) === expected;
        let attached = undefined;
        try {
            const registry = ctx.get('workspaceRegistry');
            const record = registry?.create ? await registry.create(join(home, 'workspace'), (meta && meta.name) || 'agent') : undefined;
            if (record && Array.isArray(record.sessionIds)) {
                attached = record.sessionIds.includes(meta.sessionId);
                if (!attached && typeof record.attachSession === 'function') {
                    await record.attachSession(meta.sessionId);
                    attached = true;
                }
            }
        }
        catch { /* 修不好就报原状 */ }
        return {
            id: meta.sessionId,
            valid,
            attached,
            running: sessionStates.get(meta.sessionId) === 'running',
            workspace: cwd ?? null,
            expected,
            reason: valid ? undefined : (cwd ? 'workspace-mismatch' : 'no-cwd'),
        };
    }
    catch (error) {
        return { id: meta.sessionId, valid: false, reason: String(error.message || error) };
    }
}

export function apply(ctx) {
    // 跟踪会话运行状态，给控制台的启停按钮用
    try {
        ctx.on?.('session/event', (session, event) => {
            const id = session && session.id;
            if (!id || !event)
                return;
            if (event.type === 'turn/start' || event.type === 'step/start')
                sessionStates.set(id, 'running');
            else if (event.type === 'turn/end' || event.type === 'error')
                sessionStates.set(id, 'idle');
        });
    }
    catch { /* 事件不可用就不显示运行中 */ }
    ctx.inject(['webServer'], (injected) => {
        injected.webServer.register({
            kind: 'prefix',
            path: PREFIX,
            handler: async (req, res) => {
                try {
                const url = new URL(req.url ?? '/', 'http://localhost');
                const path = url.pathname.slice(PREFIX.length) || '/';
                const method = req.method ?? 'GET';
                const world = url.searchParams.get('world') ?? '';
                const agent = url.searchParams.get('agent') ?? '';
                const scope = url.searchParams.get('scope') ?? 'world';

                if (path === '/health') {
                    sendJson(res, 200, { ok: true, root: baseRoot() ?? null, worlds: listWorlds() });
                    return;
                }
                if (path === '/browse/mkdir' && method === 'POST') {
                    let body;
                    try {
                        body = await readBody(req);
                    }
                    catch {
                        sendJson(res, 400, { error: 'BAD_JSON' });
                        return;
                    }
                    const base = String(body.path ?? '').trim();
                    const name = String(body.name ?? '').trim();
                    if (!base || !name || !/^[^\\/:*?"<>|.][^\\/:*?"<>|]*$/.test(name) || name === '..' || name === '.') {
                        sendJson(res, 400, { error: 'BAD_NAME', message: '文件夹名不合法' });
                        return;
                    }
                    const target = join(resolve(base), name);
                    try {
                        mkdirSync(target, { recursive: true });
                    }
                    catch {
                        sendJson(res, 400, { error: 'MKDIR_FAILED', message: '建不了这个文件夹' });
                        return;
                    }
                    sendJson(res, 201, { ok: true, path: target });
                    return;
                }
                if (path === '/browse' && method === 'GET') {
                    const config = loadRootConfig();
                    const raw = url.searchParams.get('path') || config?.root || homedir() || homeDir();
                    const includeHidden = url.searchParams.get('hidden') === '1';
                    let target;
                    try {
                        target = resolve(raw);
                    }
                    catch {
                        sendJson(res, 400, { error: 'BAD_PATH' });
                        return;
                    }
                    let entries = [];
                    try {
                        entries = readdirSync(target, { withFileTypes: true })
                            .filter((e) => e.isDirectory() && (includeHidden || !e.name.startsWith('.')))
                            .map((e) => e.name)
                            .sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1));
                    }
                    catch {
                        sendJson(res, 400, { error: 'UNREADABLE', message: `读不了这个目录：${target}` });
                        return;
                    }
                    const drives = process.platform === 'win32'
                        ? 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').filter((d) => existsSync(`${d}:\\`)).map((d) => `${d}:\\`)
                        : ['/'];
                    sendJson(res, 200, {
                        path: target,
                        parent: dirname(target) === target ? null : dirname(target),
                        entries,
                        drives,
                        home: homeDir(),
                    });
                    return;
                }
                if (path === '/models' && method === 'GET') {
                    const llm = ctx.get('llm');
                    const models = [];
                    try {
                        const providers = llm?.listProviders?.() ?? [];
                        for (const provider of providers) {
                            let list = [];
                            try {
                                list = await llm.listModels(provider.id);
                            }
                            catch {
                                list = [];
                            }
                            for (const m of list) {
                                models.push({ provider: provider.id, model: m.id, name: m.name || m.id });
                            }
                        }
                    }
                    catch { /* 拿不到目录就返回空 */ }
                    const config = loadRootConfig();
                    sendJson(res, 200, { models, current: config?.model ?? null });
                    return;
                }
                if (path === '/config' && method === 'GET') {
                    const config = loadRootConfig();
                    sendJson(res, 200, {
                        configured: Boolean(config),
                        root: config?.root ?? null,
                        allowedRoots: config?.allowedRoots ?? [],
                        suggestion: join(homeDir(), 'zawaluduo'),
                    });
                    return;
                }
                if (path === '/config' && method === 'POST') {
                    let body;
                    try {
                        body = await readBody(req);
                    }
                    catch {
                        sendJson(res, 400, { error: 'BAD_JSON' });
                        return;
                    }
                    const raw = String(body.root ?? '').trim();
                    if (!raw || !(raw.startsWith('/') || /^[A-Za-z]:[\\/]/.test(raw))) {
                        sendJson(res, 400, { error: 'BAD_ROOT', message: '请填一个绝对路径' });
                        return;
                    }
                    const root = resolve(raw);
                    try {
                        mkdirSync(root, { recursive: true });
                    }
                    catch {
                        sendJson(res, 400, { error: 'ROOT_UNWRITABLE', message: '这个路径建不了目录' });
                        return;
                    }
                    const previous = loadRootConfig();
                    const wanted = body.model;
                    const model = wanted && typeof wanted.provider === 'string' && typeof wanted.model === 'string'
                        ? { provider: wanted.provider, model: wanted.model, ...(typeof wanted.reasoningEffort === 'string' ? { reasoningEffort: wanted.reasoningEffort } : {}) }
                        : previous?.model;
                    saveRootConfig({ root, allowedRoots: [], model });
                    sendJson(res, 200, { ok: true, root, model });
                    return;
                }
                if (path === '/config/model' && method === 'POST') {
                    const config = loadRootConfig();
                    if (!config) {
                        sendJson(res, 409, { error: 'CONFIG_REQUIRED' });
                        return;
                    }
                    let body;
                    try {
                        body = await readBody(req);
                    }
                    catch {
                        sendJson(res, 400, { error: 'BAD_JSON' });
                        return;
                    }
                    const provider = String(body.provider ?? '').trim();
                    const model = String(body.model ?? '').trim();
                    if (!provider || !model) {
                        sendJson(res, 400, { error: 'BAD_MODEL' });
                        return;
                    }
                    saveRootConfig({ ...config, model: { provider, model, ...(body.reasoningEffort ? { reasoningEffort: String(body.reasoningEffort) } : {}) } });
                    sendJson(res, 200, { ok: true, model: { provider, model } });
                    return;
                }
                if (path === '/config/allow' && method === 'POST') {
                    const config = loadRootConfig();
                    if (!config) {
                        sendJson(res, 409, { error: 'CONFIG_REQUIRED' });
                        return;
                    }
                    let body;
                    try {
                        body = await readBody(req);
                    }
                    catch {
                        sendJson(res, 400, { error: 'BAD_JSON' });
                        return;
                    }
                    const raw = String(body.path ?? '').trim();
                    if (!raw || !(raw.startsWith('/') || /^[A-Za-z]:[\\/]/.test(raw))) {
                        sendJson(res, 400, { error: 'BAD_PATH', message: '需要绝对路径' });
                        return;
                    }
                    const extra = resolve(raw);
                    config.allowedRoots = [...new Set([...config.allowedRoots, extra])];
                    saveRootConfig(config);
                    sendJson(res, 200, { ok: true, allowedRoots: config.allowedRoots });
                    return;
                }
                if (path === '/agent-wake' && method === 'POST') {
                    if (!baseRoot()) {
                        sendJson(res, 409, { error: 'CONFIG_REQUIRED' });
                        return;
                    }
                    let body;
                    try {
                        body = await readBody(req);
                    }
                    catch {
                        sendJson(res, 400, { error: 'BAD_JSON' });
                        return;
                    }
                    const targetWorld = String(body.world ?? 'default').trim();
                    const targetAgent = String(body.agent ?? '').trim();
                    if (!validId(targetWorld) || !validId(targetAgent)) {
                        sendJson(res, 400, { error: 'BAD_ID' });
                        return;
                    }
                    const home = agentDir(targetWorld, targetAgent);
                    const meta = readJson(join(home, 'agent.json'));
                    const status = await sessionStatus(ctx, home, meta ?? {});
                    if (!status.valid) {
                        sendJson(res, 409, { error: 'NO_SESSION', message: '没有可用的会话：' + (status.reason || 'missing') });
                        return;
                    }
                    const wake = await wakeAgent(ctx, status.id, WAKE_TEXT);
                    sendJson(res, wake.ok ? 200 : 500, { ok: wake.ok, sessionId: status.id, woke: wake.ok, error: wake.error });
                    return;
                }
                if (path === '/persona' && (method === 'GET' || method === 'POST')) {
                    let body;
                    if (method === 'POST') {
                        try {
                            body = await readBody(req);
                        }
                        catch {
                            sendJson(res, 400, { error: 'BAD_JSON' });
                            return;
                        }
                    }
                    const targetWorld = String((body && body.world) ?? world ?? '');
                    const targetAgent = String((body && body.agent) ?? agent ?? '');
                    if (!validId(targetWorld) || !validId(targetAgent)) {
                        sendJson(res, 400, { error: 'world and agent required' });
                        return;
                    }
                    const home = agentDir(targetWorld, targetAgent);
                    if (!existsSync(home)) {
                        sendJson(res, 404, { error: 'NOT_FOUND' });
                        return;
                    }
                    const meta = readJson(join(home, 'agent.json')) ?? { id: targetAgent, name: targetAgent };
                    if (method === 'GET') {
                        const fields = readPersonaFields(targetWorld, targetAgent, meta);
                        sendJson(res, 200, { fields, layers: PERSONA_LAYERS, text: renderPersonaFields(fields) });
                        return;
                    }
                    const saved = savePersonaFields(targetWorld, targetAgent, meta, body.fields || body);
                    if (body.fields && body.fields.名字)
                        writeFileSync(join(home, 'who.md'), `# ${body.fields.名字}\n\n${body.fields.她是谁 || ''}\n`, 'utf8');
                    sendJson(res, 200, { ok: true, ...saved });
                    return;
                }
                if (path === '/agent-model' && method === 'POST') {
                    if (!baseRoot()) {
                        sendJson(res, 409, { error: 'CONFIG_REQUIRED' });
                        return;
                    }
                    let body;
                    try {
                        body = await readBody(req);
                    }
                    catch {
                        sendJson(res, 400, { error: 'BAD_JSON' });
                        return;
                    }
                    const targetWorld = String(body.world ?? 'default').trim();
                    const targetAgent = String(body.agent ?? '').trim();
                    const provider = String(body.provider ?? '').trim();
                    const model = String(body.model ?? '').trim();
                    if (!validId(targetWorld) || !validId(targetAgent) || !provider || !model) {
                        sendJson(res, 400, { error: 'BAD_MODEL' });
                        return;
                    }
                    const home = agentDir(targetWorld, targetAgent);
                    const metaFile = join(home, 'agent.json');
                    if (!existsSync(metaFile)) {
                        sendJson(res, 404, { error: 'NOT_FOUND' });
                        return;
                    }
                    const meta = readJson(metaFile) ?? { id: targetAgent };
                    const selection = { provider, model, ...(body.reasoningEffort ? { reasoningEffort: String(body.reasoningEffort) } : {}) };
                    writeFileSync(metaFile, JSON.stringify({ ...meta, model: selection }, null, 2) + '\n');
                    let applied = false;
                    try {
                        const status = await sessionStatus(ctx, home, meta);
                        const sessions = ctx.get('sessionController');
                        if (status.valid && typeof sessions?.selectModel === 'function') {
                            await sessions.selectModel({ sessionId: status.id, ...selection });
                            applied = true;
                        }
                    }
                    catch { /* 会话不在就只存配置 */ }
                    sendJson(res, 200, { ok: true, model: selection, applied });
                    return;
                }
                if (path === '/world-start' && method === 'POST') {
                    let body = {};
                    try {
                        body = await readBody(req);
                    }
                    catch { /* 空 body 也能用 query */ }
                    const targetWorld = String(body.world ?? world ?? '');
                    if (!validId(targetWorld)) {
                        sendJson(res, 400, { error: 'world required' });
                        return;
                    }
                    const results = [];
                    const registry = ctx.get('workspaceRegistry');
                    for (const item of listAgents(targetWorld)) {
                        const home = agentDir(targetWorld, item.id);
                        const meta = readJson(join(home, 'agent.json')) ?? { id: item.id, name: item.name };
                        // 已关联的会话：优先取工作区记录里的；没有就建一个
                        let ids = [];
                        try {
                            const record = registry && typeof registry.create === 'function'
                                ? await registry.create(join(home, 'workspace'), meta.name || item.id)
                                : undefined;
                            if (record && Array.isArray(record.sessionIds))
                                ids = record.sessionIds.filter((id) => typeof id === 'string' && id);
                        }
                        catch { /* 拿不到就退回 meta */ }
                        if (!ids.length) {
                            const status = await sessionStatus(ctx, home, meta);
                            if (status.valid && status.id)
                                ids = [status.id];
                        }
                        if (!ids.length) {
                            try {
                                const created = await createAgentSession(ctx, home, meta.name || item.id, 'zawaluduo', meta.model);
                                if (created.sessionId) {
                                    ids = [created.sessionId];
                                    writeFileSync(join(home, 'agent.json'), JSON.stringify({
                                        ...meta,
                                        workspaceId: created.workspaceId || meta.workspaceId,
                                        sessionId: created.sessionId,
                                    }, null, 2) + '\n');
                                }
                            }
                            catch (error) {
                                results.push({ agent: item.id, sessions: 0, wakes: [], error: String(error && error.message || error) });
                                continue;
                            }
                        }
                        const wakes = [];
                        for (const id of ids) {
                            const wake = await wakeAgent(ctx, id, WAKE_START_TEXT, 0);
                            wakes.push({ sessionId: id, woke: wake.ok, error: wake.error });
                        }
                        results.push({
                            agent: item.id,
                            sessions: ids.length,
                            woke: wakes.filter((w) => w.woke).length,
                            wakes,
                        });
                    }
                    setWorldState(targetWorld, 'running');
                    sendJson(res, 200, { ok: true, state: 'running', results });
                    return;
                }
                if (path === '/world-stop' && method === 'POST') {
                    let stopBody = {};
                    try {
                        stopBody = await readBody(req);
                    }
                    catch { /* 空 body 也能用 query */ }
                    const targetWorld = String(stopBody.world ?? world ?? '');
                    if (!validId(targetWorld)) {
                        sendJson(res, 400, { error: 'world required' });
                        return;
                    }
                    const results = [];
                    const sessions = ctx.get('sessionController');
                    for (const item of listAgents(targetWorld)) {
                        const home = agentDir(targetWorld, item.id);
                        const meta = readJson(join(home, 'agent.json')) ?? { id: item.id };
                        let status;
                        try {
                            status = await sessionStatus(ctx, home, meta);
                        }
                        catch {
                            status = { valid: false, id: null };
                        }
                        if (!status.valid || !status.id) {
                            results.push({ agent: item.id, stopped: false, reason: 'no-session' });
                            continue;
                        }
                        try {
                            const found = await sessions.resolveAgent(status.id);
                            const target = found && !found.error ? found.agent : undefined;
                            if (target && typeof target.cancel === 'function') {
                                target.cancel({ kind: 'user' });
                                sessionStates.set(status.id, 'idle');
                                results.push({ agent: item.id, stopped: true });
                            }
                            else {
                                results.push({ agent: item.id, stopped: false, reason: 'no-agent' });
                            }
                        }
                        catch (error) {
                            results.push({ agent: item.id, stopped: false, reason: String(error && error.message || error) });
                        }
                    }
                    setWorldState(targetWorld, 'stopped');
                    sendJson(res, 200, { ok: true, state: 'stopped', results });
                    return;
                }
                if (path === '/agent' && method === 'DELETE') {
                    if (!validId(world) || !validId(agent)) {
                        sendJson(res, 400, { error: 'world and agent required' });
                        return;
                    }
                    if (String(url.searchParams.get('confirm') ?? '') !== agent) {
                        sendJson(res, 400, { error: 'CONFIRM_REQUIRED', message: '删除需要在 confirm 里再写一次角色 id' });
                        return;
                    }
                    const removed = removeAgentData(world, agent);
                    if (!removed) {
                        sendJson(res, 404, { error: 'NOT_FOUND' });
                        return;
                    }
                    sendJson(res, 200, { ok: true, agent });
                    return;
                }
                if (path === '/agent-stop' && method === 'POST') {
                    let stopBody = {};
                    try {
                        stopBody = await readBody(req);
                    }
                    catch { /* 空 body 也能用 query */ }
                    const targetWorld = String(stopBody.world ?? world ?? '');
                    const targetAgent = String(stopBody.agent ?? agent ?? '');
                    if (!validId(targetWorld) || !validId(targetAgent)) {
                        sendJson(res, 400, { error: 'world and agent required' });
                        return;
                    }
                    const home = agentDir(targetWorld, targetAgent);
                    const meta = readJson(join(home, 'agent.json')) ?? { id: targetAgent };
                    const status = await sessionStatus(ctx, home, meta);
                    if (!status.valid || !status.id) {
                        sendJson(res, 409, { error: 'NO_SESSION' });
                        return;
                    }
                    try {
                        const sessions = ctx.get('sessionController');
                        const found = await sessions.resolveAgent(status.id);
                        const target = found && !found.error ? found.agent : undefined;
                        if (!target || typeof target.cancel !== 'function') {
                            sendJson(res, 409, { error: 'NO_AGENT' });
                            return;
                        }
                        target.cancel({ kind: 'user' });
                        sessionStates.set(status.id, 'idle');
                        sendJson(res, 200, { ok: true, sessionId: status.id });
                    }
                    catch (error) {
                        sendJson(res, 500, { error: String(error && error.message || error) });
                    }
                    return;
                }
                if (path === '/agent-session' && method === 'POST') {
                    if (!baseRoot()) {
                        sendJson(res, 409, { error: 'CONFIG_REQUIRED' });
                        return;
                    }
                    let body;
                    try {
                        body = await readBody(req);
                    }
                    catch {
                        sendJson(res, 400, { error: 'BAD_JSON' });
                        return;
                    }
                    const targetWorld = String(body.world ?? 'default').trim();
                    const targetAgent = String(body.agent ?? '').trim();
                    if (!validId(targetWorld) || !validId(targetAgent)) {
                        sendJson(res, 400, { error: 'BAD_ID' });
                        return;
                    }
                    const home = agentDir(targetWorld, targetAgent);
                    if (!existsSync(join(home, 'agent.json'))) {
                        sendJson(res, 404, { error: 'NOT_FOUND', message: '没有这个角色' });
                        return;
                    }
                    const metaFile = join(home, 'agent.json');
                    const meta = readJson(metaFile) ?? { id: targetAgent, name: targetAgent };
                    let workspaceId = meta.workspaceId;
                    let sessionId;
                    let woke = false;
                    let wakeError;
                    let wakeEvents;
                    let failure;
                    try {
                        const createdSession = await createAgentSession(ctx, home, meta.name || targetAgent, 'zawaluduo', meta.model);
                        workspaceId = workspaceId || createdSession.workspaceId;
                        sessionId = createdSession.sessionId;
                        if (sessionId) {
                            const wake = await wakeAgent(ctx, sessionId, WAKE_TEXT);
                            woke = wake.ok;
                            wakeError = wake.ok ? undefined : wake.error;
                            wakeEvents = wake.events;
                        }
                        writeFileSync(metaFile, JSON.stringify({
                            ...meta, workspaceId,
                            sessionId: sessionId || meta.sessionId,
                            woke: woke || meta.woke,
                            wokeAt: woke ? new Date().toISOString() : meta.wokeAt,
                            wakeError,
                            wakeEvents,
                        }, null, 2) + '\n');
                    }
                    catch (error) {
                        failure = String(error.message || error);
                    }
                    sendJson(res, sessionId ? 201 : 500, {
                        ok: Boolean(sessionId),
                        agent: targetAgent,
                        workspace: join(home, 'workspace'),
                        workspaceId,
                        sessionId,
                        woke,
                        wakeEvents,
                        error: failure,
                    });
                    return;
                }
                if (path === '/agents' && method === 'POST') {
                    if (!baseRoot()) {
                        sendJson(res, 409, { error: 'CONFIG_REQUIRED', message: '请先指定世界根目录' });
                        return;
                    }
                    let body;
                    try {
                        body = await readBody(req);
                    }
                    catch {
                        sendJson(res, 400, { error: 'BAD_JSON' });
                        return;
                    }
                    const id = String(body.id ?? '').trim();
                    const name = String(body.name ?? '').trim();
                    const targetWorld = String(body.world ?? 'default').trim();
                    const wantedModel = body.model && typeof body.model.provider === 'string' && typeof body.model.model === 'string'
                        ? { provider: body.model.provider, model: body.model.model, ...(body.model.reasoningEffort ? { reasoningEffort: String(body.model.reasoningEffort) } : {}) }
                        : undefined;
                    if (!validId(id) || !validId(targetWorld)) {
                        sendJson(res, 400, { error: 'BAD_ID', message: 'id 只能用小写字母、数字、-、_' });
                        return;
                    }
                    let created;
                    try {
                        created = createAgentLayout(targetWorld, id, name, wantedModel);
                    }
                    catch (error) {
                        sendJson(res, 500, { error: 'CREATE_FAILED', message: String(error.message || error) });
                        return;
                    }
                    let workspaceId;
                    let sessionId;
                    try {
                        const agentMeta = readJson(join(created.home, 'agent.json')) ?? {};
                        const createdSession = await createAgentSession(ctx, created.home, created.name, 'zawaluduo', agentMeta.model);
                        workspaceId = createdSession.workspaceId;
                        sessionId = createdSession.sessionId;
                    }
                    catch { /* DSH 侧失败不影响数据创建 */ }
                    let woke = false;
                    let wakeError;
                    let wakeEvents;
                    if (sessionId) {
                        const wake = await wakeAgent(ctx, sessionId, WAKE_TEXT);
                        woke = wake.ok;
                        wakeError = wake.ok ? undefined : wake.error;
                        wakeEvents = wake.events;
                        const metaFile = join(created.home, 'agent.json');
                        const meta = readJson(metaFile) ?? {};
                        writeFileSync(metaFile, JSON.stringify({ ...meta, workspaceId, sessionId, woke, wokeAt: woke ? new Date().toISOString() : undefined, wakeError, wakeEvents }, null, 2) + '\n');
                    }
                    sendJson(res, 201, {
                        ok: true,
                        agent: { id: created.id, name: created.name },
                        token: created.token,
                        home: created.home,
                        workspace: created.workspace,
                        workspaceId,
                        sessionId,
                        woke,
                        wakeEvents,
                        wakeError,
                    });
                    return;
                }
                if (!baseRoot()) {
                    sendJson(res, 409, { error: 'CONFIG_REQUIRED', message: '请先指定世界根目录' });
                    return;
                }
                if (path === '/worlds' && method === 'POST') {
                    if (!baseRoot()) {
                        sendJson(res, 409, { error: 'CONFIG_REQUIRED', message: '请先指定世界根目录' });
                        return;
                    }
                    let body;
                    try {
                        body = await readBody(req);
                    }
                    catch {
                        sendJson(res, 400, { error: 'BAD_JSON' });
                        return;
                    }
                    const id = String(body.id ?? '').trim();
                    const name = String(body.name ?? '').trim();
                    const agentId = String(body.agentId ?? '').trim();
                    const agentName = String(body.agentName ?? '').trim();
                    if (!validId(id)) {
                        sendJson(res, 400, { error: 'BAD_ID', message: '世界 id 只能用小写字母、数字、-、_' });
                        return;
                    }
                    if (agentId && !validId(agentId)) {
                        sendJson(res, 400, { error: 'BAD_ID', message: '角色 id 不合法' });
                        return;
                    }
                    const dir = worldDir(id);
                    if (existsSync(join(dir, 'world.json'))) {
                        sendJson(res, 409, { error: 'ALREADY_EXISTS', message: '这个世界已经存在' });
                        return;
                    }
                    for (const sub of ['shared/lore', 'shared/room', 'shared/album', 'homes'])
                        mkdirSync(join(dir, sub), { recursive: true });
                    writeFileSync(join(dir, 'world.json'), JSON.stringify({ schemaVersion: 2, id, name: name || id, createdAt: new Date().toISOString() }, null, 2) + '\n');
                    let createdAgent;
                    if (agentId) {
                        try {
                            createdAgent = createAgentLayout(id, agentId, agentName || agentId);
                        }
                        catch (error) {
                            sendJson(res, 500, { error: 'AGENT_FAILED', message: String(error.message || error) });
                            return;
                        }
                        try {
                            const first = await createAgentSession(ctx, createdAgent.home, createdAgent.name);
                            const wake = first.sessionId ? await wakeAgent(ctx, first.sessionId, WAKE_TEXT) : { ok: false, error: 'no-session' };
                            const woke = wake.ok;
                            const metaFile = join(createdAgent.home, 'agent.json');
                            const meta = readJson(metaFile) ?? {};
                            writeFileSync(metaFile, JSON.stringify({
                                ...meta,
                                workspaceId: first.workspaceId,
                                sessionId: first.sessionId,
                                woke,
                                wokeAt: woke ? new Date().toISOString() : undefined,
                                wakeError: wake.ok ? undefined : wake.error,
                            }, null, 2) + '\n');
                            createdAgent = { ...createdAgent, workspaceId: first.workspaceId, sessionId: first.sessionId, woke, wakeError: wake.ok ? undefined : wake.error };
                        }
                        catch { /* DSH 侧失败不影响数据创建 */ }
                    }
                    sendJson(res, 201, {
                        ok: true,
                        world: { id, name: name || id },
                        agent: createdAgent ? {
                            id: createdAgent.id, name: createdAgent.name, token: createdAgent.token,
                            home: createdAgent.home, workspace: createdAgent.workspace,
                            workspaceId: createdAgent.workspaceId, sessionId: createdAgent.sessionId, woke: createdAgent.woke,
                        } : undefined,
                    });
                    return;
                }
                if (path === '/worlds' && method === 'GET') {
                    sendJson(res, 200, {
                        root: baseRoot(),
                        worlds: listWorlds().map((id) => ({ ...worldMeta(id), agents: listAgents(id).length })),
                    });
                    return;
                }
                if (!validId(world)) {
                    sendJson(res, 400, { error: 'world required' });
                    return;
                }
                if (path === '/world' && method === 'GET') {
                    const sharedRoot = join(worldDir(world), 'shared');
                    sendJson(res, 200, {
                        ...worldMeta(world),
                        agents: listAgents(world),
                        lore: fileList(world, 'world', '').filter((f) => f.group === 'lore'),
                        roomDocs: fileList(world, 'world', '').filter((f) => f.group === 'room'),
                        photos: photoList(world, 'world', '').length,
                        album: photoList(world, 'world', ''),
                    });
                    return;
                }
                if (path === '/agent' && method === 'GET') {
                    if (!validId(agent)) {
                        sendJson(res, 400, { error: 'agent required' });
                        return;
                    }
                    const home = agentDir(world, agent);
                    const meta = readJson(join(home, 'agent.json')) ?? { id: agent, name: agent };
                    const session = await sessionStatus(ctx, home, meta);
                    sendJson(res, 200, {
                        id: agent,
                        meta,
                        session,
                        files: listAgentFiles(world, agent),
                        posts: readPosts(world, agent),
                        diary: listDiary(world, agent),
                        photos: photoList(world, 'agent', agent).length,
                        album: photoList(world, 'agent', agent),
                    });
                    return;
                }
                if (path === '/file' && method === 'GET') {
                    const root = scopeRoot(world, scope, agent);
                    const relPath = url.searchParams.get('path');
                    const target = root ? safeJoin(resolve(root), relPath) : undefined;
                    if (target && relPath === 'who.md' && !existsSync(target)) {
                        sendJson(res, 200, { path: relPath, text: '', missing: true });
                        return;
                    }
                    if (!target || !existsSync(target)) {
                        sendJson(res, 404, { error: 'no such file' });
                        return;
                    }
                    const text = readText(target);
                    if (text === undefined) {
                        sendJson(res, 500, { error: 'read failed' });
                        return;
                    }
                    sendJson(res, 200, { path: url.searchParams.get('path'), text });
                    return;
                }
                if (path === '/file' && method === 'PUT') {
                    const root = scopeRoot(world, scope, agent);
                    const relPath = url.searchParams.get('path');
                    const target = root ? safeJoin(resolve(root), relPath) : undefined;
                    const editable = typeof relPath === 'string'
                        && relPath.endsWith('.md')
                        && !relPath.startsWith('diary/')
                        && !relPath.startsWith('space/')
                        && !relPath.startsWith('.dsh/')
                        && !relPath.startsWith('workspace/');
                    const creatable = relPath === 'who.md';
                    if (!target || !editable || (!existsSync(target) && !creatable)) {
                        sendJson(res, 404, { error: 'not editable' });
                        return;
                    }
                    let body;
                    try {
                        body = await readBody(req);
                    }
                    catch {
                        sendJson(res, 400, { error: 'bad json' });
                        return;
                    }
                    if (typeof body.text !== 'string') {
                        sendJson(res, 400, { error: 'text required' });
                        return;
                    }
                    if (!writeText(target, body.text)) {
                        sendJson(res, 500, { error: 'write failed' });
                        return;
                    }
                    sendJson(res, 200, { ok: true, path: relPath, bytes: Buffer.byteLength(body.text) });
                    return;
                }
                if (path === '/diary' && method === 'GET') {
                    const date = url.searchParams.get('date') ?? '';
                    const text = validId(agent) ? readDiary(world, agent, date) : undefined;
                    if (text === undefined) {
                        sendJson(res, 404, { error: 'no diary' });
                        return;
                    }
                    sendJson(res, 200, { date, text });
                    return;
                }
                if (path === '/photo' && method === 'GET') {
                    servePhoto(req, res, world, scope, agent, url.searchParams.get('path') ?? '');
                    return;
                }
                if (path === '/posts' && method === 'POST') {
                    if (!validId(agent)) {
                        sendJson(res, 400, { error: 'agent required' });
                        return;
                    }
                    let body;
                    try {
                        body = await readBody(req);
                    }
                    catch {
                        sendJson(res, 400, { error: 'bad json' });
                        return;
                    }
                    const text = String(body.text ?? '').trim();
                    if (!text || text.length > 4000) {
                        sendJson(res, 400, { error: 'text must be 1..4000' });
                        return;
                    }
                    appendPost(world, agent, text, typeof body.source === 'string' ? body.source : 'guest');
                    sendJson(res, 201, { ok: true, posts: readPosts(world, agent) });
                    return;
                }
                if (path.startsWith('/posts/') && method === 'DELETE') {
                    const index = Number(path.slice('/posts/'.length));
                    if (!validId(agent) || !Number.isInteger(index) || !deletePost(world, agent, index)) {
                        sendJson(res, 404, { error: 'no such post' });
                        return;
                    }
                    sendJson(res, 200, { ok: true, posts: readPosts(world, agent) });
                    return;
                }
                sendJson(res, 404, { error: 'not found' });
                }
                catch (error) {
                    try {
                        if (!res.headersSent)
                            sendJson(res, 500, { error: 'INTERNAL', message: String(error && error.message || error) });
                    }
                    catch { /* 响应已断 */ }
                }
            },
        });
        ctx.logger?.info?.(`dsh-zawaluduo: serving ${PREFIX} from ${baseRoot()}`);
    });
}
