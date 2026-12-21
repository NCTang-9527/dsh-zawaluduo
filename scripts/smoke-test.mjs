#!/usr/bin/env node
/**
 * THE WORLD · 冒烟测试
 *
 * 一条命令回答一个问题：**这套东西现在是活的吗？**
 *
 *   node scripts/smoke-test.mjs --root ~/.dsh/zawaluduo --world default \
 *        --base http://127.0.0.1:5617 --token <DSH 页面 token>
 *
 * 只读为主：不建角色、不删数据、不改配置。`--turn` 才会真跑一个回合（会花钱）。
 * 例外：`--expect-gateway-down` 是 T59 的负例——临时建一个探针角色、断言不唤醒，
 * 然后立刻停会话并删掉（进回收站），用来验证「网关没起时不能花钱叫人」。
 *
 * 检查分四层，任何一层挂了都能独立看出问题在哪：
 *
 *   1. 磁盘  世界结构、人设文件、两处 token 是否一致
 *   2. 服务  gateway / moments / reader 三个端口活不活
 *   3. 鉴权  每个居民拿自己的 token 能不能通过网关（GET /v1/me）
 *   4. 身份  **system prompt 里到底有没有人设**（控制台 /prompt 接口）
 *
 * 第 4 层是重点：2026-12-01 那次 VM 部署发现，预设的 persona 段
 * `complete: true` 会把所有 section 压掉，控制台挂的身份段根本进不了提示词，
 * 而注入失败又被静默 catch 掉。界面上一切正常、agent 却在「无记忆」地说话。
 * 这个断言就是为了让那种缺陷再也藏不住。
 *
 * 退出码：0 全过；1 有失败；2 用法错误。
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

// ---------- 参数 ----------

function arg(name, fallback) {
    const i = process.argv.indexOf('--' + name);
    return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback;
}

function flag(name) {
    return process.argv.includes('--' + name);
}

if (flag('help') || flag('h')) {
    console.log(`用法: node scripts/smoke-test.mjs [选项]

  --root <dir>      世界根目录（默认 $DSH_ZAWALUDUO_HOME 或 ~/.dsh/zawaluduo）
  --world <id>      世界 id（默认 default）
  --agent <id>      只测某个居民（默认全部）
  --base <url>      DSH Web 地址（默认从 DSH 启动日志里探测，探测不到用 http://127.0.0.1:5617）
  --token <token>   DSH 页面 token，用于控制台接口（没有就跳过第 4 层）
  --cookie <str>    已登录的 dsh-auth-* cookie；给了就不用 token（cookie 跨重启有效，省得每次找 token）
  --log <path>      从哪个启动日志里探测地址和 token（默认 ~/logs/dsh-web.log）
  --gateway <url>   网关地址（默认 http://127.0.0.1:8787）
  --moments <url>   朋友圈地址（默认 http://127.0.0.1:8790）
  --reader <url>    世界窗户地址（默认 http://127.0.0.1:8080）
  --turn            额外跑一个回合（会花真钱，默认不做）。
                    注意：它调的是控制台的 POST /schedule/run，自 T2.6 起是**城主小钟**——
                    **单人、每日配额（默认 3）、不结算**。不给 --agent 就挑第一个居民，
                    这样只花一个人的钱。
  --expect-gateway-down  T59 负例：网关已停时跑，临时建一个探针角色并断言
                    woke:false 且 wakeError:GATEWAY_DOWN，随后清理；不调用模型。
                    网关仍在监听时本模式会失败（先用 /service-stop 停网关）。
  --json            以 JSON 输出结果
  -h, --help        显示本帮助

登录凭据有三种给法，按优先级：
  1. --cookie "dsh-auth-…=…"   最省事：cookie 用持久密钥签名，默认 30 天，重启不用重取
  2. --token <token>            当前进程的启动 token；从日志里取：
                                grep -o 'token=[A-Za-z0-9_-]*' ~/logs/dsh-web.log | tail -1 | cut -d= -f2
  3. 都不给                      第 4 层跳过，前三层照常测`);
    process.exit(0);
}

const dshHome = process.env.DSH_HOME?.trim() || join(homedir(), '.dsh');
const root = resolve(arg('root', process.env.DSH_ZAWALUDUO_HOME?.trim() || join(dshHome, 'zawaluduo')));
const worldId = arg('world', 'default');
const onlyAgent = arg('agent', '');
const logPath = arg('log', join(homedir(), 'logs', 'dsh-web.log'));

/**
 * 从 DSH 启动日志里读出当前进程的基地址与 token。
 * 日志里最后一条 `dsh web: http://…/?token=…` 才是活的那个进程——
 * 用 head -1 取第一条会拿到上一个进程的旧 token（重启后立刻 401）。
 */
function probeFromLog() {
    try {
        if (!existsSync(logPath)) return null;
        const text = readFileSync(logPath, 'utf8');
        const matches = [...text.matchAll(/dsh web:\s+(https?:\/\/\S+)/g)];
        if (!matches.length) return null;
        const url = new URL(matches[matches.length - 1][1].trim());
        return { base: `${url.protocol}//${url.host}`, token: url.searchParams.get('token') || '' };
    }
    catch {
        return null;
    }
}
const probed = probeFromLog();
const base = arg('base', process.env.DSH_BASE?.trim() || (probed && probed.base) || 'http://127.0.0.1:5617').replace(/\/+$/, '');
const gateway = arg('gateway', 'http://127.0.0.1:8787').replace(/\/+$/, '');
const moments = arg('moments', 'http://127.0.0.1:8790').replace(/\/+$/, '');
const reader = arg('reader', 'http://127.0.0.1:8080').replace(/\/+$/, '');
// --cookie 优先：cookie 用持久密钥签名，跨重启有效，不必每次重取 token。
const cookieArg = arg('cookie', process.env.DSH_COOKIE?.trim() || '');
const token = arg('token', process.env.DSH_TOKEN?.trim() || (probed && probed.base === base ? probed.token : '') || '');
const wantTurn = flag('turn');
const expectGatewayDown = flag('expect-gateway-down');
const asJson = flag('json');

const CONSOLE = `${base}/dsh-zawaluduo`;
const worldDir = join(root, 'worlds', worldId);
const homesDir = join(worldDir, 'homes');

// ---------- 小工具 ----------

const results = [];
let currentGroup = '';

function group(name) {
    currentGroup = name;
    if (!asJson)
        console.log(`\n${name}`);
}

function record(ok, name, detail) {
    results.push({ group: currentGroup, name, ok, detail: detail ?? '' });
    if (!asJson)
        console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  —  ${detail}` : ''}`);
    return ok;
}

function info(name, detail) {
    if (!asJson)
        console.log(`  ..    ${name}${detail ? `  —  ${detail}` : ''}`);
}

/** 只读文件；读不到返回 undefined，不抛 */
function readText(file) {
    try {
        return readFileSync(file, 'utf8');
    }
    catch {
        return undefined;
    }
}

function readJson(file) {
    const text = readText(file);
    if (text === undefined)
        return undefined;
    try {
        return JSON.parse(text);
    }
    catch {
        return undefined;
    }
}

/** fetch 带超时；网络错误归一成 { ok:false, error } 而不是抛 */
async function tryFetch(url, options = {}, timeoutMs = 8000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(url, { ...options, signal: controller.signal });
        const text = await res.text();
        let json;
        try {
            json = JSON.parse(text);
        }
        catch {
            json = undefined;
        }
        return { ok: true, status: res.status, text, json, headers: res.headers };
    }
    catch (error) {
        return { ok: false, error: String(error && error.message || error) };
    }
    finally {
        clearTimeout(timer);
    }
}

function validId(value) {
    return typeof value === 'string' && /^[\w.-]+$/.test(value) && value !== '.' && value !== '..';
}

// ---------- 1. 磁盘 ----------

function checkLayout() {
    group('1. 世界结构');
    if (!existsSync(root)) {
        record(false, '世界根目录存在', root);
        return false;
    }
    record(true, '世界根目录存在', root);

    const worldFile = join(worldDir, 'world.json');
    const worldMeta = readJson(worldFile);
    if (!worldMeta) {
        record(false, 'world.json 可读', worldFile);
        return false;
    }
    record(true, 'world.json 可读', `id=${worldMeta.id ?? '?'} state=${worldMeta.state ?? 'stopped'}`);

    if (!existsSync(homesDir)) {
        record(false, 'homes/ 存在', homesDir);
        return false;
    }
    const agents = readdirSync(homesDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
        .map((entry) => entry.name)
        .filter(validId)
        .sort();
    if (!agents.length) {
        record(false, '至少有一个居民', 'homes/ 是空的');
        return false;
    }
    record(true, '至少有一个居民', agents.join(', '));

    const wanted = onlyAgent ? agents.filter((id) => id === onlyAgent) : agents;
    if (onlyAgent && !wanted.length) {
        record(false, `居民 ${onlyAgent} 存在`, `只有 ${agents.join(', ')}`);
        return false;
    }
    for (const id of wanted) {
        const home = join(homesDir, id);
        const meta = readJson(join(home, 'agent.json'));
        record(Boolean(meta), `${id}: agent.json 可读`, meta ? `name=${meta.name ?? id}` : '缺失');

        // 人设文件：三个都要在，而且至少要有一个非空、不是模板占位的内容。
        // 三个都查是因为 2026-12-02 发现控制台建居民不写 prompt.md——
        // 只查「任一非空」的话，有 persona.md 就蒙混过去了，注入会静默少一段。
        const identityFiles = ['who.md', 'persona.md', 'prompt.md'];
        const present = identityFiles.filter((name) => (readText(join(home, name)) ?? '').trim().length > 0);
        const missingFiles = identityFiles.filter((name) => !existsSync(join(home, name)));
        record(missingFiles.length === 0, `${id}: 人设文件齐全`, missingFiles.length ? `缺 ${missingFiles.join(', ')}` : 'who / persona / prompt');
        const placeholderOnly = present.length > 0 && present.every((name) => {
            const text = (readText(join(home, name)) ?? '').trim();
            return /（在这里写/.test(text) || text.split('\n').filter((line) => line.trim() && !line.startsWith('#')).length === 0;
        });
        record(present.length > 0, `${id}: 人设有内容`, present.join(', ') || '三个文件都空');
        if (present.length && placeholderOnly)
            record(false, `${id}: 人设不是模板占位`, '还是「（在这里写她是谁。）」——agent 会没有身份');

        // token 两处必须同值：网关认 tokens/<id>.token，agent 工具读 homes/<id>/.gateway-token
        const tokenA = (readText(join(root, 'tokens', `${id}.token`)) ?? '').trim();
        const tokenB = (readText(join(home, '.gateway-token')) ?? '').trim();
        if (!tokenA && !tokenB) {
            record(false, `${id}: 有网关凭据`, '两处 token 都不存在——这个居民所有工具都会 401');
        }
        else if (!tokenA) {
            record(false, `${id}: 有网关凭据`, '缺 tokens/<id>.token（网关认不出它）');
        }
        else if (!tokenB) {
            record(false, `${id}: 有网关凭据`, '缺 homes/<id>/.gateway-token（agent 工具读不到）');
        }
        else {
            record(tokenA === tokenB, `${id}: 两处 token 一致`, tokenA === tokenB ? `长度 ${tokenA.length}` : '不一致——先同步再谈别的');
        }

        record(existsSync(join(home, 'workspace')), `${id}: 工作区存在`, join(home, 'workspace'));
    }
    return true;
}

// ---------- 2. 服务 ----------

async function checkServices() {
    group('2. 服务端口');
    // 只要端口能给出一个 HTTP 响应就算活着：网关没有 /health，匿名请求会回 401，
    // 那同样证明进程在监听——比强求 200 更贴近「活没活」这个问题。
    for (const [name, url] of [['网关', `${gateway}/v1/me`], ['朋友圈', `${moments}/health`], ['世界窗户', `${reader}/health`]]) {
        const res = await tryFetch(url, {}, 4000);
        if (!res.ok) {
            record(false, `${name} 活着`, `${url} → ${res.error}（端口没人监听？）`);
            continue;
        }
        const hint = res.status === 401 ? '（匿名 401 是正常的）' : '';
        record(res.status < 500, `${name} 活着`, `${url} → HTTP ${res.status}${hint}`);
    }
}

// ---------- T59：网关未起时的建角色负例 ----------

/**
 * `--expect-gateway-down` 专用：网关必须真的不可达，然后通过控制台 POST /agents
 * 临时建一个探针角色。T13 的 wakeAgent 在网关 down 时不该叫醒她，所以响应必须同时是
 * `woke:false` 与 `wakeError:'GATEWAY_DOWN'`。探针角色无论断言成败都要停会话并删掉。
 *
 * 不放进普通冒烟：普通模式保持只读、零新建；这个模式由 VM 验收先停网关再调用。
 */
async function checkGatewayDown(cookie) {
    group('2b. 网关未起时建角色（--expect-gateway-down）');
    if (!cookie) {
        record(false, '控制台登录（负例）', '需要 --token / --cookie 才能调用 /agents');
        return;
    }
    const probe = await tryFetch(`${gateway}/v1/me`, {}, 3000);
    if (probe.ok) {
        record(false, '负例前提：网关已停', `${gateway}/v1/me 仍有 HTTP ${probe.status}——先停网关再跑 --expect-gateway-down`);
        return;
    }
    info('负例前提：网关不可达', probe.error || 'connect failed');

    const tempId = `smoke-gwdown-${Date.now().toString(36)}`;
    let created = false;
    try {
        const res = await tryFetch(`${CONSOLE}/agents`, {
            method: 'POST',
            headers: { cookie, 'content-type': 'application/json' },
            body: JSON.stringify({ world: worldId, id: tempId, name: '冒烟负例' }),
        }, 60000);
        if (!res.ok) {
            record(false, '临时角色请求可达', res.error);
            return;
        }
        created = true; // 有 HTTP 响应就可能已经建了家；无论状态码都走清理
        record(res.status === 201, '建角色返回 201（数据建好，只是不唤醒）', `HTTP ${res.status}`);
        const data = res.json || {};
        record(data.woke === false, 'woke 必须为 false', `woke=${JSON.stringify(data.woke)}`);
        record(data.wakeError === 'GATEWAY_DOWN', 'wakeError 为 GATEWAY_DOWN',
            data.wakeError ? `wakeError=${data.wakeError}` : `实际 wakeError=${JSON.stringify(data.wakeError)} error=${JSON.stringify(data.error)}`);
    }
    catch (error) {
        record(false, '负例检查未抛异常', String(error && error.message || error));
    }
    finally {
        if (created) {
            // 先停会话（如果创建了 DSH 会话），再删临时角色的家与 token；删失败要留红，不能静默留垃圾。
            await tryFetch(`${CONSOLE}/agent-stop`, {
                method: 'POST',
                headers: { cookie, 'content-type': 'application/json' },
                body: JSON.stringify({ world: worldId, agent: tempId }),
            }, 15000);
            const removed = await tryFetch(`${CONSOLE}/agent?world=${encodeURIComponent(worldId)}&agent=${encodeURIComponent(tempId)}&confirm=${encodeURIComponent(tempId)}`, {
                method: 'DELETE',
                headers: { cookie },
            }, 15000);
            record(removed.ok && removed.status === 200, '清理临时负例角色',
                removed.ok ? `HTTP ${removed.status} ${tempId}` : (removed.error || `HTTP ${removed.status}`));
            // T68：删完不能只看 200——要核对清理回执，再去会话健康和（存在时）工作区注册表确认没有残留。
            const receipt = removed.json && typeof removed.json === 'object' ? removed.json : {};
            const cleaned = receipt.cleaned && typeof receipt.cleaned === 'object' ? receipt.cleaned : null;
            const skipped = Array.isArray(receipt.skipped) ? receipt.skipped : [];
            record(Boolean(cleaned), '删角色返回清理回执 cleaned',
                cleaned ? `workspace=${cleaned.workspace ?? '—'} detached=${(cleaned.detached || []).length} archived=${(cleaned.archived || []).length}` : '响应里没有 cleaned');
            record(skipped.length === 0, '删角色没有跳过项（skipped 为空）',
                skipped.length ? JSON.stringify(skipped).slice(0, 240) : 'skipped=[]');
            const health = await tryFetch(`${CONSOLE}/session-health?world=${encodeURIComponent(worldId)}`, { headers: { cookie } }, 15000);
            const healthAgents = health.json && Array.isArray(health.json.agents) ? health.json.agents : [];
            const stillListed = healthAgents.some((item) => item && (item.agent === tempId || item.id === tempId));
            record(health.ok && health.status === 200 && !stillListed, '删除后 /session-health 不再列出临时角色',
                health.ok ? (stillListed ? `仍有 ${tempId}` : `agents=${healthAgents.length}`) : (health.error || `HTTP ${health.status}`));
            const registryFile = join(dshHome, 'storages', 'workspace.json');
            if (existsSync(registryFile)) {
                let residue = false;
                try {
                    residue = readFileSync(registryFile, 'utf8').includes(tempId);
                }
                catch { /* 读不了就不下结论 */ }
                record(!residue, '删除后工作区注册表不再含临时角色',
                    residue ? `workspace.json 仍含 ${tempId}` : `检查 ${registryFile}`);
            }
        }
    }
}

// ---------- 3. 网关鉴权 ----------

async function checkGatewayAuth(agents) {
    group('3. 网关鉴权');
    for (const id of agents) {
        const agentToken = (readText(join(homesDir, id, '.gateway-token')) ?? '').trim()
            || (readText(join(root, 'tokens', `${id}.token`)) ?? '').trim();
        if (!agentToken) {
            record(false, `${id}: 能通过网关认证`, '没有 token');
            continue;
        }
        const res = await tryFetch(`${gateway}/v1/me`, { headers: { authorization: `Bearer ${agentToken}` } });
        if (!res.ok) {
            record(false, `${id}: 能通过网关认证`, res.error);
            continue;
        }
        if (res.status !== 200) {
            record(false, `${id}: 能通过网关认证`, `HTTP ${res.status} ${res.text.slice(0, 120)}`);
            continue;
        }
        const principal = res.json?.principal;
        const reported = res.json?.agent;
        record(principal === 'agent' && reported === id, `${id}: 能通过网关认证`,
            `principal=${principal ?? '?'} agent=${reported ?? '?'}`);
    }
    // 越权：随便一个假 token 必须被拒
    const bogus = await tryFetch(`${gateway}/v1/me`, { headers: { authorization: 'Bearer not-a-real-token' } });
    record(bogus.ok && bogus.status === 401, '假 token 被拒', bogus.ok ? `HTTP ${bogus.status}` : bogus.error);
}

// ---------- 4. 身份注入（重点） ----------

/** 拿 DSH 页面 token 换一份控制台 cookie；给了 --cookie 就直接用。 */
async function consoleLogin() {
    if (cookieArg) {
        // 直接用现成 cookie 验一次：能过就说明它还有效，省掉一次 token 交换。
        const res = await tryFetch(`${base}/`, { headers: { cookie: cookieArg } }, 8000);
        if (res.ok && res.status === 200) {
            record(true, '控制台登录', '用 --cookie（未过期，未重新取 token）');
            return cookieArg;
        }
        record(false, '控制台登录', `--cookie 已失效（HTTP ${res.status}）；重取 token 或重新登录`);
        return undefined;
    }
    if (!token) {
        info('跳过控制台检查', '没给 --token / --cookie；地址从日志探测：' + logPath);
        return undefined;
    }
    const res = await tryFetch(`${base}/?token=${encodeURIComponent(token)}`, { redirect: 'manual' }, 8000);
    if (!res.ok) {
        record(false, '控制台登录', `${base}/?token=… → ${res.error}`);
        return undefined;
    }
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    const cookie = setCookies.map((line) => line.split(';')[0]).filter(Boolean).join('; ');
    if (!cookie) {
        record(false, '控制台登录', `HTTP ${res.status} 但没拿到 cookie——token 可能已经过期（重启后 token 会变）`);
        return undefined;
    }
    record(true, '控制台登录', `cookie ${setCookies.length} 条`);
    return cookie;
}

async function checkIdentity(cookie, agents) {
    group('4. 身份注入（system prompt）');
    if (!cookie) {
        info('跳过身份注入检查', '需要 --token 才能调控制台 /prompt');
        return;
    }
    for (const id of agents) {
        // 刚重启 DSH 时第一次 assemble 可能要等 live agent 起来（实测有过一次 20 秒超时，
        // 第二次就 0.02 秒）。这不是缺陷，所以重试一次再判失败，免得重启后的第一次冒烟误报。
        let res = await tryFetch(`${CONSOLE}/prompt?world=${encodeURIComponent(worldId)}&agent=${encodeURIComponent(id)}`, {
            headers: { cookie },
        }, 45000);
        if (!res.ok) {
            info(`${id}: /prompt 第一次失败，重试`, res.error);
            res = await tryFetch(`${CONSOLE}/prompt?world=${encodeURIComponent(worldId)}&agent=${encodeURIComponent(id)}`, {
                headers: { cookie },
            }, 45000);
        }
        if (!res.ok) {
            record(false, `${id}: /prompt 可读`, res.error);
            continue;
        }
        if (res.status !== 200 || !res.json) {
            record(false, `${id}: /prompt 可读`, `HTTP ${res.status} ${res.text.slice(0, 160)}`);
            continue;
        }
        const data = res.json;
        const firstLine = String(data.expectedFirstLine ?? '').trim();
        const identityLength = Number(data.identityLength ?? 0);

        record(identityLength > 0, `${id}: 身份文本非空`, `${identityLength} 字符`);
        if (!firstLine) {
            record(false, `${id}: who.md 有首行`, 'who.md 没有可断言的正文行');
            continue;
        }
        if (!data.injection?.attached) {
            record(false, `${id}: 身份变量挂上了`, data.injection?.error || '未挂载（agent 未运行？）');
        }
        else {
            record(true, `${id}: 身份变量挂上了`, 'zawaluduo_identity');
        }
        if (data.assembleError) {
            record(false, `${id}: system prompt 能组装`, data.assembleError);
            continue;
        }
        if (typeof data.systemPrompt !== 'string') {
            info(`${id}: 跳过提示词内容断言`, '拿不到 live agent，无法 assemble');
            continue;
        }
        // 这一条就是 2026-12-01 那个缺陷的回归断言
        record(data.identityInPrompt === true, `${id}: 人设真的进了 system prompt`,
            data.identityInPrompt ? `首行「${firstLine.slice(0, 24)}」命中` : `提示词 ${data.systemPromptLength ?? 0} 字符里找不到「${firstLine.slice(0, 24)}」`);
        // 变量没插值时提示词里会留下字面量 {{name}}
        const leftover = /\{\{[a-z][a-z0-9_]*\}\}/.test(String(data.systemPrompt));
        record(!leftover, `${id}: 没有残留未替换的变量`,
            leftover ? '提示词里还有 {{…}}，变量没插值' : '干净');
    }
}

// ---------- 5. 可选：真跑一个回合 ----------

async function checkTurn(cookie, agents) {
    group('5. 回合（--turn）');
    if (!cookie) {
        info('跳过回合检查', '需要 --token');
        return;
    }
    if (!wantTurn) {
        info('跳过回合检查', '没给 --turn（跑一轮会花真钱）');
        return;
    }
    /**
     * `POST /schedule/run` 自 T2.6 起是**城主小钟**：单人、每日配额（默认 3）、不结算。
     * 所以这里必须指名一个居民——以前发 `{}` 是「跑全部」，那个语义已经没了。
     *
     * 选了 --agent 就用它，否则用第一个居民：只跑一个人，花费最小，也够验「能不能醒」。
     */
    const target = onlyAgent || (agents && agents[0]);
    if (!target) {
        record(false, '回合跑完', '世界里的居民列表是空的');
        return;
    }
    if (!onlyAgent && agents && agents.length > 1)
        info('回合对象', `只跑 ${target}（城主小钟是单人回合；要测别人请给 --agent）`);
    const res = await tryFetch(`${CONSOLE}/schedule/run`, {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ agent: target }),
    }, 600000);
    if (!res.ok) {
        record(false, '回合跑完', res.error);
        return;
    }
    if (res.status === 409) {
        // 配额用完 / 没这个人：不是「挂了」，是「这一轮没跑成」，要说清楚
        record(false, '回合跑完', `HTTP 409 ${res.text.slice(0, 160)}`);
        return;
    }
    if (res.status !== 200 || !res.json) {
        record(false, '回合跑完', `HTTP ${res.status} ${res.text.slice(0, 200)}`);
        return;
    }
    const list = Array.isArray(res.json.results) ? res.json.results : [];
    record(list.length > 0, '回合有结果', `${list.length} 条`);
    const wanted = onlyAgent ? list.filter((item) => item.agent === onlyAgent) : list;
    if (onlyAgent && !wanted.length) {
        record(false, `${onlyAgent}: 出现在回合结果里`, `结果里只有 ${list.map((item) => item.agent).join(', ')}`);
        return;
    }
    for (const item of wanted) {
        record(Boolean(item.ok), `${item.agent}: 被唤醒`, item.ok ? 'ok' : (item.error || 'no-events'));
    }
}

// ---------- 主流程 ----------

async function main() {
    if (!asJson)
        console.log(`THE WORLD 冒烟测试\n  世界根 ${root}\n  世界   ${worldId}\n  DSH    ${base}\n  网关   ${gateway}`);

    const layoutOk = checkLayout();
    const agents = layoutOk
        ? readdirSync(homesDir, { withFileTypes: true })
            .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
            .map((entry) => entry.name)
            .filter(validId)
            .sort()
            .filter((id) => !onlyAgent || id === onlyAgent)
        : [];

    if (expectGatewayDown) {
        // T59：负例只验「网关没起时不唤醒」；不跑服务端口/鉴权/身份/回合等正常模式断言。
        const cookie = await consoleLogin();
        await checkGatewayDown(cookie);
    }
    else {
        await checkServices();
        if (agents.length)
            await checkGatewayAuth(agents);

        const cookie = await consoleLogin();
        await checkIdentity(cookie, agents);
        await checkTurn(cookie, agents);
    }

    const failed = results.filter((item) => !item.ok);
    const passed = results.length - failed.length;

    if (asJson) {
        console.log(JSON.stringify({ ok: failed.length === 0, passed, failed: failed.length, results }, null, 2));
    }
    else {
        console.log(`\n${failed.length === 0 ? '全部通过' : '有失败'}：${passed} 通过，${failed.length} 失败`);
        if (failed.length) {
            console.log('\n失败项：');
            for (const item of failed)
                console.log(`  [${item.group}] ${item.name} — ${item.detail}`);
        }
    }
    // 用 exitCode 而不是 process.exit()：Windows 上 `process.exit()` 会在 stdout
    // 还没刷完时强拆 libuv handle，收尾阶段直接 `Assertion failed: !(handle->flags &
    // UV_HANDLE_CLOSING)` 崩掉（退出码 0xC0000409），把已经算好的结果盖成崩溃。
    // 设 exitCode 让事件循环自然收干，退出码语义不变。
    process.exitCode = failed.length === 0 ? 0 : 1;
}

main().catch((error) => {
    console.error(`冒烟测试自己崩了：${String(error && error.stack || error)}`);
    process.exitCode = 2;
});
