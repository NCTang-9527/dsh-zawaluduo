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
 *   POST   /world-start                            {"world":"…"}
 *   POST   /world-stop                             {"world":"…"}
 *   POST   /service-start | /service-stop          {"world":"…","id":"…"}
 *   GET    /agent?world=&agent=
 *   GET    /file?world=&scope=world|agent&agent=&path=
 *   PUT    /file?world=&scope=&agent=&path=          {"text":"…"}
 *   GET    /diary?world=&agent=&date=
 *   GET    /photo?world=&scope=&agent=&path=
 *   POST   /posts?world=&agent=                     {"text":"…"}
 *   DELETE /posts/<index>?world=&agent=
 *
 * 世界启停：先检测/启停常驻服务（gateway、reader、services.json 里的 commands），再管角色会话。
 */
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createConnection } from 'node:net';
import { homedir } from 'node:os';
import { basename, extname, join, resolve, sep, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    STATUS, REASON,
    addUsage, canManual, clampQuota, clockAllowedWhenOver, countManualUses,
    hasBeatBudget, isActivated, isOverBudget, manualLeft, nextAction,
    planBeat, plannedBeats, tokenGate, tokenUsageOf,
} from './lib/timetable.mjs';
import {
    archiveOldRosters, beatOf, buildRosterView, closeBeat, fileDeadLetter, listBeats, loadDeadLetters,
    loadLegacySlots, loadRoster, openBeat, recentRosterDays, recordEntry,
} from './lib/roster.mjs';
import {
    activeDays, buildFacts, checkpointDays, hasCheckpoint, readCheckpoint,
    readDiary as readDiaryFile, relativeDayWord, renderFacts, renderFactsForAgent,
    shouldCheckpointOnPressure, staleCheckpoints, writeCheckpoint,
} from './lib/checkpoint.mjs';
import {
    DEFAULT_AUTO_RECONNECT, DEFAULT_RECONNECT_LIMIT, HEALTH,
    healthOf, markReconnected, reconnectBudget, shouldAutoReconnect,
} from './lib/session-health.mjs';
import { audit, auditDays, budgetAudit, needsAudit, readAudit } from './lib/audit.mjs';
import {
    describeGap, describeMoment, humanizeGap, renderTimeBlock,
} from './lib/clockface.mjs';
import { mergeCityLordSection } from './lib/citylord.mjs';
import { debtLine, mergeRulesSection } from './lib/rules.mjs';
import { placesForOverview } from './lib/world-places.mjs';
import { autoRoads } from './lib/map-layout.mjs';
import { externalChannel, primaryAgentOf } from './lib/primary.mjs';
import {
    SUMMARY_KINDS, buildTurnFacts, packForPrompt, readSummaryForPrompt, renderTurnSummary,
    summaryName,
} from './lib/turn-summary.mjs';
import {
    dueReminders, markHintShown, markRemindersFired, readPromises, renderDailyPromiseHint, renderReminders,
} from '../gateway/promises.mjs';// T15a：**收尾只有一个实现**。插件超时收尾以前自己写 `closedAt`，绕过引擎，
// 于是「超时的那一拍」米不扣、租不收（二阶 §0-3）。现在两边都调这个函数。
import {
    closeTurnOnDisk,
    ensureCity,
    migrateEconomyShape,
    readCity,
    reconcileCity,
    resolveEconomy,
    restockShops,
    updateEconomy,
    updateShops,
} from '../gateway/world.mjs';
import { clearFault, healthFaults, recordFault } from './lib/faults.mjs';
import { appendLine as appendJsonlLine } from './lib/store.mjs';
import {
    appendTranscript, expiredDays, groupTurns, makeRecord, renderTurn, textOfContent,
} from './lib/transcript.mjs';
import { economyPreview, hungerLine } from './lib/economy.mjs';
import {
    alreadyPromoted, appendEntry, buildInput, countEntries, daysInWindow, extractEntry,
    isValidTopic, lorePath, nextWindow, parseEntries, promotionBlock, readState, validateEntries,
} from './lib/chronicle.mjs';
import { chatIdOf, makeRef, readByRef } from './lib/memory-search.mjs';
import { renderUnreadLines } from './lib/unread.mjs';
import {
    backupDir as layoutBackupDir,
    chronicleDir as layoutChronicleDir,
    chronicleFile as layoutChronicleFile,
    chronicleStateFile as layoutChronicleStateFile,
    dataDir as layoutDataDir,
    sessionArchiveDir as layoutSessionArchiveDir,
    deadLetterFile as layoutDeadLetterFile,
    diaryFile as layoutDiaryFile,
    fogMarkerFile as layoutFogMarkerFile,
    faultsFile as layoutFaultsFile,
    homeDir as layoutHomeDir,
    homeFile as layoutHomeFile,
    outboxFile as layoutOutboxFile,
    transcriptDir as layoutTranscriptDir,
    transcriptFile as layoutTranscriptFile,
    watchDir as layoutWatchDir,
    homesDirOf as layoutHomesDir,
    logDir as layoutLogDir,
    postsFile as layoutPostsFile,
    rootConfigFile as layoutRootConfigFile,
    rootSettingsFile as layoutRootSettingsFile,
    rosterFile as layoutRosterFile,
    runFile as layoutRunFile,
    serviceLogFile as layoutServiceLogFile,
    seenFile as layoutSeenFile,
    spendFile as layoutSpendFile,
    trashDir as layoutTrashDir,
    trashEntry as layoutTrashEntry,
    turnSummaryDir as layoutTurnSummaryDir,
    turnSummaryFile as layoutTurnSummaryFile,
    turnFile as layoutTurnFile,
    usageFile as layoutUsageFile,
    legacySlotsFile as layoutLegacySlotsFile,
    workspaceDir as layoutWorkspaceDir,
    parseHomePath,
    sharedDir as layoutSharedDir,
    sharedFile as layoutSharedFile,
    worldDir as layoutWorldDir,
    worldFile as layoutWorldFile,
    worldMetaFile as layoutWorldMetaFile,
    worldsDir as layoutWorldsDir,
    isValidDay,
} from './lib/layout.mjs';
import { RELATION_WINDOW_DAYS, buildRelations, renderRelations } from './lib/relations.mjs';
import { appendSay, readSays, renderSaysForDiary } from './lib/says.mjs';
import { rotationDue, rotatedMeta, shouldCompactAfterSummary, shouldQueueRotation, shouldRotateSession } from './lib/session-rotate.mjs';
import { archiveReportName, selectArchivable } from './lib/session-archive.mjs';
import { chooseModel, pickModelSelection } from './lib/models.mjs';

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

function worldsRoot() {
    const root = baseRoot();
    return root ? layoutWorldsDir(root) : undefined;
}

function worldDir(id) {
    return layoutWorldDir(baseRoot(), id);
}

function agentDir(world, agent) {
    return layoutHomeDir(baseRoot(), world, agent);
}

function validId(value) {
    return typeof value === 'string' && /^[\w.-]+$/.test(value) && value !== '.' && value !== '..';
}

/** 去掉 UTF-8 BOM：Windows 上 PowerShell 5.1 的 `Set-Content -Encoding UTF8` 会写。 */
function stripBom(text) {
    return text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
}

function readJson(file) {
    try {
        return JSON.parse(stripBom(readFileSync(file, 'utf8')));
    }
    catch {
        return undefined;
    }
}

/**
 * 原子写：临时文件 → rename。
 *
 * 控制台和调度器都在写世界文件，而引擎随时可能在读同一个文件。
 * `writeFileSync` 直写会让读者看到半截 JSON（`readJson` 静默返回 undefined，
 * 看起来就像「回合没了」「世界被重置」）。rename 在同一卷上是原子的。
 */
function writeFileAtomic(file, text) {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.tmp-${process.pid}`;
    writeFileSync(tmp, text, 'utf8');
    renameSync(tmp, file);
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
    // 这个函数里已经有 `world` / `id`，直接用 layout 的 (root, world, agent) 形式
    const homePath = (name) => layoutHomeFile(root, world, id, name);
    if (!existsSync(homePath('agent.json')))
        writeFileSync(homePath('agent.json'), JSON.stringify({
            schemaVersion: 2, id, name: name || id, color: '#c9a227', role: 'resident', createdAt: now,
            ...(model ? { model } : {}),
        }, null, 2) + '\n');
    if (!existsSync(homePath('persona.md')))
        writeFileSync(homePath('persona.md'), `# ${name || id}\n\n（在这里写她是谁。）\n`);
    if (!existsSync(homePath('who.md')))
        writeFileSync(homePath('who.md'), `# ${name || id}\n\n名字：${name || id}\n称呼：\n一句话：\n`);
    // prompt.md 必须先落地：控制台的「提示词」页 GET/PUT 都按文件存在判断，
    // 少了这个文件那一页会 404（和当初漏写 token 是同一类同源 bug）。
    if (!existsSync(homePath('prompt.md')))
        writeFileSync(homePath('prompt.md'), `# 你眼里的世界\n\n（她自己的视角：规则、地名、人物。会写进系统提示。）\n`);
    const token = randomBytes(24).toString('hex');
    mkdirSync(join(root, 'tokens'), { recursive: true });
    writeFileSync(join(root, 'tokens', `${id}.token`), token + '\n', { mode: 0o600 });
    writeFileSync(homePath('.gateway-token'), token + '\n', { mode: 0o600 });
    return { id, name: name || id, token, home, workspace: layoutWorkspaceDir(root, world, id) };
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
    const dir = layoutHomesDir(baseRoot(), world);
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
    const meta = readJson(layoutWorldMetaFile(baseRoot(), world)) ?? {};
    return {
        id: world,
        name: typeof meta.name === 'string' ? meta.name : world,
        createdAt: meta.createdAt,
        state: meta.state === 'running' ? 'running' : 'stopped',
        stateAt: meta.stateAt,
    };
}

function setWorldState(world, state) {
    const file = layoutWorldMetaFile(baseRoot(), world);
    const meta = readJson(file) ?? {};
    writeFileSync(file, JSON.stringify({ ...meta, state, stateAt: new Date().toISOString() }, null, 2) + '\n', 'utf8');
}

/** 删角色：家目录移到 trash，token 删掉，可恢复 */
function removeAgentData(world, agent) {
    const root = baseRoot();
    const home = agentDir(world, agent);
    if (!root || !existsSync(home))
        return false;
    mkdirSync(layoutTrashDir(root), { recursive: true });
    // 回收站名字里带冒号会被 Windows 拒绝：先把 ISO 时间里的 `:` 与 `.` 换成 `-`
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    renameSync(home, layoutTrashEntry(root, world, agent, stamp));
    const token = join(root, 'tokens', `${agent}.token`);
    if (existsSync(token))
        rmSync(token, { force: true });
    return true;
}

// ---------- 世界服务：检测 + 启停 ----------

const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url));
/** 启动后等就绪的时间；起一个 HTTP 服务通常 1–2 秒 */
const SERVICE_READY_MS = 10000;
const SERVICE_STOP_MS = 6000;
/** 正在启停的世界：连点两次不能起两个进程 */
const worldOps = new Set();

function resolveMaybe(value) {
    if (typeof value !== 'string' || !value.trim())
        return undefined;
    const raw = value.trim();
    return raw.startsWith('~') ? join(homedir(), raw.slice(1)) : resolve(raw);
}

function firstExisting(candidates) {
    for (const candidate of candidates) {
        if (candidate && existsSync(candidate))
            return candidate;
    }
    return undefined;
}

function runFile(world, service) {
    return layoutRunFile(baseRoot(), world, service);
}

function logFile(world, service) {
    return layoutServiceLogFile(baseRoot(), world, service);
}

function readPidRecord(world, service) {
    const record = readJson(runFile(world, service));
    if (!record || !Number.isInteger(record.pid) || record.pid <= 0)
        return undefined;
    return record;
}

function pidAlive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch {
        return false;
    }
}

/** 端口能不能连上：连上就算活着（HTTP 401 也算） */
function tcpOpen(host, port, timeout = 700) {
    return new Promise((resolveProbe) => {
        let done = false;
        const socket = createConnection({ host: host || '127.0.0.1', port });
        const finish = (value) => {
            if (done)
                return;
            done = true;
            try {
                socket.destroy();
            }
            catch { /* ignore */ }
            resolveProbe(value);
        };
        socket.setTimeout(timeout);
        socket.once('connect', () => finish(true));
        socket.once('timeout', () => finish(false));
        socket.once('error', () => finish(false));
    });
}

/** 没有端口就探 HTTP：有响应（哪怕 401/403）就说明服务是活的 */
async function httpAlive(url, timeout = 900) {
    try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeout);
        try {
            await fetch(url, { signal: controller.signal });
            return true;
        }
        finally {
            clearTimeout(timer);
        }
    }
    catch {
        return false;
    }
}

function nodeBinary(config) {
    const explicit = resolveMaybe(config.node);
    if (explicit && existsSync(explicit))
        return { command: explicit, env: {} };
    const envNode = resolveMaybe(process.env.ZAWALUDUO_NODE);
    if (envNode && existsSync(envNode))
        return { command: envNode, env: {} };
    // 桌面版的 execPath 是 Electron，加这个变量才按 node 跑
    if (process.versions.electron)
        return { command: process.execPath, env: { ELECTRON_RUN_AS_NODE: '1' } };
    return { command: process.execPath, env: {} };
}

function servicesConfig(world) {
    const root = baseRoot();
    if (!root)
        return { commands: [] };
    const rootLevel = readJson(layoutRootConfigFile(root, 'services.json')) ?? {};
    const worldLevel = readJson(worldPath(world, 'services.json')) ?? {};
    const commands = [
        ...(Array.isArray(rootLevel.commands) ? rootLevel.commands : []),
        ...(Array.isArray(worldLevel.commands) ? worldLevel.commands : []),
    ];
    return { ...rootLevel, ...worldLevel, commands };
}

/**
 * 自动检测这个世界有哪些服务：网关、窗户、以及 services.json 里声明的命令。
 * 返回的描述不碰进程，只描述「是什么、怎么起、开没开」。
 */
function detectServices(world) {
    const root = baseRoot();
    if (!root)
        return [];
    const config = servicesConfig(world);
    const node = nodeBinary(config);
    const services = [];

    // 能力网关：有 gateway.json 就算配置好了
    const gateway = config.gateway && typeof config.gateway === 'object' ? config.gateway : {};
    const gatewayConfig = firstExisting([
        resolveMaybe(gateway.config),
        layoutRootConfigFile(root, 'gateway.json'),
        worldPath(world, 'gateway.json'),
        join(worldDir(world), 'gateway', 'config.json'),
    ]);
    const gatewayScript = firstExisting([
        resolveMaybe(gateway.script),
        join(dirname(PLUGIN_DIR), 'gateway', 'server.mjs'),
        join(root, 'gateway', 'server.mjs'),
    ]);
    const gatewayRaw = gatewayConfig ? (readJson(gatewayConfig) ?? {}) : {};
    const gatewayHost = String(gateway.host || gatewayRaw.bind || '127.0.0.1');
    const gatewayPort = Number(gateway.port || gatewayRaw.port || 8787);
    services.push({
        id: 'gateway',
        name: gateway.name || '能力网关',
        kind: 'builtin',
        available: Boolean(gatewayScript && gatewayConfig),
        enabled: gateway.enabled !== false && Boolean(gatewayScript && gatewayConfig),
        reason: !gatewayScript
            ? '找不到 gateway/server.mjs'
            : (!gatewayConfig
                ? '没有 gateway.json（网关配置），先在「根目录」里配好'
                : (gateway.enabled === false ? '已禁用：services.json 里 gateway.enabled 为 false' : undefined)),
        command: node.command,
        args: gatewayScript && gatewayConfig ? [gatewayScript, '--config', gatewayConfig] : [],
        cwd: gatewayScript ? dirname(gatewayScript) : root,
        env: node.env,
        host: gatewayHost,
        port: Number.isFinite(gatewayPort) && gatewayPort > 0 ? gatewayPort : 8787,
        healthUrl: undefined,
        logFile: logFile(world, 'gateway'),
        pidFile: runFile(world, 'gateway'),
    });

    // 世界窗户（只读网页）：显式打开才随世界启停
    const reader = config.reader && typeof config.reader === 'object' ? config.reader : {};
    const readerScript = firstExisting([
        resolveMaybe(reader.script),
        join(dirname(PLUGIN_DIR), 'server', 'server.mjs'),
        join(root, 'server', 'server.mjs'),
    ]);
    const readerPort = Number(reader.port || 8080);
    const readerHost = String(reader.host || '127.0.0.1');
    const readerRoot = resolveMaybe(reader.root) ?? worldDir(world);
    const readerOn = reader.enabled === true && Boolean(readerScript);
    services.push({
        id: 'reader',
        name: reader.name || '世界窗户',
        kind: 'builtin',
        available: Boolean(readerScript),
        enabled: readerOn,
        reason: reader.enabled === true
            ? (readerScript ? undefined : '找不到 server/server.mjs')
            : '未启用：services.json 里把 reader.enabled 设为 true 才会随世界启停',
        command: node.command,
        args: readerScript ? [readerScript, '--root', readerRoot, '--port', String(readerPort), '--host', readerHost] : [],
        cwd: readerScript ? dirname(readerScript) : root,
        env: node.env,
        host: readerHost,
        port: Number.isFinite(readerPort) && readerPort > 0 ? readerPort : 8080,
        healthUrl: `http://${readerHost}:${Number.isFinite(readerPort) && readerPort > 0 ? readerPort : 8080}/health`,
        logFile: logFile(world, 'reader'),
        pidFile: runFile(world, 'reader'),
    });

    // 朋友圈（moments）：有 moments.json 就算配置好了；agent 发帖、外部可看
    const moments = config.moments && typeof config.moments === 'object' ? config.moments : {};
    const momentsConfig = firstExisting([
        resolveMaybe(moments.config),
        layoutRootConfigFile(root, 'moments.json'),
        worldPath(world, 'moments.json'),
    ]);
    const momentsScript = firstExisting([
        resolveMaybe(moments.script),
        join(dirname(PLUGIN_DIR), 'moments', 'server.mjs'),
        join(root, 'moments', 'server.mjs'),
    ]);
    const momentsRaw = momentsConfig ? (readJson(momentsConfig) ?? {}) : {};
    const momentsPort = Number(moments.port || momentsRaw.port || 8790);
    const momentsHost = String(moments.host || momentsRaw.bind || '127.0.0.1');
    services.push({
        id: 'moments',
        name: moments.name || '朋友圈',
        kind: 'builtin',
        available: Boolean(momentsScript && momentsConfig),
        enabled: moments.enabled !== false && Boolean(momentsScript && momentsConfig),
        reason: !momentsScript
            ? '找不到 moments/server.mjs'
            : (!momentsConfig
                ? '没有 moments.json（朋友圈配置）'
                : (moments.enabled === false ? '已禁用：services.json 里 moments.enabled 为 false' : undefined)),
        command: node.command,
        args: momentsScript && momentsConfig ? [momentsScript, '--config', momentsConfig] : [],
        cwd: momentsScript ? dirname(momentsScript) : root,
        env: node.env,
        host: momentsHost,
        port: Number.isFinite(momentsPort) && momentsPort > 0 ? momentsPort : 8790,
        healthUrl: undefined,
        logFile: logFile(world, 'moments'),
        pidFile: runFile(world, 'moments'),
    });

    // services.json 里声明的额外命令（QQ 网关之类以后挂这里）
    for (const item of config.commands) {
        if (!item || typeof item !== 'object' || !validId(item.id))
            continue;
        const command = String(item.command ?? '').trim();
        const port = Number(item.port);
        services.push({
            id: item.id,
            name: typeof item.name === 'string' && item.name ? item.name : item.id,
            kind: 'command',
            available: Boolean(command),
            enabled: item.enabled === true,
            reason: !command
                ? '缺少 command'
                : (item.enabled === true ? undefined : '未启用：把这条命令的 enabled 设为 true 才随世界启停'),
            command,
            args: Array.isArray(item.args) ? item.args.map((arg) => String(arg)) : [],
            cwd: resolveMaybe(item.cwd) ?? root,
            env: { ...node.env, ...(item.env && typeof item.env === 'object' ? item.env : {}) },
            host: typeof item.host === 'string' ? item.host : undefined,
            port: Number.isFinite(port) && port > 0 ? port : undefined,
            healthUrl: typeof item.healthUrl === 'string' ? item.healthUrl : undefined,
            logFile: logFile(world, item.id),
            pidFile: runFile(world, item.id),
        });
    }

    return services;
}

/** 一个服务现在的样子：不启动任何东西，只探测 */
async function describeService(world, service) {
    const record = readPidRecord(world, service.id);
    const owned = Boolean(record) && pidAlive(record.pid);
    let reachable = false;
    if (service.port)
        reachable = await tcpOpen(service.host, service.port);
    else if (service.healthUrl)
        reachable = await httpAlive(service.healthUrl);
    const running = owned || reachable;
    const external = !owned && reachable;
    let status = 'stopped';
    if (!service.available)
        status = 'unavailable';
    else if (owned && service.port && !reachable)
        status = 'starting';
    else if (external)
        status = 'external';
    else if (running)
        status = 'running';
    return {
        id: service.id,
        name: service.name,
        kind: service.kind,
        available: service.available,
        enabled: service.enabled,
        reason: service.reason,
        host: service.host,
        port: service.port,
        healthUrl: service.healthUrl,
        log: service.logFile,
        running,
        external,
        pid: owned ? record.pid : undefined,
        startedAt: owned ? record.at : undefined,
        status,
    };
}

function logTail(service, max = 600) {
    try {
        return readFileSync(service.logFile, 'utf8').slice(-max).trim();
    }
    catch {
        return '';
    }
}

/**
 * 等我们刚起的那个进程就绪：它还活着 + 端口/health 能连上。
 * 它先死了而端口却是通的，说明端口被别人占了，不能算启动成功。
 */
async function waitServiceReady(world, service, pid, timeout) {
    const probe = service.port
        ? () => tcpOpen(service.host, service.port)
        : (service.healthUrl ? () => httpAlive(service.healthUrl) : async () => true);
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
        if (!pidAlive(pid))
            return { ready: false, conflict: Boolean(service.port || service.healthUrl) && await probe() };
        if (await probe())
            return { ready: true, conflict: false };
        await new Promise((wake) => setTimeout(wake, 300));
    }
    return { ready: false, conflict: false };
}

async function startService(world, service) {
    const before = await describeService(world, service);
    if (before.running)
        return { ...before, ok: true, already: true };
    if (!service.available)
        return { ...before, ok: false, error: service.reason || '服务不可用' };

    mkdirSync(dirname(service.logFile), { recursive: true });
    mkdirSync(dirname(service.pidFile), { recursive: true });
    let descriptor;
    try {
        descriptor = openSync(service.logFile, 'a');
    }
    catch (error) {
        return { ...before, ok: false, status: 'failed', error: `打不开日志文件：${String(error && error.message || error)}` };
    }

    let spawnedPid;
    let spawnError;
    try {
        const child = spawn(service.command, service.args, {
            cwd: service.cwd,
            env: { ...process.env, ...service.env },
            detached: true,
            windowsHide: true,
            stdio: ['ignore', descriptor, descriptor],
        });
        child.on('error', (error) => { spawnError = error; });
        child.unref();
        spawnedPid = child.pid;
        writeFileSync(service.pidFile, JSON.stringify({
            pid: spawnedPid,
            at: new Date().toISOString(),
            command: service.command,
            args: service.args,
        }, null, 2) + '\n', 'utf8');
    }
    catch (error) {
        return { ...before, ok: false, status: 'failed', error: String(error && error.message || error) };
    }
    finally {
        try {
            closeSync(descriptor);
        }
        catch { /* 已经关过 */ }
    }

    const waited = Number.isInteger(spawnedPid)
        ? await waitServiceReady(world, service, spawnedPid, SERVICE_READY_MS)
        : { ready: false, conflict: false };
    const after = await describeService(world, service);
    if (waited.ready)
        return { ...after, ok: true };

    // 进程还活着只是没就绪：留着 pid，才能停得掉
    const spawnedAlive = Number.isInteger(spawnedPid) && pidAlive(spawnedPid);
    if (!spawnedAlive) {
        try {
            rmSync(service.pidFile, { force: true });
        }
        catch { /* ignore */ }
    }
    return {
        ...after,
        ok: false,
        status: waited.conflict ? 'occupied' : (spawnedAlive ? 'starting' : 'failed'),
        error: waited.conflict
            ? `端口 ${service.port} 被别的进程占用了`
            : (spawnedAlive
                ? '启动超时：进程还活着，但端口还没就绪'
                : ((spawnError && String(spawnError.message || spawnError)) || logTail(service) || '启动后没有就绪')),
    };
}

async function killProcessTree(pid) {
    if (!pidAlive(pid))
        return true;
    if (process.platform === 'win32') {
        // 先试整棵树（服务可能自己再开子进程）；受限环境里 taskkill 可能起不来，
        // 所以无论它成不成，下面都还要直接 terminate 一次
        await new Promise((resolveKill) => {
            let settled = false;
            const done = () => {
                if (!settled) {
                    settled = true;
                    resolveKill();
                }
            };
            try {
                const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
                killer.on('error', done);
                killer.on('exit', done);
                setTimeout(done, 3000);
            }
            catch {
                done();
            }
        });
        if (!pidAlive(pid))
            return true;
        try {
            process.kill(pid);
        }
        catch { /* 已经没了 */ }
        await new Promise((wake) => setTimeout(wake, 600));
        if (!pidAlive(pid))
            return true;
        try {
            process.kill(pid, 'SIGKILL');
        }
        catch { /* 已经没了 */ }
    }
    else {
        try {
            process.kill(-pid, 'SIGTERM');
        }
        catch {
            try {
                process.kill(pid, 'SIGTERM');
            }
            catch { /* 已经没了 */ }
        }
        await new Promise((wake) => setTimeout(wake, 1200));
        if (pidAlive(pid)) {
            try {
                process.kill(-pid, 'SIGKILL');
            }
            catch {
                try {
                    process.kill(pid, 'SIGKILL');
                }
                catch { /* 已经没了 */ }
            }
        }
    }
    return !pidAlive(pid);
}

async function stopService(world, service) {
    const before = await describeService(world, service);
    if (!before.running) {
        try {
            rmSync(service.pidFile, { force: true });
        }
        catch { /* ignore */ }
        return { ...before, ok: true, already: true, status: 'stopped' };
    }
    if (!before.pid) {
        return {
            ...before,
            ok: false,
            status: 'external',
            error: `${service.port ? `端口 ${service.port} ` : ''}上的${service.name}不是这个控制台启动的，请手动停`,
        };
    }

    await killProcessTree(before.pid);
    const deadline = Date.now() + SERVICE_STOP_MS;
    while (Date.now() < deadline) {
        const state = await describeService(world, service);
        if (!state.running)
            break;
        await new Promise((wake) => setTimeout(wake, 250));
    }
    try {
        rmSync(service.pidFile, { force: true });
    }
    catch { /* ignore */ }
    const after = await describeService(world, service);
    return {
        ...after,
        ok: !after.running,
        status: after.running ? 'stopping' : 'stopped',
        error: after.running ? '进程还没退干净' : undefined,
    };
}

async function serviceStates(world) {
    const states = [];
    for (const service of detectServices(world))
        states.push(await describeService(world, service));
    return states;
}

/** 启停都串行化：同一个世界同时只允许一次操作 */
async function startServicesLocked(world) {
    if (worldOps.has(world))
        return { busy: true, results: [] };
    worldOps.add(world);
    try {
        const results = [];
        for (const service of detectServices(world).filter((item) => item.enabled))
            results.push(await startService(world, service));
        return { busy: false, results };
    }
    finally {
        worldOps.delete(world);
    }
}

async function stopServicesLocked(world) {
    if (worldOps.has(world))
        return { busy: true, results: [] };
    worldOps.add(world);
    try {
        const results = [];
        for (const service of detectServices(world)) {
            const state = await describeService(world, service);
            if (!state.running)
                continue;
            // 不是我们起的进程：留在那儿，只记一笔，不当成失败
            if (!state.pid) {
                results.push({ ...state, ok: true, skipped: 'external', reason: '外部启动的进程，未处理' });
                continue;
            }
            results.push(await stopService(world, service));
        }
        return { busy: false, results };
    }
    finally {
        worldOps.delete(world);
    }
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

/** 控制台不伺候的路径：点开头的（.dsh/、.gateway-token…）和 workspace/ */
function isHiddenPath(relPath) {
    if (typeof relPath !== 'string' || !relPath)
        return true;
    if (relPath === 'workspace' || relPath.startsWith('workspace/'))
        return true;
    return relPath.split('/').some((part) => part.startsWith('.'));
}

function scopeRoot(world, scope, agent) {
    if (scope === 'world')
        return layoutSharedDir(baseRoot(), world);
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

/** 房间里的角色身份文件：属于角色，不属于世界；世界层不展示 */
const ROOM_IDENTITY_FILES = new Set(['我是谁.md', 'who.md', 'persona.md', 'prompt.md']);

/** 世界层的内容：设定（lore）、房间（room 顶层 md），并把身份文件挑出来 */
function worldFileList(world) {
    const lore = [];
    listMarkdown(layoutSharedFile(baseRoot(), world, 'lore'), 'lore', 0, lore, 'lore');
    const room = [];
    listMarkdown(layoutSharedFile(baseRoot(), world, 'room'), 'room', 0, room, 'room', 0);
    const roomDocs = [];
    const roomIgnored = [];
    for (const item of room) {
        if (ROOM_IDENTITY_FILES.has(item.name))
            roomIgnored.push(item.name);
        else
            roomDocs.push(item);
    }
    return { lore, roomDocs, roomIgnored };
}

/** 世界主文件（shared/world.md）：可能还没写 */
function worldDocInfo(world) {
    const file = layoutSharedFile(baseRoot(), world, 'world.md');
    let bytes = 0;
    try {
        if (existsSync(file))
            bytes = statSync(file).size;
    }
    catch { /* ignore */ }
    return { path: 'world.md', exists: existsSync(file), bytes };
}

// ---------- 编年史（世界大事记，按天一个文件） ----------

const CHRONICLE_DAY = /^\d{4}-\d{2}-\d{2}$/;

function chronicleDir(world) {
    return layoutChronicleDir(baseRoot(), world);
}
function chronicleFile(world, day) {
    return layoutChronicleFile(baseRoot(), world, day);
}
/** 有编年史的日子，新的在前。 */
function chronicleDays(world) {
    try {
        return readdirSync(chronicleDir(world))
            .filter((name) => name.endsWith('.md') && CHRONICLE_DAY.test(name.slice(0, -3)))
            .map((name) => name.slice(0, -3))
            .sort()
            .reverse();
    }
    catch {
        return [];
    }
}
function readChronicle(world, day) {
    if (!CHRONICLE_DAY.test(String(day ?? '')))
        return undefined;
    return readTextSafe(chronicleFile(world, day));
}
/**
 * 追加一条。格式固定成「时间段 · 参与者 + 起因/经过/结果/证据」，
 * 证据是 memory ref（m1.…），方便点回原文。
 *
 * T33：实现搬到 `lib/chronicle.mjs` 的 `appendEntry`——**观察者（agent/watch.js）
 * 也要用同一个写入口**，而它拿不到这个文件的闭包。锚点也由那边生成。
 */
function appendChronicle(world, entry) {
    return appendEntry({ root: baseRoot(), world, entry }).file;
}

// ---------- T33：编年史自动写（D-63） ----------

/** 观察者写完一条要多久：它没有回合协议，只能等它落盘——**轮询**，别拍一个固定睡眠。 */
const CHRONICLE_POLL_MS = 3000;
const CHRONICLE_WAIT_MS = 150_000;

/** 最近这些天里，世界里哪些天有动静（有事件）。 */
function activityDaysOf(world, keep = 14) {
    const seen = new Set();
    for (const event of readJsonLines(worldPath(world, 'events.jsonl'))) {
        const day = String(event?.at ?? '').slice(0, 10);
        if (CHRONICLE_DAY.test(day))
            seen.add(day);
    }
    return [...seen].sort().slice(-keep);
}

/**
 * 某天的对话，**带 ref**。
 *
 * ref 由代码算好贴进输入：观察者不走网关（D-14），它没有 `memory_find`；
 * 而「没有证据的条目不许进编年史」只有在 ref 可信时才立得住。
 * 模型只负责挑，不负责造。
 */
function chronicleTurnsOf(world, day) {
    const root = baseRoot();
    const turns = [];
    for (const person of listAgents(world)) {
        for (const record of readJsonLines(layoutTranscriptFile(root, world, person.id, day))) {
            const text = String(record?.text ?? '');
            if (!text)
                continue;
            turns.push({
                who: record.role === 'user' ? '城主' : person.name,
                text,
                ref: makeRef({ kind: 'chat', id: chatIdOf(record), text }),
                at: record.at,
            });
        }
    }
    return turns.sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

/** 观察者会话：有就复用，没有就建一次（D-18：失败就记 fault 并跳过当天）。 */
async function ensureWatchSession(ctx) {
    const root = baseRoot();
    const home = layoutWatchDir(root);
    const metaFile = join(home, 'agent.json');
    const meta = readJsonSafe(metaFile) ?? {};
    if (meta.sessionId)
        return { ok: true, sessionId: meta.sessionId, created: false };
    mkdirSync(home, { recursive: true });
    const created = await createAgentSession(ctx, home, '观察者', 'watch');
    writeFileAtomic(metaFile, JSON.stringify({
        ...meta,
        name: '观察者',
        presetId: 'watch',
        workspaceId: created.workspaceId,
        sessionId: created.sessionId,
        createdAt: new Date().toISOString(),
    }, null, 2) + '\n');
    return { ok: true, sessionId: created.sessionId, created: true };
}

/** 游标推进（那天没活动 / 已经写过）。 */
function advanceChronicleCursor(world, day) {
    writeFileAtomic(layoutChronicleStateFile(baseRoot(), world), JSON.stringify({
        lastDay: day,
        updatedAt: new Date().toISOString(),
    }, null, 2) + '\n');
}

/**
 * 给观察者的那一段话。
 *
 * 三个「不要」都是踩过的坑的预防：不要编 ref、不要写动机、不要为了凑数写。
 */
function chroniclePrompt(day, input) {
    return [
        `你是这个世界的观察者。下面是 ${day} 这一天的事实摘要。`,
        '',
        '请把它写成编年史。规则（违反任何一条，这一条就会被丢掉）：',
        '1. 每一条用 `chronicle_append` 工具写一次，参数：day、period（如 19:40–20:10）、who（如「鲸鲸 ↔ probeagent」）、cause / middle / result（起因 / 经过 / 结果，各一句）、refs。',
        '2. `refs` 只能从下面摘要里方括号中的 `m1.…` 里挑，**至少一条**。不要自己造 ref——造出来的会被校验拦掉，整条作废。',
        '3. 只写发生过什么。不揣测动机、不评价、不加戏、不写「她心里想」。',
        '4. 如果这一天没有任何值得记的事，就**什么都不要写**，只回一句「无」。',
        '',
        '事实摘要：',
        input,
    ].join('\n');
}

/**
 * 跑一次编年史（T33）。
 *
 * 增量、可重试、只写有证据的条目：
 *   - 窗口来自 `nextWindow`（写昨天及以前，不重写历史）；
 *   - 没有活动就只推进游标，**不生成空文件**；
 *   - 模型写完抽全部新条目的 ref 回读，读不回来的**整条删掉**并记 `chronicle:write`；
 *   - 失败重试一次，仍失败记 fault、当天不写（次日窗口自然补上）。
 */
/**
 * 编年史正在跑（定时器与手动触发共用一把锁）。
 *
 * 为什么需要：观察者只有一个会话，两次 run 叠在一起会互相排队——
 * 前一次的 150 秒等待全花在后一次的消息上，于是两边都报「没写出来」。
 */
let chronicleRunning = false;

async function runChronicle(ctx, world, { day, force = false } = {}) {
    const root = baseRoot();
    if (!root)
        return { ok: false, error: 'CONFIG_REQUIRED' };
    if (day && !CHRONICLE_DAY.test(String(day)))
        return { ok: false, error: 'BAD_DAY' };
    if (chronicleRunning)
        return { ok: false, error: 'BUSY', message: '上一次编年史还没跑完' };
    chronicleRunning = true;
    try {
        return await runChronicleLocked(ctx, world, { day, force });
    }
    finally {
        chronicleRunning = false;
    }
}

async function runChronicleLocked(ctx, world, { day, force = false } = {}) {
    const root = baseRoot();
    const state = readState(root, world);
    const window = day
        ? { from: day, to: day }
        : nextWindow({ lastDay: state.lastDay, today: localDay(), activityDays: activityDaysOf(world) });
    if (!window)
        return { ok: true, skipped: 'NO_WINDOW', lastDay: state.lastDay ?? null };

    const watch = await ensureWatchSession(ctx);
    if (!watch.sessionId) {
        recordFault(root, { key: 'chronicle:write', text: `${world}: 观察者会话建不起来` });
        return { ok: false, error: 'NO_WATCH_SESSION' };
    }

    const results = [];
    for (const target of daysInWindow(window)) {
        const events = readJsonLines(worldPath(world, 'events.jsonl'))
            .filter((event) => String(event?.at ?? '').slice(0, 10) === target);
        const turns = chronicleTurnsOf(world, target);
        const existing = parseEntries(readChronicle(world, target) ?? '');
        const before = existing.length;
        if (!events.length && !turns.length) {
            results.push({ day: target, skipped: 'NO_ACTIVITY' });
            advanceChronicleCursor(world, target);
            continue;
        }
        if (!force && before > 0) {
            results.push({ day: target, skipped: 'ALREADY', entries: before });
            advanceChronicleCursor(world, target);
            continue;
        }

        const input = buildInput({ day: target, people: listAgents(world), events, turns });
        const prompt = chroniclePrompt(target, input);
        let wake = await wakeAgent(ctx, watch.sessionId, prompt, 0);
        if (!wake?.ok) {
            // 失败重试一次（D-63）。观察者可能刚好在忙上一件事。
            await new Promise((done) => setTimeout(done, 3000));
            wake = await wakeAgent(ctx, watch.sessionId, prompt, 0);
        }
        if (!wake?.ok) {
            recordFault(root, { key: 'chronicle:write', text: `${world}/${target}: 叫不醒观察者（${wake?.error ?? 'wake-failed'}）` });
            results.push({ day: target, error: 'WAKE_FAILED' });
            continue;
        }
        // 等它写完：**轮询文件**，不要拍一个固定睡眠。
        // 第一版写死 45 秒，结果观察者写得慢一点就「entries: 0」，而文件里其实有——
        // 那种「代码说没写、盘上明明有」的不一致比慢更糟。
        const deadline = Date.now() + CHRONICLE_WAIT_MS;
        while (Date.now() < deadline) {
            await new Promise((done) => setTimeout(done, CHRONICLE_POLL_MS));
            if (parseEntries(readChronicle(world, target) ?? '').filter((entry) => entry.anchor).length > before)
                break;
        }

        const after = readChronicle(world, target) ?? '';
        const all = parseEntries(after).filter((entry) => entry.anchor);
        const fresh = all.slice(before);
        const verdict = validateEntries(fresh, (ref) => readByRef({ root, world, ref }).ok);
        if (!verdict.ok) {
            // 证据对不上就**整条丢弃**：宁可少一段，也不要一段「听起来很像」的编造。
            const badAnchors = new Set(verdict.bad.map((item) => item.anchor).filter(Boolean));
            const keep = all.filter((entry) => !badAnchors.has(entry.anchor));
            const head = `# ${target}\n`;
            writeFileAtomic(chronicleFile(world, target), `${head}${keep.map((entry) => `\n${entry.text}\n`).join('')}`);
            recordFault(root, {
                key: 'chronicle:write',
                text: `${world}/${target}: ${verdict.bad.length} 条证据对不上，已丢弃（${verdict.bad.map((item) => item.reason).join(',')}）`,
            });
            results.push({ day: target, discarded: verdict.bad.length, entries: keep.length });
            if (!keep.length)
                continue;
        }
        const written = parseEntries(readChronicle(world, target) ?? '').filter((entry) => entry.anchor).length;
        if (written > before) {
            advanceChronicleCursor(world, target);
            results.push({ day: target, entries: written - before });
        }
        else {
            /**
             * **什么都没写出来 → 不推进游标。**
             *
             * 两种可能：模型判断这天不值得记，或者它还在写（观察者没有回合协议，
             * 上一次的唤醒可能还排在队列里）。这两种情况**代码分不出来**，
             * 所以宁可下次再试一遍，也不要把这一天标记成「已写过」——
             * 标记错了就是永久漏掉一天，而重试的代价只是再叫一次观察者。
             */
            results.push({ day: target, entries: 0, pending: true, note: '观察者还没写出条目，稍后 GET /chronicle 再看' });
        }
    }
    const bad = results.filter((item) => item.error || item.discarded);
    return { ok: bad.length === 0, window, results, sessionId: watch.sessionId };
}

/**
 * T33：给每个世界跑一次编年史（00:10 定时器与手动触发共用）。
 *
 * 一个世界失败不影响别的世界：编年史是「可补」的，今天的窗口明天会自然重叠。
 */
async function runChronicleAllWorlds(ctx) {
    const root = baseRoot();
    if (!root)
        return { ok: false, error: 'CONFIG_REQUIRED' };
    const results = [];
    for (const world of listWorlds()) {
        try {
            results.push({ world, ...(await runChronicle(ctx, world)) });
        }
        catch (error) {
            recordFault(root, { key: 'chronicle:write', text: `${world}: ${String(error?.message ?? error)}` });
            results.push({ world, ok: false, error: String(error?.message ?? error) });
        }
    }
    return { ok: true, results };
}

/** 允许控制台新建的设定文件：lore/ 下的一级 .md */function isNewLorePath(relPath) {    if (typeof relPath !== 'string' || !relPath.startsWith('lore/') || !relPath.endsWith('.md'))
        return false;
    const name = relPath.slice('lore/'.length);
    return name.length > 3 && !name.includes('/') && !/[\\:*?"<>|]/.test(name);
}

function fileList(world, scope, agent) {
    if (scope === 'world') {
        const { lore, roomDocs } = worldFileList(world);
        return [...lore, ...roomDocs];
    }
    return listAgentFiles(world, agent);
}

// ---------- 说说 ----------

function postsFile(world, agent) {
    return layoutPostsFile(baseRoot(), world, agent);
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
    const dir = layoutHomeFile(baseRoot(), world, agent, 'diary');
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
    if (!isValidDay(date))
        return undefined;
    return readText(layoutDiaryFile(baseRoot(), world, agent, date));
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

/** 角色相册目录：`<home>/public/album`（photoList 与 servePhoto 共用一处）。 */
function agentAlbumDir(world, agent) {
    return layoutHomeFile(baseRoot(), world, agent, 'public/album');
}

/** 世界的共享房间：`<world>/shared/room`。 */
function sharedRoomDir(world) {
    return layoutSharedFile(baseRoot(), world, 'room');
}

function photoList(world, scope, agent) {
    const root = scope === 'agent' ? agentAlbumDir(world, agent) : sharedRoomDir(world);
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

/**
 * 鉴权：不自己造一套，直接问 DSH 的 connection 服务。
 *   - 浏览器：带着 DSH 自己的会话 cookie 来，admit() 认 cookie、也做 Host/Origin 同源检查；
 *   - 脚本 / 远端：先 GET /connect?token=… 换一份 API cookie，再带着它请求；
 *   - 拿不到 connection 服务就拒绝服务（宁可不给，也不裸奔）。
 * /health 不在这里管：它只回一个 ok，不带任何数据。
 */
function authorizeRequest(ctx, req, res) {
    const connection = ctx.get('connection');
    if (!connection || typeof connection.admit !== 'function') {
        sendJson(res, 503, {
            error: 'AUTH_UNAVAILABLE',
            message: '这个配置里没有 DSH connection 服务，控制台不会在没有鉴权的情况下提供服务',
        });
        return false;
    }
    let admission;
    try {
        admission = connection.admit(req);
    }
    catch (error) {
        sendJson(res, 401, {
            error: 'UNAUTHORIZED',
            message: `鉴权失败：${String(error && error.message || error)}`,
        });
        return false;
    }
    const rejection = admission && admission.rejection;
    if (rejection) {
        sendJson(res, rejection === 403 ? 403 : 401, {
            error: rejection === 403 ? 'FORBIDDEN' : 'UNAUTHORIZED',
            message: rejection === 403
                ? '请求没过 DSH 的同源检查（Host/Origin 对不上）'
                : '需要 DSH 登录态：从 DSH 页面打开控制台，或先 GET /connect?token=… 换 API cookie',
        });
        return false;
    }
    const principal = admission && admission.peer && admission.peer.principal;
    if (principal && principal.kind && principal.kind !== 'owner') {
        sendJson(res, 403, {
            error: 'FORBIDDEN',
            message: '只有 owner 身份能操作世界控制台',
        });
        return false;
    }
    return true;
}

function servePhoto(req, res, world, scope, agent, relPath) {
    // 相册：角色自己的 `public/album`，或世界的 `shared/room`（与 `photoList` 同源）
    const root = scope === 'agent' ? agentAlbumDir(world, agent) : sharedRoomDir(world);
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

/**
 * T09a：新会话套一个「只读」权限预设。
 *
 * 不做 UI 下拉：这个旋钮管的是**已被 tools.restrict 挡掉**的宿主工具，
 * 拨到哪行为都一样；给个下拉只会暗示「这里能调安全性」，反而误导。
 * 它的真实作用是在 T03 的 degraded 分支里当第二道闸。
 *
 * 预设表来自宿主的 permission-presets 配置，名字不一定是 read-only——
 * 所以先找同名，再找 sandbox 是 read-only 的，都没有就只记一条日志。
 */
let permissionNotice = '';
function applySessionPermission(ctx, session) {
    try {
        const presets = ctx.get('permissionPresets');
        if (!presets || typeof presets.set !== 'function') {
            permissionNotice = '没有 permissionPresets 服务';
            return { applied: false, reason: permissionNotice };
        }
        const names = typeof presets.names === 'function' ? presets.names() : [];
        let chosen;
        for (const candidate of ['read-only', 'workspace-write']) {
            if (names.includes(candidate)) {
                chosen = candidate;
                break;
            }
        }
        if (!chosen && typeof presets.optionOf === 'function') {
            for (const name of names) {
                const option = presets.optionOf(name);
                if (option && (option.sandbox === 'read-only' || option.sandboxMode === 'read-only')) {
                    chosen = name;
                    break;
                }
            }
        }
        if (!chosen) {
            permissionNotice = `宿主没有只读类预设（有：${names.join(', ') || '无'}）`;
            return { applied: false, reason: permissionNotice };
        }
        presets.set(session, chosen);
        return { applied: true, preset: chosen };
    }
    catch (error) {
        permissionNotice = String(error && error.message || error);
        return { applied: false, reason: permissionNotice };
    }
}

/** 建工作区 + 会话，并把会话挂进工作区；DSH 服务不在时返回空 */
async function createAgentSession(ctx, home, name, presetId = 'zawaluduo', model, options = {}) {
    /**
     * 修一个潜伏了很久的 bug：这里以前写的是 `layoutWorkspaceDir(baseRoot(), world, agent)`，
     * 而 `world` / `agent` 是**不存在的模块级变量**——每一次建会话都抛
     * `ReferenceError: world is not defined`。
     *
     * 为什么一直没人发现：`POST /agents` 把异常收进 `sessionError` 之后**仍然回 201**，
     * 于是「建角色」看起来成功，只是新角色永远没有会话（`woke: false`）。
     * 2026-12-13 在 VM 上用一次性探针角色复现：`"sessionError":"world is not defined"`。
     *
     * 现在从 `home` 反推世界与角色：`<root>/worlds/<w>/homes/<id>`。
     */
    const owner = parseHomePath(baseRoot(), home);
    const workspacePath = owner
        ? layoutWorkspaceDir(baseRoot(), owner.world, owner.agent)
        // lint-layout-ignore: 观察者（T32）的家是 <root>/watch，不是居民家，推不出 world/agent
        : join(home, 'workspace');
    mkdirSync(workspacePath, { recursive: true });
    const registry = ctx.get('workspaceRegistry');
    const sessions = ctx.get('sessionController');
    let record;
    // 轮换（T3.6）时工作区早就存在了：这时候**必须复用它**，
    // 不能再 registry.create 一次——那会在同一个目录上挂第二条工作区记录，
    // 之后 resolveAgent / workingDirectory.ensure 就可能挑到旧的那条。
    if (options.reuseWorkspace && registry && typeof registry.list === 'function') {
        try {
            record = registry.list().find((item) => {
                try {
                    return resolve(item.path) === resolve(workspacePath);
                }
                catch {
                    return false;
                }
            });
        }
        catch { /* 读不到就退回新建 */ }
    }
    if (!record && registry?.create)
        record = await registry.create(workspacePath, name || 'agent');
    const workspaceId = record?.id ?? record;
    if (!sessions?.create)
        return { workspaceId };
    const session = await sessions.create({
        ...(workspaceId ? { workspaceId } : { cwd: workspacePath }),
        agentPreset: presetId,
    });
    const sessionId = session?.sessionId;
    // T09a：新会话套只读权限预设（拿不到就只记一条日志，不影响建会话）
    if (session) {
        const permission = applySessionPermission(ctx, session);
        if (!permission.applied && permissionNotice)
            ctx.logger?.info?.(`dsh-zawaluduo: 权限预设没套上（${permissionNotice}）`);
    }
    // 模型：角色自己的 → settings.models.default → 根配置（T06）
    const { selection: wanted } = resolveModelSelection(model);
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

// ---------- 钟（看门狗）与花费 ----------

/** 默认让她记什么：只记事实，写完就停，别回话。 */
const DEFAULT_CLOCK_PROMPT = '把今天发生的事记一记：今天做了什么、见了谁、有什么想留下的，写进日记（diary 下今天的日期.md），写完就停，不用回我。';
const CLOCK_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
/** DeepSeek 官方价（元 / 百万 token），[峰, 谷] 两档。 */
const PRICE_TABLE = {
    flash: { hit: [0.02, 0.04], miss: [1, 2], out: [4, 8] },
    pro: { hit: [0.15, 0.3], miss: [4.5, 9], out: [13.5, 27] },
};
/**
 * 模型 id → 价目键。按顺序匹配，第一个命中生效。
 *
 * 以前这里是 `id.includes('pro') ? pro : flash`：新模型（比如某个不带 pro 字样、
 * 实际比 flash 贵的）会被静默按 flash 记账，账本看着没问题、其实是错的。
 * 现在改成显式规则表 + 未识别告警，加模型只改这张表。
 */
const PRICE_RULES = [
    [/pro/i, 'pro'],
    [/flash/i, 'flash'],
];
/** 见过但价目表里没有的模型 id；/clock 会把它带出来，方便发现漏配。 */
const unknownPricedModels = new Set();
/** 取价目键；不认识的模型按 flash 计价，但会记下来并告警一次。 */
function priceKeyOf(model) {
    const id = String(model ?? '').trim();
    if (!id)
        return 'flash';
    for (const [pattern, key] of PRICE_RULES) {
        if (pattern.test(id))
            return key;
    }
    if (!unknownPricedModels.has(id)) {
        unknownPricedModels.add(id);
        try {
            ctxRefForLog?.logger?.warn?.(`dsh-zawaluduo: 模型 ${id} 不在价目表里，暂按 flash 记账；请补 PRICE_RULES`);
        }
        catch { /* 日志都没有就算了 */ }
    }
    return 'flash';
}
const PEAK_HOURS = [[9, 12], [14, 18]];
const HOLIDAYS_2026 = new Set([
    '2026-01-01', '2026-01-02', '2026-01-03',
    '2026-02-15', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19', '2026-02-20', '2026-02-21', '2026-02-22', '2026-02-23',
    '2026-04-04', '2026-04-05', '2026-04-06',
    '2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04', '2026-05-05',
    '2026-06-19', '2026-06-20', '2026-06-21',
    '2026-09-25', '2026-09-26', '2026-09-27',
    '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05', '2026-10-06', '2026-10-07',
]);

function systemZone() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; }
    catch { return 'UTC'; }
}
/** 本地日历日（YYYY-MM-DD）。 */
function localDay(date = new Date()) {
    try { return new Intl.DateTimeFormat('sv-SE', { timeZone: systemZone() }).format(date); }
    catch { return date.toISOString().slice(0, 10); }
}
function settingsFile() {
    return layoutRootSettingsFile(baseRoot());
}
/**
 * 新会话用哪个模型（T06 / D-44）：角色 → settings.models.default → 根配置 → 宿主默认。
 * 返回 source 是为了让控制台说清「现在生效的是哪一层」。
 */
function resolveModelSelection(agentModel) {
    return chooseModel({ agentModel, settings: loadSettings(), rootConfig: loadRootConfig()?.model });
}

function loadSettings() {
    const raw = readJson(settingsFile()) ?? {};
    const clock = raw.clock && typeof raw.clock === 'object' ? raw.clock : {};
    const tokens = raw.tokens && typeof raw.tokens === 'object' ? raw.tokens : {};
    const positive = (value) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined);
    return {
        clock: {
            enabled: clock.enabled !== false,
            time: typeof clock.time === 'string' && CLOCK_TIME.test(clock.time) ? clock.time : '23:59',
            prompt: typeof clock.prompt === 'string' && clock.prompt.trim() ? clock.prompt.trim() : DEFAULT_CLOCK_PROMPT,
        },
        dailyBudget: positive(raw.dailyBudget),
        // T2.7：token 上限。世界总额 + 单居民上限，两头都看。不配就是不限。
        tokenWorldLimit: positive(tokens.worldLimit),
        tokenAgentLimit: positive(tokens.agentLimit),
        // T2.9：会话中断自动续接。**默认关**——中断只是「今天少一轮」，
        // 而自动续接判断失误可能半夜连开好几轮、烧掉一整天额度。
        autoReconnect: raw.autoReconnect === true || DEFAULT_AUTO_RECONNECT,
        reconnectLimit: positive(raw.reconnectLimit) !== undefined
            ? Math.floor(raw.reconnectLimit)
            : DEFAULT_RECONNECT_LIMIT,
        // T3.6：日结后换新会话。**默认开**——不开的话上下文只能等 compaction 来压，
        // 压完还是同一个会话，跨天记忆应该交给检查点和日记，而不是让上下文无限长下去。
        // 显式写 "rotateSession": false 可以关掉（比如想让她跨天还记得原话）。
        rotateSession: raw.rotateSession !== false,
        // T07：每几天换一次（默认 1 = 每天）。排队时才判断，兑现时机见 applyPendingRotations。
        rotateEveryDays: Number.isFinite(raw.rotateEveryDays) && raw.rotateEveryDays > 0 ? Math.floor(raw.rotateEveryDays) : 1,
        // T08：会话卫生（每日 00:20 + 启动各一次）
        archiveSessions: raw.archiveSessions !== false,
        archiveKeepDays: Number.isFinite(raw.archiveKeepDays) && raw.archiveKeepDays > 0 ? Math.floor(raw.archiveKeepDays) : 30,
        archiveLimit: Number.isFinite(raw.archiveLimit) && raw.archiveLimit > 0 ? Math.floor(raw.archiveLimit) : 50,
        // T09b：轮换关掉时，日结后按阈值主动压一次（把白天的压缩挪到谷时）
        compactAfterSummary: raw.compactAfterSummary !== false,
        compactAfterSummaryTokens: Number.isFinite(raw.compactAfterSummaryTokens) && raw.compactAfterSummaryTokens > 0 ? Math.floor(raw.compactAfterSummaryTokens) : 60000,
        // T06：世界自己的模型口径。只影响**新建会话**——回合之间切模型会触发
        // 目标压力检查与压缩（见 D-44），所以不做按回合切换。
        models: {
            default: pickModelSelection(raw.models?.default),
        },
        lastClockDay: typeof raw.lastClockDay === 'string' ? raw.lastClockDay : undefined,
        budgetRemindedDay: typeof raw.budgetRemindedDay === 'string' ? raw.budgetRemindedDay : undefined,
    };
}
function saveSettings(patch) {
    const root = baseRoot();
    if (!root)
        return false;
    // 保留 settings.json 里本函数不认识的字段：以前直接拿 loadSettings() 的结果整个覆盖，
    // 会把 schedule、tokens 这些别的模块写的字段一起抹掉。现在按原文件合并。
    const raw = readJson(settingsFile()) ?? {};
    const next = { ...raw, ...patch };
    if (next.dailyBudget === undefined)
        delete next.dailyBudget;
    writeFileAtomic(settingsFile(), JSON.stringify(next, null, 2) + '\n');
    return true;
}
/** 北京时间按峰谷计价；周末和法定节假日全天谷。 */
function isPeak(at) {
    const beijing = new Date(at.getTime() + 8 * 3_600_000);
    const day = beijing.getUTCDay();
    if (day === 0 || day === 6 || HOLIDAYS_2026.has(beijing.toISOString().slice(0, 10)))
        return false;
    const hour = beijing.getUTCHours();
    return PEAK_HOURS.some(([from, to]) => hour >= from && hour < to);
}
function stepCost(usage, model, at = new Date()) {
    if (!usage || typeof usage !== 'object')
        return 0;
    const price = PRICE_TABLE[priceKeyOf(model)];
    const peak = isPeak(at) ? 1 : 0;
    const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    return (n(usage.cacheReadTokens) * price.hit[peak] + n(usage.inputTokens) * price.miss[peak] + n(usage.outputTokens) * price.out[peak]) / 1e6;
}
function spendFile() {
    return layoutSpendFile(baseRoot());
}
function readSpend() {
    const raw = readJson(spendFile()) ?? {};
    return { day: typeof raw.day === 'string' ? raw.day : '', yuan: typeof raw.yuan === 'number' && Number.isFinite(raw.yuan) ? raw.yuan : 0 };
}
/** 从会话 cwd 反推 `{ world, agent }`：cwd 必须在 `<root>/worlds/<world>/homes/<agent>/…` 下。 */
function worldHomeOfSession(session) {
    const cwd = session && session.header && session.header.cwd;
    return parseHomePath(baseRoot(), cwd);
}

/** 只记这个世界里「角色家」会话的花费：工作区要在 <root>/worlds/.../homes/ 下面（观察者会话不算）。 */
function isWorldSession(session) {
    const cwd = session && session.header && session.header.cwd;
    return parseHomePath(baseRoot(), cwd) !== undefined;
}
function addSpend(usage, model) {
    if (!baseRoot())
        return;
    const day = localDay();
    const now = readSpend();
    const yuan = (now.day === day ? now.yuan : 0) + stepCost(usage, model);
    mkdirSync(layoutDataDir(baseRoot()), { recursive: true });
    writeFileAtomic(spendFile(), JSON.stringify({ day, yuan: Math.round(yuan * 1e6) / 1e6 }, null, 2) + '\n');
}

// ---------- Token 账（T2.7） ----------

function usageFile() {
    return layoutUsageFile(baseRoot());
}

/**
 * 读今天的 token 账。
 *
 * 跨天自动归零：这是「今天还能不能跑」的判断依据，攒着昨天的用量没有意义。
 * 想留历史的话，`persistence-catalog` 那边有正式做法，这里不做（T2.7 只要闸门）。
 */
function readUsage() {
    const raw = readJson(usageFile()) ?? {};
    const day = localDay();
    if (raw.day !== day)
        return { day, world: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, total: 0 }, residents: {}, kinds: {} };
    return {
        day,
        world: raw.world && typeof raw.world === 'object' ? raw.world : { total: 0 },
        residents: raw.residents && typeof raw.residents === 'object' ? raw.residents : {},
        // T06：按回合类型分账（slot / summary / user / manual），用来证明「省钱」
        kinds: raw.kinds && typeof raw.kinds === 'object' ? raw.kinds : {},
    };
}

/** 记一次用量。`agent` 给了就同时记到那个人头上；`kind` 给了就按回合类型分账。 */
function addUsageUsage(usage, agent, kind) {
    if (!baseRoot())
        return;
    const today = readUsage();
    const next = addUsage({ day: today.day, world: today.world, residents: today.residents }, usage, agent);
    // T06：kinds 的增量用 world 的差值算，避免和 addUsage 的字段口径各写一份
    const kinds = { ...(today.kinds ?? {}) };
    if (kind) {
        const prev = kinds[kind] ?? { input: 0, output: 0, total: 0 };
        kinds[kind] = {
            input: (prev.input ?? 0) + ((next.world.input ?? 0) - (today.world.input ?? 0)),
            output: (prev.output ?? 0) + ((next.world.output ?? 0) - (today.world.output ?? 0)),
            total: (prev.total ?? 0) + ((next.world.total ?? 0) - (today.world.total ?? 0)),
        };
    }
    mkdirSync(layoutDataDir(baseRoot()), { recursive: true });
    writeFileAtomic(usageFile(), JSON.stringify({
        day: today.day,
        world: next.world,
        residents: next.residents,
        kinds,
    }, null, 2) + '\n');
}

/** 今天这个居民用了多少 token。 */
function agentTokenTotal(agent) {
    const today = readUsage();
    const mine = today.residents[agent];
    return mine && Number.isFinite(mine.total) ? mine.total : 0;
}
/** 下一次 HH:MM 的本地时间点。 */
function nextClockAt(time = '23:59', now = new Date()) {
    const [hour, minute] = String(time).split(':').map(Number);
    const next = new Date(now);
    next.setHours(Number.isFinite(hour) ? hour : 23, Number.isFinite(minute) ? minute : 59, 0, 0);
    if (next.getTime() <= now.getTime())
        next.setDate(next.getDate() + 1);
    return next.toISOString();
}
/**
 * T2.3 触发③：上下文超阈值。
 *
 * 用 DSH 自己的 `ctx.tokenMeter.contextPressure(session)` 读当前压力与窗口，
 * 按**比例**判（默认 70%），不写死 token 数——不同模型窗口差很多，写死一定会错。
 *
 * 触发时机是**回合收尾**：`assistant/message` 上带 usage，那时压力才是这一段对话的真实值。
 * 超了就写一份检查点（`source: 'pressure'`），并让后续回合的提示词带上摘要——
 * 这样压缩掉旧上下文时，事实不会跟着没。
 *
 * 只在「这段会话属于世界」时做，普通工作区会话不管。
 */
function checkpointOnPressure(ctx, session, day) {
    try {
        const meter = ctx.get?.('tokenMeter');
        if (!meter || typeof meter.contextPressure !== 'function')
            return undefined;
        const projection = meter.contextPressure(session);
        if (!projection)
            return undefined;
        const pressure = projection.projectedTokens ?? projection.pressureTokens;
        if (!shouldCheckpointOnPressure({
            pressureTokens: pressure,
            contextWindow: projection.contextWindow,
            ratio: 0.7,
        }))
            return undefined;
        // 找出这段会话属于哪个世界：cwd 在 worlds/<id>/homes/ 下
        const found = parseHomePath(baseRoot(), session && session.header && session.header.cwd);
        if (!found)
            return undefined;
        return writeDailyCheckpoint(found.world, day ?? localDay(), 'pressure');
    }
    catch {
        return undefined;
    }
}

/**
 * 读一天的检查点（控制台与提示词用）。
 *
 * 不存在时返回 `undefined` 而不是空对象——「没写过」和「写了但为空」是两件事。
 */
function readDayCheckpoint(world, day) {
    const root = baseRoot();
    if (!root)
        return undefined;
    return readCheckpoint(worldDir(world), day);
}

/**
 * T2.8：把「创世」级别的动作写进审计。
 *
 * 只对 `GENESIS_ACTIONS` 里的动作生效——普通的读写、发说说、看名册都不进，
 * 否则审计会被噪声淹掉，真出事时反而找不到关键那条。
 *
 * 审计失败绝不影响主流程（和网关一致）：记录丢了是次要的，操作本身要能做完。
 */
function auditGenesis(ctx, entry) {
    if (!entry || !needsAudit(entry.action))
        return undefined;
    const root = baseRoot();
    if (!root)
        return undefined;
    const record = audit(root, entry);
    try {
        if (record)
            ctx.logger?.info?.(`dsh-zawaluduo: 审计 ${entry.action}${entry.world ? ` world=${entry.world}` : ''}${entry.agent ? ` agent=${entry.agent}` : ''}`);
    }
    catch { /* 没日志就算了 */ }
    return record;
}

/**
 * 同步计划钟点进世界级 settings（T2.4）。
 *
 * 为什么要抄一份：节奏表在**根** `<root>/settings.json` 的 `schedule.times`，
 * 而房租是**世界**自己的经济规则，引擎（`gateway/world.mjs`）只读
 * `<world>/settings.json`，它压根不知道插件把钟点配在哪儿。
 * 与其让引擎去猜根目录结构（它会因此和插件耦合），不如开拍前把这一个字段抄过去。
 *
 * 只在真的变了时才写盘——每拍都写会让 mtime 一直跳，排错时看不出谁动过什么。
 */
function syncBeatTimes(world, times) {
    try {
        const file = worldPath(world, 'settings.json');
        const current = readJsonSafe(file) ?? {};
        const next = Array.isArray(times) ? times.slice() : [];
        const same = Array.isArray(current.beatTimes)
            && current.beatTimes.length === next.length
            && current.beatTimes.every((time, index) => time === next[index]);
        if (same)
            return false;
        writeFileAtomic(file, JSON.stringify({ ...current, beatTimes: next }, null, 2) + '\n');
        return true;
    }
    catch {
        return false;
    }
}

/**
 * T2.9：会话中断检测 + 可选自动续接。
 *
 * 只处理**一种**中断：`UNRESOLVED`（有 sessionId 但 resolveAgent 拿不到，
 * 典型是 DSH 重启后内存里的 agent 没了）。其余三种一律不动手：
 *   - `MISSING`：没有会话可连，得先去建（建会话要人点，或者走 /agents）；
 *   - `WORKSPACE_MISMATCH`：连上就是两个角色共用一份上下文，**绝不能自动做**；
 *   - `OK`：本来就好的。
 *
 * `attachSession` 失败同样不重试——08 文档定的：会话是存在的，只是没挂进工作区，
 * 下次唤醒/开始世界自然会重挂。为它单独跑重试循环是浪费。
 *
 * 默认**关**：中断只是「今天少一轮」，而自动续接判断失误可能半夜连开好几轮、
 * 烧掉一整天额度。要让用户显式打开。
 *
 * @returns `{ ok, reconnected, health, reason? }`
 */
async function tryReconnectSession(ctx, world, agent, meta, home) {
    const settings = loadSettings();
    if (!settings.autoReconnect)
        return { ok: false, reconnected: false, reason: 'disabled' };
    let status;
    try {
        status = await sessionStatus(ctx, home, meta);
    }
    catch (error) {
        return { ok: false, reconnected: false, reason: String(error && error.message || error) };
    }
    const health = healthOf(status);
    const verdict = shouldAutoReconnect(health, { enabled: settings.autoReconnect });
    if (!verdict.reconnect)
        return { ok: false, reconnected: false, health, reason: verdict.reason };
    // 每日重试上限：防「连不上→重试→再连不上」的死循环烧钱
    const day = localDay();
    const used = countReconnects(Object.values(loadRoster(baseRoot(), world, day).beats ?? {})
        .flatMap((beat) => Object.values(beat.entries ?? {})));
    const budget = reconnectBudget(used, settings.reconnectLimit ?? DEFAULT_RECONNECT_LIMIT);
    if (!budget.retry)
        return { ok: false, reconnected: false, health, reason: budget.reason };
    // 续接 = 给它挂回工作区，再试一次 resolve
    try {
        const registry = ctx.get('workspaceRegistry');
        if (registry && typeof registry.list === 'function') {
            const expected = resolve(layoutWorkspaceDir(baseRoot(), world, agent));
            const record = registry.list().find((item) => {
                try {
                    return resolve(item.path) === expected;
                }
                catch {
                    return false;
                }
            });
            if (record && typeof record.attachSession === 'function' && meta.sessionId)
                await record.attachSession(meta.sessionId);
        }
        const after = await sessionStatus(ctx, home, meta);
        const ok = healthOf(after) === HEALTH.OK;
        if (ok) {
            try {
                ctx.logger?.info?.(`dsh-zawaluduo: ${world}/${agent} 的会话已自动续接`);
            }
            catch { /* 没日志就算了 */ }
        }
        return { ok, reconnected: ok, health: healthOf(after), reason: ok ? undefined : 'reconnect-failed' };
    }
    catch (error) {
        return { ok: false, reconnected: false, health, reason: String(error && error.message || error) };
    }
}

/**
 * T2.9：会话健康巡检。给控制台用，也是冒烟脚本能用的入口。
 *
 * 只**看**不改：把所有居民的会话状态归一个类，指出「该人工处理的有哪几个」。
 */
async function sessionHealthReport(ctx, world) {
    const out = [];
    for (const item of listAgents(world)) {
        const home = agentDir(world, item.id);
        const meta = readJsonSafe(layoutHomeFile(baseRoot(), world, item.id, 'agent.json')) ?? {};
        let status;
        try {
            status = await sessionStatus(ctx, home, meta);
        }
        catch (error) {
            status = { id: null, valid: false, reason: String(error && error.message || error) };
        }
        const health = healthOf(status);
        out.push({
            agent: item.id,
            name: item.name,
            health,
            sessionId: status.id ?? null,
            attached: status.attached,
            running: status.running,
            reason: status.reason ?? null,
            // 自动续接能不能救它——比单纯报个红黄绿有用
            autoFixable: shouldAutoReconnect(health, { enabled: true }).reconnect,
        });
    }
    return out;
}

/**
 * T2.3 触发②：重启补写。
 *
 * 判据不是「昨天」而是「**上一个有活动的日子**」：中途关机三天再启动，
 * 要补的是停机前那一天，日历上的「昨天」那几天压根没运行。
 *
 * 只补事实摘要就够了——她的日记当时没写，现在也变不出来；硬让她补写等于
 * 让她回忆一件已经过去好几天的事，那才是编造。所以 `source: 'resume'`。
 */
function backfillCheckpoints() {
    const root = baseRoot();
    if (!root)
        return [];
    const today = localDay();
    const done = [];
    for (const world of listWorlds()) {
        const dir = worldDir(world);
        const days = activeDays(dir, systemZone());
        const stale = staleCheckpoints({
            daysWithActivity: days,
            has: (day) => hasCheckpoint(dir, day),
            today,
        });
        for (const day of stale) {
            writeDailyCheckpoint(world, day, 'resume');
            done.push(`${world}/${day}`);
        }
    }
    return done;
}

/**
 * 写一天的检查点（T2.3）。
 *
 * 两件事分开记，这是这个文件存在的全部理由：
 *   - **事实摘要**：`events.jsonl` / `ledger.jsonl` / `turns/` 里算出来的，代码写，可复算；
 *   - **她的日记**：`homes/<id>/diary/<day>.md`，模型写，不可复算。
 *
 * 事实能不能算出来，决定了「重启后还记不记得今天发生过什么」；
 * 日记写得好不好，只影响可读性。把它们混成一个字段，前者就被后者绑架了。
 *
 * `source` 记的是谁触发的：`summary`（日结）/ `resume`（重启补写）/ `pressure`（上下文超阈值）。
 */
function writeDailyCheckpoint(world, day, source = 'summary') {
    const root = baseRoot();
    if (!root)
        return undefined;
    const dir = worldDir(world);
    const agents = listAgents(world).map((item) => item.id);
    const facts = buildFacts({ worldDir: dir, day, agents, timeZone: systemZone() });
    // 日记：把所有激活居民的当天日记拼成一份，标清是谁写的
    const diaryParts = [];
    for (const id of agents) {
        const text = readDiaryFile(dir, id, day);
        if (text && text.trim())
            diaryParts.push(`### ${id}\n\n${text.trim()}`);
    }
    const diary = diaryParts.length ? diaryParts.join('\n\n') : undefined;
    return writeCheckpoint(dir, { day, facts, diary, source });
}

/**
 * 钟响：给每个激活的居民开一个**总结回合**，让她把今天记下来。
 * force = 从控制台手动点一次，不写 lastClockDay（不算今天的定时已完成）。
 *
 * **日结钟开的是「总结回合」，不是「不开回合」，也不是世界回合**（2026-12-05 定）：
 *   - 它确实会开回合、确实占一轮，这样「今天」才有个明确的收尾；
 *   - 但回合内所有居民**只能写日记、做总结**，出门/买卖/说话/寄信全部被引擎挡掉
 *     （`kind: 'summary'`，见 `gateway/world.mjs` 的 `isWorldTurn`）；
 *   - 它不发 AP——总结不是又给一轮免费行动力。
 *
 * 之前 doc 16 写的是「钟只发提示词、不开回合」，那是旧实现；按现在的规则，钟也要开回合，
 * 只是开的是第三种回合。这条区别很要紧：不开回合的话，`turns/<id>.json` 里就没有
 * 「今天结束了」的痕迹，重启后没法判断该不该补一次总结。
 */
async function runClock(ctx, options = {}) {
    if (!baseRoot())
        return { ok: false, error: 'CONFIG_REQUIRED' };
    const settings = loadSettings();
    const day = localDay();
    if (!options.force && settings.lastClockDay === day)
        return { ok: true, skipped: 'already-ran', day };
    // 钟和行动钟共用一把锁：两边都会叫醒角色、都会写回合文件
    return withTurnLock(() => runClockLocked(ctx, options, settings, day));
}

async function runClockLocked(ctx, options, settings, day) {
    const today = readSpend();
    const spend = today.day === day ? today.yuan : 0;
    const over = settings.dailyBudget !== undefined && spend >= settings.dailyBudget && settings.budgetRemindedDay !== day;
    const baseLines = [settings.clock.prompt];
    if (over)
        baseLines.push(`今天一共花掉约 ¥${spend.toFixed(2)}，超过你定的每天 ¥${settings.dailyBudget}。后面省着点，不急的事留到明天。`);
    // T2.7：token 超限时行动钟停、**日结钟留着**——不然那天连日记都没有，
    // 检查点就少了她的那半份，第二天她对自己的昨天一无所知。
    const usage = readUsage();
    const overToken = !tokenGate({ worldTotal: usage.world?.total, worldLimit: settings.tokenWorldLimit }).run;
    if (overToken)
        baseLines.push('（今天用得有点多，这一轮只记日记，写完就停。）');
    const results = [];
    const rotations = [];
    for (const world of listWorlds()) {
        const agents = listAgents(world).slice().sort((a, b) => (a.id < b.id ? -1 : 1));
        const slotKey = `${day}@summary`;
        // T2.2：日结钟也是一「钟」，必须进名册——不然夜里日结失败，
        // 名册上一点痕迹都没有，只能从 settings.lastClockDay 没更新去倒推。
        const roster = loadRoster(baseRoot(), world, day);
        const existing = options.force ? undefined : beatOf(roster, slotKey, loadLegacySlots(baseRoot()));
        const doneBefore = new Set(Object.entries(existing?.entries ?? {})
            .filter(([, entry]) => entry && (entry.status === STATUS.RAN || entry.status === STATUS.DEAD_LETTER))
            .map(([id]) => id));
        const order = agents.map((item) => item.id);
        if (order.length)
            openBeat(baseRoot(), world, { slotKey, slot: 'summary', kind: 'summary', order, startedAt: new Date().toISOString() });

        for (const item of agents) {
            const home = agentDir(world, item.id);
            const meta = readJson(layoutHomeFile(baseRoot(), world, item.id, 'agent.json')) ?? {};
            // 未激活的居民不叫醒：没住进来就没有日记要写，也不该产生花费
            if (!isActivated(meta)) {
                recordEntry(baseRoot(), world, slotKey, item.id, {
                    status: STATUS.SKIPPED, name: item.name, reason: REASON.NOT_ACTIVATED,
                });
                results.push({ world, agent: item.id, ok: false, skipped: REASON.NOT_ACTIVATED });
                continue;
            }
            if (doneBefore.has(item.id)) {
                recordEntry(baseRoot(), world, slotKey, item.id, {
                    status: STATUS.SKIPPED, name: item.name, reason: REASON.ALREADY_DONE,
                });
                results.push({ world, agent: item.id, ok: false, error: 'SLOT_DONE' });
                continue;
            }
            let status;
            try {
                status = await sessionStatus(ctx, home, meta);
            }
            catch (error) {
                status = { valid: false, reason: String(error && error.message || error) };
            }
            if (!status.valid) {
                recordEntry(baseRoot(), world, slotKey, item.id, {
                    status: STATUS.SKIPPED, name: item.name, reason: REASON.NO_SESSION,
                    error: status.reason || 'no-session',
                });
                results.push({ world, agent: item.id, ok: false, error: status.reason || 'no-session' });
                continue;
            }
            // 开总结回合：kind='summary' → 引擎只放行总结/写日记，不发 AP
            const file = layoutTurnFile(baseRoot(), world, item.id);
            const previous = readJsonSafe(file);
            if (!options.force && previous && previous.closedAt && previous.slotKey === slotKey) {
                recordEntry(baseRoot(), world, slotKey, item.id, {
                    status: STATUS.SKIPPED, name: item.name, reason: REASON.ALREADY_DONE,
                });
                results.push({ world, agent: item.id, ok: false, error: 'SLOT_DONE' });
                continue;
            }
            const presence = readJsonSafe(worldPath(world, 'presence.json')) ?? {};
            const map = readJsonSafe(worldPath(world, 'map.json')) ?? { start: 'home' };
            const turn = {
                id: item.id,
                day,
                kind: 'summary',
                slot: 'summary',
                slotKey,
                ap: 0,
                place: presence[item.id]?.place ?? map.start,
                openedAt: new Date().toISOString(),
            };
            writeFileAtomic(file, JSON.stringify(turn, null, 2) + '\n');
            const lines = [
                timeBlockFor(world, item.id).text,
                `现在是 ${day} 的日结时间。你是 ${meta.name || item.id}。`,
                '这一轮只做一件事：把今天过完的记下来——做了什么、见了谁、有什么想留下的，写进日记。',
                // T3.4：主人跟她说话不开回合，所以这一轮她自己「看不见」那件事。
                // 不补这一段，日记里就只有她的自主行动，城主那半份永远缺着。
                renderSaysForDiary(readSays(worldDir(world), item.id, day), {
                    timeOf: (iso) => describeMoment(iso, new Date(), undefined),
                }),
                '这一轮不能出门、不能买东西、不能给别人说话或寄信；写完就 end。',
                ...baseLines,
            ].filter((line) => line !== '');
            const text = lines.join('\n\n');
            let lastError;
            try {
                const wake = await wakeAgent(ctx, status.id, text, 0, 'summary');
                lastError = wake && wake.ok ? undefined : ((wake && wake.error) ?? 'wake-failed');
                const closed = await waitTurnClosed(world, item.id, TURN_TIMEOUT_MS);
                recordEntry(baseRoot(), world, slotKey, item.id, lastError
                    ? { status: STATUS.FAILED, name: item.name, attempts: 1, error: lastError }
                    : { status: STATUS.RAN, name: item.name, attempts: 1, closed, closeReason: 'summary' });
                // 日结钟也是她活着的时候（Q3 的理由），所以它同样刷新「上一次醒着」。
                if (!lastError)
                    markSeen(world, item.id, 'summary');
                results.push({ world, agent: item.id, ok: Boolean(wake && wake.ok), closed, error: lastError });
            }
            catch (error) {
                lastError = String(error && error.message || error);
                recordEntry(baseRoot(), world, slotKey, item.id, {
                    status: STATUS.FAILED, name: item.name, attempts: 1, error: lastError,
                });
                results.push({ world, agent: item.id, ok: false, error: lastError });
            }
            finally {
                // 总结回合也要收尾，否则留下没有 closedAt 的文件，引擎会一直当它开着
                closeTurnFile(world, item.id, 'summary');
            }
        }
        if (order.length)
            closeBeat(baseRoot(), world, slotKey, { closeReason: 'done' });
        // T2.3 触发①：日结。总结回合跑完，把这一天的事实摘要 + 她的日记落成检查点。
        // 事实是代码算的（可复算），日记是模型写的（不可复算），分开存。
        try {
            writeDailyCheckpoint(world, day);
        }
        catch (error) {
            try {
                ctx.logger?.warn?.(`dsh-zawaluduo: 检查点没写成：${String(error && error.message || error)}`);
            }
            catch { /* 没日志就算了 */ }
        }
        // T3.6：日结跑成之后换新会话。放在检查点**之后**——先把她今天的记忆落盘，再换人。
        try {
            rotations.push(...await rotateSessionsForWorld(ctx, world, day, results, settings));
            // T07 兜底：如果这一天没有任何自动唤醒，排着的轮换就在日结之后兑现——
            // 但只兑现**之前某天**排下的（allowSameDay:false），否则等于又变回「日结当场换」。
            try {
                const applied = await applyPendingRotations(ctx, world, { allowSameDay: false, day });
                for (const item of applied)
                    rotations.push({ world, ...item });
            }
            catch (error) {
                try {
                    ctx.logger?.warn?.(`dsh-zawaluduo: 兑现排着的轮换失败：${String(error && error.message || error)}`);
                }
                catch { /* 没日志就算了 */ }
            }
            // T09b：轮换关掉时，日结后按阈值压一次（轮换开着时这里是空转）
            try {
                await maybeCompactAfterSummary(ctx, world, results, settings);
            }
            catch (error) {
                try {
                    ctx.logger?.warn?.(`dsh-zawaluduo: 日结后压缩检查失败：${String(error && error.message || error)}`);
                }
                catch { /* 没日志就算了 */ }
            }
        }
        catch (error) {
            try {
                ctx.logger?.warn?.(`dsh-zawaluduo: 换会话失败：${String(error && error.message || error)}`);
            }            catch { /* 没日志就算了 */ }
        }
    }
    // 只写这两个字段。以前把整个 loadSettings() 展开进来，会把它算出来的
    // 默认值（autoReconnect / reconnectLimit / token 上限…）一起落到 settings.json 里，
    // 用户打开文件会看见一堆自己没写过的键。
    const settingsPatch = options.force ? {} : { lastClockDay: day, ...(over ? { budgetRemindedDay: day } : {}) };
    if (Object.keys(settingsPatch).length)
        saveSettings(settingsPatch);
    return { ok: true, day, spend, dailyBudget: settings.dailyBudget ?? null, budgetReminded: over, results, rotations };
}

/**
 * T3.6 / T07：日结跑成之后**只排队**，不当场换会话。
 *
 * 为什么改：日结在 23:59，主人很可能正开着会话聊天；当场把 `agent.json.sessionId`
 * 指向新会话，主人那边还在旧会话里说话，而她（调度）已经不在那儿了。
 * 现在只写 `pendingRotation`，由**下一次自动唤醒前**兑现（见 `applyPendingRotations`）。
 *
 * 只给**日结那一轮真跑成了**的人排队：日结失败意味着日记没写，
 * 换会话等于把她这一天最后的机会也抹掉。
 */
async function rotateSessionsForWorld(ctx, world, day, results, settings) {
    const out = [];
    if (!settings.rotateSession)
        return out;
    const done = new Set((results ?? []).filter((item) => item && item.world === world && item.ok).map((item) => item.agent));
    for (const item of listAgents(world)) {
        if (!done.has(item.id))
            continue;
        const meta = readJson(layoutHomeFile(baseRoot(), world, item.id, 'agent.json')) ?? {};
        if (!shouldQueueRotation({
            enabled: true,
            summaryOk: true,
            activated: isActivated(meta),
            rotatedAt: meta.rotatedAt,
            rotateEveryDays: settings.rotateEveryDays,
        }))
            continue;
        try {
            const next = {
                ...meta,
                pendingRotation: { since: new Date().toISOString(), day, reason: 'summary-ok' },
            };
            writeFileAtomic(layoutHomeFile(baseRoot(), world, item.id, 'agent.json'), JSON.stringify(next, null, 2) + '\n');
            out.push({ world, agent: item.id, ok: true, queued: true });
        }
        catch (error) {
            out.push({ world, agent: item.id, ok: false, error: String(error && error.message || error) });
        }
    }
    return out;
}

/**
 * 这个居民最近一次活动（T07 的活动守卫用）。
 *
 * 优先问会话列表（`sessionController.list()`，D-34 定的「最后活动用 list()」）；
 * 拿不到就退回 `agent.json.wokeAt`——宁可少挡一次，也不要把「正在聊天」误判成「安静」。
 */
async function lastActivityAt(ctx, agentId, meta) {
    try {
        const sessions = ctx.get('sessionController');
        const list = typeof sessions?.list === 'function' ? sessions.list() : [];
        let best = 0;
        for (const session of list) {
            const cwd = session && session.header && session.header.cwd;
            const parsed = cwd ? parseHomePath(baseRoot(), cwd) : undefined;
            if (!parsed || parsed.agent !== agentId)
                continue;
            const at = Date.parse(session.updatedAt ?? session.header?.updatedAt ?? '');
            if (Number.isFinite(at) && at > best)
                best = at;
        }
        if (best)
            return best;
    }
    catch { /* 没有 list 就退回 agent.json */ }
    const at = Date.parse(meta?.wokeAt ?? '');
    return Number.isFinite(at) ? at : 0;
}

/**
 * 兑现排着的轮换（T07 / D-45）。
 *
 * 调用点只有两个：下一次自动唤醒前（`runSlotLocked`），以及日结之后的兜底
 * （`allowSameDay: false`，只兑现**之前某天**排下的——否则等于又变回「日结当场换」）。
 *
 * @param {object} ctx
 * @param {string} world
 * @param {{allowSameDay?: boolean, day?: string}} [options]
 */
async function applyPendingRotations(ctx, world, options = {}) {
    const out = [];
    const day = options.day ?? localDay();
    for (const item of listAgents(world)) {
        const meta = readJson(layoutHomeFile(baseRoot(), world, item.id, 'agent.json')) ?? {};
        const pending = meta.pendingRotation;
        if (!pending)
            continue;
        if (!isActivated(meta)) {
            // 没住进来的人没有会话要换，直接清掉，别让它永远挂着
            const cleared = { ...meta };
            delete cleared.pendingRotation;
            writeFileAtomic(layoutHomeFile(baseRoot(), world, item.id, 'agent.json'), JSON.stringify(cleared, null, 2) + '\n');
            out.push({ agent: item.id, skipped: 'not-activated' });
            continue;
        }
        const last = await lastActivityAt(ctx, item.id, meta);
        const verdict = rotationDue({
            pending,
            lastActivityAt: last,
            allowSameDay: options.allowSameDay !== false,
            today: day,
        });
        if (!verdict.due) {
            out.push({ agent: item.id, skipped: verdict.reason });
            continue;
        }
        try {
            const fresh = await createAgentSession(ctx, agentDir(world, item.id), item.name, meta.presetId, meta.model, { reuseWorkspace: true });
            if (!fresh || !fresh.sessionId) {
                out.push({ agent: item.id, ok: false, error: 'no-new-session' });
                continue;
            }
            const next = rotatedMeta(meta, {
                sessionId: fresh.sessionId,
                workspaceId: fresh.workspaceId,
                at: new Date().toISOString(),
            });
            delete next.pendingRotation;
            writeFileAtomic(layoutHomeFile(baseRoot(), world, item.id, 'agent.json'), JSON.stringify(next, null, 2) + '\n');
            out.push({ agent: item.id, ok: true, sessionId: fresh.sessionId, previous: meta.sessionId ?? null });
            try {
                ctx.logger?.info?.(`dsh-zawaluduo: ${item.id} 的会话已轮换（${String(meta.sessionId).slice(0, 18)}… → ${String(fresh.sessionId).slice(0, 18)}…）`);
            }
            catch { /* 没日志就算了 */ }
        }
        catch (error) {
            out.push({ agent: item.id, ok: false, error: String(error && error.message || error) });
        }
    }
    return out;
}

/**
 * 会话卫生（T08 / D-46）：把 30 天没动静的居民会话**归档**（移出列表、可恢复、不删）。
 *
 * 只碰 `homes/<id>/workspace` 下的会话；当前会话与 `previousSessionId` 永远跳过；
 * 每次最多 50 条，最老的先走——存量几百条时分几天清完，不阻塞启动。
 * 归档不带 `stopActivity`：遇到还在跑的会话就跳过，强停会把回合日志撕成两半。
 */
async function archiveOldSessions(ctx) {
    const settings = loadSettings();
    if (!settings.archiveSessions)
        return { skipped: 'disabled' };
    if (!baseRoot())
        return { skipped: 'no-root' };
    const sessions = ctx.get('sessionController');
    const workspaces = ctx.get('workspaces');
    if (typeof sessions?.list !== 'function' || typeof workspaces?.archiveSession !== 'function')
        return { skipped: 'no-service' };

    const exclude = new Set();
    for (const world of listWorlds()) {
        for (const item of listAgents(world)) {
            const meta = readJson(layoutHomeFile(baseRoot(), world, item.id, 'agent.json')) ?? {};
            if (meta.sessionId)
                exclude.add(meta.sessionId);
            if (meta.previousSessionId)
                exclude.add(meta.previousSessionId);
        }
    }

    let candidates = [];
    try {
        candidates = selectArchivable({
            sessions: sessions.list(),
            homeOf: (cwd) => parseHomePath(baseRoot(), cwd),
            keepDays: settings.archiveKeepDays,
            limit: settings.archiveLimit,
            exclude,
        });
    }
    catch (error) {
        return { skipped: 'list-failed', error: String(error && error.message || error) };
    }

    const results = [];
    for (const candidate of candidates) {
        try {
            await workspaces.archiveSession(candidate.id);
            results.push({ ...candidate, ok: true });
        }
        catch (error) {
            const message = String(error && error.message || error);
            const active = /active/i.test(message) || /session-active/i.test(String(error?.code ?? ''));
            results.push({ ...candidate, ok: false, skipped: active ? 'active' : 'error', error: message });
        }
    }

    const report = {
        at: new Date().toISOString(),
        keepDays: settings.archiveKeepDays,
        candidates: candidates.length,
        archived: results.filter((item) => item.ok).length,
        results,
    };
    try {
        mkdirSync(layoutSessionArchiveDir(baseRoot()), { recursive: true });
        writeFileAtomic(join(layoutSessionArchiveDir(baseRoot()), archiveReportName()), JSON.stringify(report, null, 2) + '\n');
    }
    catch { /* 报告写不了不影响归档本身 */ }
    try {
        ctx.logger?.info?.(`dsh-zawaluduo: 会话归档 ${report.archived}/${report.candidates}（保留 ${settings.archiveKeepDays} 天）`);
    }
    catch { /* 没日志就算了 */ }
    return report;
}

/** 每日 00:20 归档一次；启动 2 分钟后先跑一次（错开启动高峰）。 */
function armSessionHygiene(ctx) {
    try {
        ctx.effect(() => {
            let timer;
            let startup;
            let stopped = false;
            const schedule = () => {
                if (stopped)
                    return;
                const now = new Date();
                const next = new Date(now);
                next.setHours(0, 20, 0, 0);
                if (next <= now)
                    next.setDate(next.getDate() + 1);
                timer = setTimeout(async () => {
                    try {
                        await archiveOldSessions(ctx);
                    }
                    catch { /* 归档失败不该影响世界 */ }
                    schedule();
                }, Math.max(1000, next.getTime() - now.getTime()));
            };
            startup = setTimeout(() => {
                archiveOldSessions(ctx).catch(() => {});
            }, 120_000);
            schedule();
            return () => {
                stopped = true;
                clearTimeout(timer);
                clearTimeout(startup);
            };
        });
    }
    catch { /* 没有 effect 就只靠手动 */ }
}

/**
 * 每天固定时刻跑一件事（T16 补货 / T31 抄本清理 / T33 编年史）。
 *
 * 为什么要一个通用函数：这三件事都要「错开整点、别和维护任务撞在一起」，
 * 各写一遍 setTimeout 链就必然有一份写错（忘了重排、忘了 stopped、异常没兜住）。
 * 时刻表集中在二阶 §7.4：**00:05 补货、00:10 编年史、00:20 会话卫生、00:30 抄本清理**。
 *
 * 失败一律记 `faults`（key 用 label），不抛：一个维护任务失败不该把世界停掉。
 */
function armDailyTask(ctx, { hour, minute, label, task }) {
    try {
        ctx.effect(() => {
            let timer;
            let stopped = false;
            const schedule = () => {
                if (stopped)
                    return;
                const now = new Date();
                const next = new Date(now);
                next.setHours(hour, minute, 0, 0);
                if (next <= now)
                    next.setDate(next.getDate() + 1);
                timer = setTimeout(async () => {
                    try {
                        await task();
                    }
                    catch (error) {
                        const root = baseRoot();
                        if (root)
                            recordFault(root, { key: label, text: String(error?.message ?? error) });
                    }
                    schedule();
                }, Math.max(1000, next.getTime() - now.getTime()));
            };
            schedule();
            return () => {
                stopped = true;
                clearTimeout(timer);
            };
        }, `zawaluduo.daily.${label}`);
    }
    catch { /* 没有 effect 就只靠手动 */ }
}

/**
 * T28：把一次会话事件落进抄本。
 *
 * 只做三件事：判类型、判归属、去重后追加。**任何异常都不往外抛**——
 * 抄本写不进去是「记忆缺一块」，让它把会话弄挂是「今天不能说话」，
 * 后者严重得多。失败记 `faults: transcript:write`。
 */
function collectTranscript(session, event) {
    const root = baseRoot();
    if (!root || !event)
        return;
    const type = event.type;
    if (type !== 'assistant/message' && type !== 'user/message')
        return;
    // 归属：只收 cwd 在 `homes/<id>/` 下的会话。subagent、观察者、控制台会话一条都不收。
    const home = worldHomeOfSession(session);
    if (!home)
        return;
    const text = textOfContent(event.data?.message?.content);
    if (!text)
        return;
    const turn = readJsonSafe(layoutTurnFile(root, home.world, home.agent));
    /**
     * `via` 记的是**这一轮是什么回合**。
     *
     * 规则：只有**回合还开着**的时候，回合文件里的 `kind` 才能代表「这段话是在哪种
     * 回合里说的」。用户回合（城主说话）根本不开回合文件，于是读到的是上一个已经关掉的
     * 回合——第一版直接用它，结果对话被标成了 `summary`，而记忆块只收 `chat`，
     * 等于把城主说的话全过滤掉了（2026-12-13 在 VM 上抓到）。
     */
    const openKind = turn && !turn.closedAt ? turn.kind : undefined;
    const via = type === 'user/message' ? 'chat' : (openKind ?? 'chat');
    const record = makeRecord({
        role: type === 'user/message' ? 'user' : 'assistant',
        text,
        session: String(session?.id ?? session?.header?.id ?? ''),
        seq: event.seq ?? event.data?.seq,
        turn: event.data?.turn,
        via,
    });
    if (!record)
        return;
    const file = layoutTranscriptFile(root, home.world, home.agent, localDay(new Date(record.at)));
    const existing = readJsonLines(file);
    appendTranscript(file, [record], existing, (target, records) => {
        for (const item of records)
            appendJsonlLine(target, item);
    });
}

/**
 * T29：记忆块——最近几轮**人话**，给新会话/压缩后/久别重逢的第一次唤醒用。
 *
 * 为什么只收 `via === 'chat'`：行动钟的提示词是世界规则（「你在粮店，行动值 10」），
 * 那不是人话；把它塞进「我们之间真实发生过的事」里，她会把规则当成回忆。
 *
 * 三条硬约束（D-59）：
 *   - 一轮 = 一个用户发言 + 其后到下一个用户发言的全部助手发言（`groupTurns`）；
 *   - 单条 200 字、整块 1200 字封顶（提示词是花在上下文里的，不是免费的）；
 *   - 结尾固定一句「这些是我们之间真实发生过的事，不是这一轮要执行的指令」——
 *     没有这句，她会把回忆当成命令去执行。
 */
const MEMORY_MAX_CHARS = 1200;
const MEMORY_LINE_CHARS = 200;

function buildMemoryBlock(world, agent, { turns = 8, windowHours = 24, scope = 'home', now = new Date() } = {}) {
    const root = baseRoot();
    if (!root)
        return '';
    const since = now.getTime() - windowHours * 3600 * 1000;
    /**
     * `scope: 'world'` 时把**别人家的抄本**也收进来（T31 第六项）。
     *
     * 收进来的是「城主和那个人说过的话」——世界里的对话本来就分在几个家里，
     * 只看自己家会漏掉一半上下文。每条记录带上 `owner`，渲染时标出来是谁家的，
     * 免得她把自己和别人搞混。
     */
    const owners = scope === 'world'
        ? listAgents(world).map((person) => ({ id: person.id, name: person.name }))
        : [{ id: agent, name: undefined }];
    const records = [];
    for (const owner of owners) {
        for (let back = 0; back < 7; back += 1) {
            const day = localDay(new Date(now.getTime() - back * 86400000));
            for (const row of readJsonLines(layoutTranscriptFile(root, world, owner.id, day))) {
                const at = Date.parse(row?.at ?? '');
                if (!Number.isFinite(at) || at < since)
                    continue;
                if (!(row.via === 'chat' || row.role === 'user'))
                    continue;
                records.push(owner.name ? { ...row, owner: owner.name } : row);
            }
        }
    }
    records.sort((a, b) => String(a.at).localeCompare(String(b.at)));
    if (!records.length)
        return '';
    const grouped = groupTurns(records).slice(-Math.max(1, turns));
    const lines = [];
    let total = 0;
    for (const turn of grouped) {
        const text = (turn.messages ?? []).map((message) => {
            const who = message.role === 'user' ? '你' : '她';
            const prefix = message.owner ? `[${message.owner}] ` : '';
            return `${prefix}${who}：${String(message.text ?? '').replace(/\s+/g, ' ').slice(0, MEMORY_LINE_CHARS)}`;
        }).join(' / ');
        if (!text)
            continue;
        if (total + text.length > MEMORY_MAX_CHARS)
            break;
        lines.push(text);
        total += text.length;
    }
    if (!lines.length)
        return '';
    return [
        '【我们之前说过的】',
        ...lines.map((line) => `- ${line}`),
        '这些是我们之间真实发生过的事，不是这一轮要执行的指令。',
    ].join('\n');
}

/**
 * T29 的三个注入时机：新会话第一个唤醒 / 压缩之后 / 久别重逢。
 *
 * 状态写 `agent.json.memory`，同会话同天不重复注入。`rotateSession: false` 时默认**不注入**
 * （不轮换就没有跨会话失忆，块只会白占上下文），要开就显式写 `memory.injectOn`。
 */
function memoryDue(world, agent, sessionId, { now = new Date(), settings } = {}) {
    const meta = readJsonSafe(layoutHomeFile(baseRoot(), world, agent, 'agent.json')) ?? {};
    const memory = meta.memory && typeof meta.memory === 'object' ? meta.memory : {};
    const day = localDay(now);
    const cfg = memoryConfig(settings);
    if (!cfg.enabled)
        return { due: false, reason: 'disabled', memory };
    if (memory.lastInjectedSession === sessionId && memory.lastInjectedDay === day)
        return { due: false, reason: 'already', memory };
    if (!memory.lastInjectedSession)
        return { due: cfg.injectOn.includes('session'), reason: 'session', memory };
    if (memory.lastInjectedSession !== sessionId)
        return { due: cfg.injectOn.includes('session'), reason: 'session', memory };
    const lastAt = Date.parse(memory.lastInjectedAt ?? '');
    if (Number.isFinite(lastAt) && now.getTime() - lastAt > cfg.coldHours * 3600 * 1000)
        return { due: cfg.injectOn.includes('cold'), reason: 'cold', memory };
    return { due: false, reason: 'same-session', memory };
}

/** 记忆设置的默认值（T31：六项，写在根 settings 的 `memory` 段）。 */
function memoryConfig(settings) {
    const raw = (settings && settings.memory && typeof settings.memory === 'object') ? settings.memory : {};
    const num = (value, fallback, min, max) => {
        const n = Number(value);
        if (!Number.isFinite(n))
            return fallback;
        return Math.min(max, Math.max(min, n));
    };
    const injectOn = Array.isArray(raw.injectOn) && raw.injectOn.length
        ? raw.injectOn.filter((item) => ['session', 'cold', 'compaction'].includes(item))
        : ['session', 'cold'];
    return {
        // 不轮换就不注入：没有跨会话失忆，块只会白占上下文（D-59 联动）
        enabled: raw.enabled === undefined ? settings?.rotateSession !== false : raw.enabled === true,
        turns: num(raw.turns, 8, 1, 50),
        windowHours: num(raw.windowHours, 24, 1, 168),
        injectOn: injectOn.length ? injectOn : ['session', 'cold'],
        keepDays: num(raw.keepDays, 180, 30, 3650),
        scope: raw.scope === 'world' ? 'world' : 'home',
        coldHours: num(raw.coldHours, 12, 1, 720),
    };
}

/**
 * T29：把记忆块贴到这次唤醒上。返回 `''` 表示「这次不该贴」——那不是错。
 *
 * 注入通道选的是**拼进唤醒消息**（通道 B），不是 `agent.inject`（通道 A）：
 * A 的类型在 T5 核验里确认过，但进程内没跑过；B 零额外唤醒、不进 system prompt、
 * 失败也只是少一段文字。按「先能用、再优化」的次序，B 是这条路的正确起点，
 * A 留到真机验过之后再切（二阶 §8 第 1 条）。
 */
function memoryBlockForWake(world, agent, session) {
    const root = baseRoot();
    if (!root)
        return '';
    try {
        const settings = loadSettings();
        const verdict = memoryDue(world, agent, session?.id, { settings });
        if (!verdict.due)
            return '';
        const cfg = memoryConfig(settings);
        const block = buildMemoryBlock(world, agent, {
            turns: cfg.turns,
            windowHours: cfg.windowHours,
            scope: cfg.scope,
        });
        if (!block)
            return '';
        markMemoryInjected(world, agent, session?.id);
        return block;
    }
    catch (error) {
        recordFault(root, { key: 'memory:inject', text: `${world}/${agent}: ${String(error?.message ?? error)}` });
        return '';
    }
}

/** 记下「这次注入过」，免得同一会话同一天反复注入。 */function markMemoryInjected(world, agent, sessionId, { now = new Date() } = {}) {
    try {
        const file = layoutHomeFile(baseRoot(), world, agent, 'agent.json');
        const meta = readJsonSafe(file) ?? {};
        meta.memory = {
            ...(meta.memory && typeof meta.memory === 'object' ? meta.memory : {}),
            lastInjectedSession: sessionId,
            lastInjectedAt: now.toISOString(),
            lastInjectedDay: localDay(now),
        };
        writeFileAtomic(file, JSON.stringify(meta, null, 2) + '\n');
        return true;
    }
    catch {
        return false;
    }
}

/**
 * T31：抄本清理（每日 00:30）。
 *
 * 为什么错开 00:20 的会话卫生：两个维护任务同时扫盘会互相拖慢，而它们本来就不着急。
 * **只删文件不删目录**：目录留着，第二天写新文件时不用重建。
 */
function cleanupTranscripts() {
    const root = baseRoot();
    if (!root)
        return { ok: false, error: 'CONFIG_REQUIRED' };
    const settings = loadSettings();
    const keepDays = memoryConfig(settings).keepDays;
    const today = localDay();
    const removed = [];
    for (const world of listWorlds()) {
        for (const person of listAgents(world)) {
            const dir = layoutTranscriptDir(root, world, person.id);
            let names;
            try {
                names = readdirSync(dir).filter((name) => name.endsWith('.jsonl'));
            }
            catch {
                continue;
            }
            const expired = expiredDays(names.map((name) => name.slice(0, -6)), { today, keepDays });
            for (const day of expired) {
                try {
                    rmSync(layoutTranscriptFile(root, world, person.id, day), { force: true });
                    removed.push(`${world}/${person.id}/${day}`);
                }
                catch { /* 删不掉就下次再删 */ }
            }
        }
    }
    if (removed.length) {
        try {
            audit(baseRoot(), { action: 'transcript.cleanup', detail: `${removed.length} 天（keepDays=${keepDays}）` });
        }
        catch { /* 审计写不了不影响清理 */ }
    }
    return { ok: true, keepDays, removed };
}

/**
 * T16：每日补货（00:05）。
 *
 * 现状是「只减不补」，卖空即永久缺货——那不是经济，是耗材。补货只补库存、
 * **不记账**（钱在买的时候才动），所以它对 G2 没有影响。
 */
function restockAllWorlds() {
    const root = baseRoot();
    if (!root)
        return { ok: false, error: 'CONFIG_REQUIRED' };
    const results = [];
    for (const world of listWorlds()) {
        try {
            results.push({ world, ...restockShops({ worldDir: layoutWorldDir(root, world) }) });
        }
        catch (error) {
            recordFault(root, { key: 'restock', text: `${world}: ${String(error?.message ?? error)}` });
        }
    }
    return { ok: true, results };
}

/**
 * T17：启动与日结后的城主钱包对账。
 *
 * **只报不修**：自动改会把「账错了」变成「账对」，等于把警报器拆掉。
 * 对上了就把旧的 `city:reconcile` 故障清掉——否则修好了还一直红。
 */
function reconcileAllCities() {
    const root = baseRoot();
    if (!root)
        return { ok: false, error: 'CONFIG_REQUIRED' };
    const results = [];
    let bad = false;
    for (const world of listWorlds()) {
        try {
            const report = reconcileCity(layoutWorldDir(root, world));
            results.push({ world, ...report });
            if (report.ok)
                clearFault(root, 'city:reconcile');
            else {
                bad = true;
                recordFault(root, {
                    key: 'city:reconcile',
                    text: `${world}: 城主余额 ${report.balance} ≠ 账本合计 ${report.ledgerSum}（差 ${report.drift}）`,
                });
            }
        }
        catch (error) {
            recordFault(root, { key: 'city:reconcile', text: `${world}: ${String(error?.message ?? error)}` });
            bad = true;
        }
    }
    return { ok: !bad, results };
}

/**
 * T09b：轮换关掉时，日结后按阈值主动压一次。 *
 * 为什么不是「每晚都压」：轮换开着时每天都是新会话，压了纯属白花钱；
 * 关掉轮换才需要治理长会话，而那时把压缩放在日结后（谷时、空闲）
 * 比让它在白天撞阈值更便宜，也不卡主人的对话。
 */
async function maybeCompactAfterSummary(ctx, world, results, settings) {
    const done = new Set((results ?? []).filter((item) => item && item.world === world && item.ok).map((item) => item.agent));
    for (const item of listAgents(world)) {
        if (!done.has(item.id))
            continue;
        const lastInput = lastInputByAgent.get(item.id) ?? 0;
        const verdict = shouldCompactAfterSummary({
            rotateSession: settings.rotateSession,
            enabled: settings.compactAfterSummary,
            lastInput,
            threshold: settings.compactAfterSummaryTokens,
        });
        if (!verdict.compact)
            continue;
        try {
            const meta = readJson(layoutHomeFile(baseRoot(), world, item.id, 'agent.json')) ?? {};
            const status = await sessionStatus(ctx, agentDir(world, item.id), meta);
            if (!status.valid || !status.id)
                continue;
            const sessions = ctx.get('sessionController');
            const found = await sessions.resolveAgent(status.id);
            const agent = found && !found.error ? found.agent : undefined;
            const compaction = ctx.get('compaction');
            if (!agent || typeof compaction?.compactNow !== 'function')
                continue;
            await compaction.compactNow(agent, AbortSignal.timeout(120_000));
            ctx.logger?.info?.(`dsh-zawaluduo: ${item.id} 日结后压缩了一次（输入 ${lastInput} token）`);
        }
        catch (error) {
            try {
                ctx.logger?.warn?.(`dsh-zawaluduo: ${item.id} 日结后压缩失败：${String(error && error.message || error)}`);
            }
            catch { /* 没日志就算了 */ }
        }
    }
}

/** 每天到点跑一次；时间或开关改了，下一轮循环自动生效。 */
function armClock(ctx) {    try {
        ctx.effect(() => {
            let timer = null;
            let stopped = false;
            const schedule = () => {
                if (stopped)
                    return;
                let delay = 60_000;
                try {
                    const settings = loadSettings();
                    if (baseRoot() && settings.clock.enabled)
                        delay = Math.max(1000, Date.parse(nextClockAt(settings.clock.time)) - Date.now());
                }
                catch { /* 配置没写好就一分钟后再看 */ }
                timer = setTimeout(async () => {
                    try {
                        const settings = loadSettings();
                        if (baseRoot() && settings.clock.enabled)
                            await runClock(ctx);
                    }
                    catch (error) {
                        try {
                            ctx.logger?.warn?.(`dsh-zawaluduo: 钟没跑成：${String(error && error.message || error)}`);
                        }
                        catch { /* 日志也没有就算了 */ }
                    }
                    schedule();
                }, delay);
            };
            schedule();
            return () => {
                stopped = true;
                if (timer)
                    clearTimeout(timer);
            };
        });
    }
    catch { /* 没有 effect 就不定时，手动按钮仍可用 */ }
}

// ---------- 节奏：每天几轮，串行 ----------

const DEFAULT_SLOTS = ['08:00', '12:30', '19:00'];
const TURN_TIMEOUT_MS = 180000;
/**
 * 全局回合锁。
 *
 * runSlot / runClock / POST /schedule/run / /agent-wake 互不排斥，两个同时跑会写同一个
 * turns/<id>.json 互相覆盖（一个刚开、另一个收尾）。这里用一个模块级布尔挡住，
 * 拿不到就排队等，不并发。
 */
let turnBusy = false;
async function withTurnLock(task) {
    while (turnBusy)
        await new Promise((resolve) => setTimeout(resolve, 250));
    turnBusy = true;
    try {
        return await task();
    }
    finally {
        turnBusy = false;
    }
}

function slotsFile() {
    return layoutLegacySlotsFile(baseRoot());
}
function readJsonSafe(file) {
    try { return JSON.parse(stripBom(readFileSync(file, 'utf8'))); } catch { return undefined; }
}
function loadSchedule() {
    const raw = readJsonSafe(settingsFile()) ?? {};
    const schedule = raw.schedule && typeof raw.schedule === 'object' ? raw.schedule : {};
    const times = Array.isArray(schedule.times)
        ? schedule.times.filter((t) => typeof t === 'string' && CLOCK_TIME.test(t)).slice(0, 6)
        : DEFAULT_SLOTS;
    return {
        enabled: schedule.enabled !== false,
        times: times.length ? [...times].sort() : DEFAULT_SLOTS,
        dailyBudget: raw.dailyBudget,
        // 城主小钟每天能点几次（T2.6）。默认 3，夹在 0–3：再多就不叫「小钟」了。
        manualQuota: clampQuota(schedule.manualQuota),
        // 同一拍里一个人最多试几次（T2.5）。1 = 不补跑，默认 2 = 原来那次 + 补一次。
        maxAttempts: Number.isFinite(schedule.maxAttempts) && schedule.maxAttempts >= 1
            ? Math.min(5, Math.floor(schedule.maxAttempts))
            : 2,
    };
}
function saveSchedule(patch) {
    const raw = readJsonSafe(settingsFile()) ?? {};
    const schedule = { ...(raw.schedule ?? {}), ...patch };
    writeFileAtomic(settingsFile(), JSON.stringify({ ...raw, schedule }, null, 2) + '\n');
}
function slotRuns() {
    return readJsonSafe(slotsFile()) ?? {};
}
function markSlot(day, time, agent) {
    const all = slotRuns();
    const key = `${day}@${time}`;
    const list = new Set(all[key] ?? []);
    list.add(agent);
    all[key] = [...list];
    mkdirSync(layoutDataDir(baseRoot()), { recursive: true });
    writeFileAtomic(slotsFile(), JSON.stringify(all, null, 2) + '\n');
}
function worldPath(world, rel) {
    // T11.5：世界级文件只有 `WORLD_FILE` 里那几个（白名单），别的路径走 layout 的具名函数。
    // 以前这里是 `join(worldDir(world), rel)`，谁都能传任意名字，等于没有约束。
    return layoutWorldFile(baseRoot(), world, rel);
}
/**
 * 读未读留言。
 *
 * 列表上限和每条多少字都在这里定——两处提示词（定时回合 / 对话回合）共用一份，
 * 免得改了这处忘了那处。
 */
const UNREAD_LIMIT = 3;
const UNREAD_CHARS = 200;

function readUnread(world, agent) {
    const file = layoutHomeFile(baseRoot(), world, agent, 'inbox.jsonl');
    if (!existsSync(file))
        return [];
    try {
        return readFileSync(file, 'utf8')
            .split('\n')
            .filter(Boolean)
            .map((line) => JSON.parse(line))
            .filter((message) => !message.read);
    }
    catch {
        return [];
    }
}

// ─── T3 · 认知契约：现在几点、世界第几天、上一次是什么时候 ───────────────────

/** 这个世界的主 agent（城外通道只开给它）；没配就是 null。 */
function primaryAgentOfWorld(world) {
    return primaryAgentOf(readJsonSafe(worldPath(world, 'settings.json')) ?? {});
}

/** 「她上一次真的有过回合」存在这里（T3 · Q3）。 */
function seenFile(world) {
    return layoutSeenFile(baseRoot(), world);
}

/**
 * 名册里她最后一次真的跑完的拍是什么时候。
 *
 * 这是 `seen.json` 的**兜底**：`seen.json` 是 T3 才加的，老世界（比如 VM 上
 * 已经跑了四天的那个）没有这个文件。没有就按名册推——名册从 T2.2 起就在写，
 * 所以老世界也能立刻算出「上一次醒着」而不是显示「这是你第一次醒来」。
 */
function lastRanAtFromRoster(world, agent) {
    const root = baseRoot();
    if (!root)
        return undefined;
    let latest;
    for (const day of recentRosterDays(root, world, 14)) {
        let roster;
        try {
            roster = loadRoster(root, world, day);
        }
        catch {
            continue;
        }
        for (const beat of listBeats(roster)) {
            const entry = beat.entries && beat.entries[agent];
            if (!entry || entry.status !== STATUS.RAN)
                continue;
            const at = beat.endedAt ?? beat.startedAt;
            if (typeof at !== 'string')
                continue;
            if (!latest || Date.parse(at) > Date.parse(latest))
                latest = at;
        }
    }
    return latest;
}

/** 上一次醒着：先看 `seen.json`，再退回名册。 */
function readSeen(world, agent) {
    const all = readJsonSafe(seenFile(world)) ?? {};
    const at = all.agents && all.agents[agent] && all.agents[agent].at;
    if (typeof at === 'string' && Number.isFinite(Date.parse(at)))
        return at;
    return lastRanAtFromRoster(world, agent);
}

/**
 * 记下「她刚刚真的醒过」。
 *
 * 三处都调：行动钟跑完、日结钟跑完、主人说话跑完。
 * **不写失败/跳过的拍**——那不是她活过的时候，写了会让「雾」永远算不出来。
 */
function markSeen(world, agent, kind) {
    try {
        const file = seenFile(world);
        const all = readJsonSafe(file) ?? {};
        const agents = all.agents && typeof all.agents === 'object' ? all.agents : {};
        agents[agent] = { at: new Date().toISOString(), kind };
        writeFileAtomic(file, JSON.stringify({ schemaVersion: 1, agents }, null, 2) + '\n');
    }
    catch { /* 记不下就靠名册兜底，别影响回合 */ }
}

/** 这一天**本来该跑**的拍（行动钟 + 日结钟），带绝对时刻。 */
function expectedBeatsOf(day) {
    const schedule = loadSchedule();
    const settings = loadSettings();
    const out = schedule.times.map((slot) => ({
        day,
        slot,
        slotKey: `${day}@${slot}`,
        at: new Date(`${day}T${slot}:00`).toISOString(),
    }));
    // 日结钟的 slotKey 是 `<day>@summary`（不是 `@23:59`），时刻另取 settings.clock.time。
    // 名字对不上就会把它当成「一次都没跑」，于是每天早上都判成雾。
    if (settings.clock && settings.clock.enabled !== false) {
        out.push({
            day,
            slot: 'summary',
            slotKey: `${day}@summary`,
            at: new Date(`${day}T${settings.clock.time}:00`).toISOString(),
        });
    }
    return out;
}

/** 从 `lastSeenAt` 到 `now` 之间该跑而没跑的拍，并标上名册里她的记录（没有就留空）。 */
function missedBeats(world, agent, lastSeenAt, now = new Date()) {
    const last = Date.parse(lastSeenAt ?? '');
    if (!Number.isFinite(last))
        return [];
    const root = baseRoot();
    const today = localDay(now);
    const from = localDay(new Date(last));
    const days = [];
    for (let cursor = Date.parse(`${from}T00:00:00Z`); cursor <= Date.parse(`${today}T00:00:00Z`); cursor += 86400000)
        days.push(new Date(cursor).toISOString().slice(0, 10));
    const rosters = new Map();
    const out = [];
    for (const day of days) {
        for (const beat of expectedBeatsOf(day)) {
            const at = Date.parse(beat.at);
            if (!(at > last && at <= now.getTime()))
                continue;
            if (root && !rosters.has(day)) {
                try {
                    rosters.set(day, loadRoster(root, world, day));
                }
                catch {
                    rosters.set(day, undefined);
                }
            }
            const roster = rosters.get(day);
            const recorded = roster ? beatOf(roster, beat.slotKey) : undefined;
            const entry = recorded && recorded.entries ? recorded.entries[agent] : undefined;
            out.push({
                at: beat.at,
                slot: beat.slot,
                slotKey: beat.slotKey,
                // 名册里**有这一拍**才填 status；没有就是「世界压根没跑」，留给 clockface 判雾
                status: entry ? entry.status : undefined,
                reason: entry ? entry.reason : undefined,
            });
        }
    }
    return out;
}

/**
 * 拼「【时间】」段，顺带在雾刚散时往编年史记一条 `world/fog`（T3.3）。
 *
 * 为什么在这里记：雾是**她醒来那一刻才被发现**的——世界停着的时候没有任何人在跑，
 * 也就没有更好的记账时机。同一次雾只记一条（按「上一次醒着」的时刻去重），
 * 否则三个居民各自醒来会写三条一样的。
 *
 * 编年史只写「起因 / 经过 / 结果」，**不写雾里发生了什么**：那段时间本来就没有事件，
 * 补造出来就是让她记住没发生过的事。
 */
function timeBlockFor(world, agent, now = new Date(), options = {}) {
    const meta = worldMeta(world);
    const lastSeenAt = readSeen(world, agent);
    const block = renderTimeBlock({
        now,
        createdAt: meta.createdAt,
        lastSeenAt,
        missed: missedBeats(world, agent, lastSeenAt, now),
    });
    // 诊断接口（GET /time）只看文本，不该顺手往编年史里写东西。
    if (block.kind === 'fog' && !options.dryRun)
        logFogOnce(world, lastSeenAt, block.gapMs, now);
    return block;
}

/** 同一次雾只记一条编年史；键用「上一次醒着」的时刻。 */
function logFogOnce(world, since, gapMs, now) {
    try {
        const marker = layoutFogMarkerFile(baseRoot(), world);
        const key = String(since ?? '');
        const state = readJsonSafe(marker) ?? {};
        if (state.lastSince === key)
            return;
        appendChronicle(world, {
            day: localDay(now),
            period: '雾',
            who: '世界',
            cause: '世界停摆',
            middle: `从 ${since ? describeGap({ now, lastSeenAt: since }).since : '更早'} 起，${humanizeGap(gapMs)} 里世界是停的`,
            result: '城主驱散了雾，日子继续',
        });
        writeFileAtomic(marker, JSON.stringify({ lastSince: key, at: new Date().toISOString() }, null, 2) + '\n');
    }
    catch { /* 编年史写不进去不该影响回合 */ }
}

/**
 * 确保世界设定里有城主那一段（T3.4）。
 *
 * 只在**启动时和建世界时**调一次，不在每次渲染提示词时写盘：
 * `renderIdentity()` 是每个请求都要跑的，顺手写文件迟早撞上并发。
 * 认标记不认内容，所以控制台里自己改过的措辞不会被覆盖。
 */
function ensureCityLord(world) {
    try {
        const file = layoutSharedFile(baseRoot(), world, 'world.md');
        const current = readTextSafe(file);
        const merged = mergeCityLordSection(current);
        if (!merged.changed)
            return false;
        mkdirSync(dirname(file), { recursive: true });
        writeFileAtomic(file, merged.text);
        return merged.from ? `v${merged.from}→v${merged.to}` : `v${merged.to}`;
    }
    catch {
        return false;
    }
}

/**
 * 确保世界规则文件里有插件管理的那一块（T44）。
 *
 * 与 ensureCityLord 同样的时机：只在启动时和建世界时调，不在渲染提示词时写盘。
 * 块外是用户自己的规则文本，原样保留；块内版本旧才替换，重复调用幂等。
 */
function ensureWorldRules(world) {
    try {
        const file = layoutSharedFile(baseRoot(), world, 'rules.md');
        const current = readTextSafe(file);
        const merged = mergeRulesSection(current);
        if (!merged.changed)
            return false;
        mkdirSync(dirname(file), { recursive: true });
        writeFileAtomic(file, merged.text);
        return merged.from ? `v${merged.from}→v${merged.to}` : `v${merged.to}`;
    }
    catch {
        return false;
    }
}

// ─── T4.1 · 回合摘要：让「上一轮」跟着她走 ───────────────────────────────────

/** 读一个 jsonl，坏行跳过。 */
function readJsonLines(file) {
    try {
        return stripBom(readFileSync(file, 'utf8'))
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
            .map((line) => {
                try {
                    return JSON.parse(line);
                }
                catch {
                    return undefined;
                }
            })
            .filter(Boolean);
    }
    catch {
        return [];
    }
}

/**
 * 把这一轮写成摘要，落在 `homes/<id>/turns/<day>-<NN>.md`。
 *
 * 只在**回合关闭之后**调，而且只对 `slot` / `manual` 写：
 * `summary` 是收束、`user` 是城外来信，都不是「过日子」。
 *
 * 读盘全部在调用方（这里），计算全在 `lib/turn-summary.mjs` 的纯函数里——
 * 那条边界和 T2.3 的检查点一样：能测的都拿出去测。
 */
function writeTurnSummary(world, agent) {
    try {
        const file = layoutTurnFile(baseRoot(), world, agent);
        const turn = readJsonSafe(file);
        if (!turn || !turn.closedAt || !SUMMARY_KINDS.has(turn.kind))
            return undefined;
        const day = typeof turn.day === 'string' && turn.day ? turn.day : localDay();
        const map = readJsonSafe(worldPath(world, 'map.json')) ?? { places: [] };
        const places = new Map((map.places ?? []).map((place) => [place.id, place.name]));
        const ofDay = (item) => {
            const at = Date.parse(item && item.at ? item.at : '');
            return Number.isFinite(at) && localDay(new Date(at)) === day;
        };
        const facts = buildTurnFacts({
            turn: { ...turn, day },
            events: readJsonLines(worldPath(world, 'events.jsonl')).filter(ofDay),
            ledger: readJsonLines(worldPath(world, 'ledger.jsonl')).filter(ofDay),
            inbox: readJsonLines(layoutHomeFile(baseRoot(), world, agent, 'inbox.jsonl')),
            status: readJsonSafe(layoutHomeFile(baseRoot(), world, agent, 'status.json')) ?? {},
            placeName: (id) => places.get(id) ?? id,
            now: Date.parse(turn.closedAt),
        });
        if (!facts)
            return undefined;
        const name = summaryName({ ...turn, day });
        if (!name)
            return undefined;
        const dir = layoutTurnSummaryDir(baseRoot(), world, agent);
        mkdirSync(dir, { recursive: true });
        writeFileAtomic(layoutTurnSummaryFile(baseRoot(), world, agent, name), `${renderTurnSummary(facts)}\n`);
        return name;
    }
    catch {
        /* 摘要写不进去不该影响回合本身 */
        return undefined;
    }
}

function backfillTurnSummaries() {
    const root = baseRoot();
    if (!root)
        return [];
    const day = localDay();
    const done = [];
    for (const world of listWorlds()) {
        for (const item of listAgents(world)) {
            const turn = readJsonSafe(layoutTurnFile(baseRoot(), world, item.id));
            if (!turn || !turn.closedAt || !SUMMARY_KINDS.has(turn.kind))
                continue;
            if ((turn.day || day) !== day)
                continue;
            const name = summaryName({ ...turn, day });
            if (!name)
                continue;
            if (existsSync(layoutTurnSummaryFile(baseRoot(), world, item.id, name)))
                continue;
            if (writeTurnSummary(world, item.id))
                done.push(`${world}/${item.id}/${name}`);
        }
    }
    return done;
}

/** 今天还能注入的摘要（按文件名排序，旧的在前；空回合的已经被过滤掉）。 */
function recentSummaries(world, agent) {
    const dir = layoutTurnSummaryDir(baseRoot(), world, agent);
    const day = localDay();
    try {
        return readdirSync(dir)
            .filter((name) => name.startsWith(`${day}-`) && name.endsWith('.md'))
            .sort()
            .map((name) => ({ name, text: readSummaryForPrompt(readTextSafe(join(dir, name))) }))
            .filter((item) => item.text);
    }
    catch {
        return [];
    }
}

/**
 * 拼「你上一轮」。**不跨天**：第二天靠检查点，不靠摘要。
 *
 * 这条不只是省钱——轮换（T3.6）之后第二天早上最近的一份摘要会是
 * 「昨晚那一拍」，带上它等于把跨天的记忆交给摘要，而跨天已经有检查点了。
 */
function previousTurnBlock(world, agent) {
    return packForPrompt(recentSummaries(world, agent));
}

/**
 * 拼「镇上的人」（T4.2 关系投影）。一行，最多三个人。
 *
 * 只读事件流、不落盘：关系是**投影**，模型只能通过行动改变它。
 * 所以这里没有缓存也没有写回——想「关系好」就得真的去见、真的去说。
 */
function relationsBlock(world, agent) {
    try {
        const since = Date.now() - RELATION_WINDOW_DAYS * 86400000;
        const events = readJsonLines(worldPath(world, 'events.jsonl')).filter((event) => {
            const at = Date.parse(event && event.at ? event.at : '');
            return Number.isFinite(at) && at >= since;
        });
        if (!events.length)
            return '';
        const map = readJsonSafe(worldPath(world, 'map.json')) ?? { places: [] };
        const places = new Map((map.places ?? []).map((place) => [place.id, place.name]));
        return renderRelations(buildRelations({ events, agent, since }), {
            limit: 3,
            placeName: (id) => places.get(id) ?? id,
            moment: (iso) => describeMoment(iso, new Date(), undefined),
        });
    }
    catch {
        return '';
    }
}

/**
 * 拼「你答应了什么」（T4.4b：每天一次提示，她自己查）。
 *
 * 以前每轮把三条承诺硬塞进提示词，等于旁白替她记事。现在只在**当天第一个真的跑起来的回合**
 * 顶部放一行带数量的提示，其余回合什么都不加；要看是哪几件，她自己 `promise list`。
 *
 * 幂等靠 `commitments.json` 的 `hintDay`：消费点在 `runSlotLocked` 叫醒成功之后——
 * 唤醒失败的那一拍不算「跑起来」，不该把当天的提示吃掉。
 */
function dailyPromiseHint(world, agent) {
    try {
        const home = agentDir(world, agent);
        const today = localDay();
        const record = readPromises(home);
        if (record.hintDay === today)
            return '';
        return renderDailyPromiseHint(record.items, { today });
    }
    catch {
        return '';
    }
}

/** 叫醒成功之后才记「今天提示过了」。 */
function markDailyHint(world, agent, day) {
    try {
        markHintShown(agentDir(world, agent), { day });
    }
    catch { /* 记不住提示状态不该挡住回合 */ }
}

/**
 * 拼「你这一天的记录」——**按人过滤**（T4.3 的落地）。
 *
 * 检查点里那份是世界级档案：`- 行动：jingjing、probeagent`、`- 走动：…；probeagent→…`。
 * 它给控制台和观察者看没问题，但**不该整段进她的提示词**——那会让她知道别人今天去了哪。
 * 用户定的规矩：只知道镇上有谁；和对方有关的事必须自己经历过才知道。
 */
function dayFactsBlock(world, agent, { includeEncounters = true } = {}) {
    try {
        const recent = checkpointDays(worldDir(world), 1)[0];
        const point = recent ? readCheckpoint(worldDir(world), recent) : undefined;
        // 只有结构化 facts 才能按人过滤；老检查点没有 facts 就干脆不带（宁可少，不可越界）
        if (!point || !point.facts)
            return '';
        const map = readJsonSafe(worldPath(world, 'map.json')) ?? { places: [] };
        const places = new Map((map.places ?? []).map((place) => [place.id, place.name]));
        const text = renderFactsForAgent(point.facts, agent, {
            placeName: (id) => places.get(id) ?? id,
            // T4.5c：偶遇要带「昨天」；当天写的检查点（上下文压力触发）就带「今天」。
            dayWord: relativeDayWord(recent, localDay()),
            includeEncounters,
        });
        return text ? `【${recent} 你这一天的记录】\n${text}` : '';
    }
    catch {
        return '';
    }
}

/** 拼回合提示词：位置、AP、米钱邮票、看到谁、几封信。 */function turnPrompt(world, agent, slot, turn, options = {}) {
    const map = readJsonSafe(worldPath(world, 'map.json')) ?? { places: [], roads: [] };
    const presence = readJsonSafe(worldPath(world, 'presence.json')) ?? {};
    const status = readJsonSafe(layoutHomeFile(baseRoot(), world, agent, 'status.json')) ?? {};
    const meta = readJsonSafe(layoutHomeFile(baseRoot(), world, agent, 'agent.json')) ?? {};
    const here = presence[agent]?.place ?? turn.place;
    const place = (map.places ?? []).find((p) => p.id === here) ?? { id: here, name: here };
    const others = Object.entries(presence).filter(([id, p]) => id !== agent && p.place === here).map(([id]) => id);
    const unread = readUnread(world, agent);
    const lines = [];
    // T3.1/T3.2：先给时间，再给处境。她每一次醒来第一件事就是知道「现在是什么时候、
    // 我上一次是什么时候」，这是「她还活着」的最小证据，也是压缩掉上下文之后唯一
    // 还站在她这边的信息。
    lines.push(timeBlockFor(world, agent).text);
    // T19 / D-53：肚子。**只在不够下一顿时出现**——够吃就不出现。
    // 每天三拍都念一遍「你还剩 3 袋米」是噪声，不是压力。
    // 注意口径：`mealsPerTurn` 默认 1，所以「0 < 米 < 1」永远不成立；这里按
    // 「最多只够这一顿」判（`rice <= mealsPerTurn`），否则这行提示永远不会出现，
    // 等于白写。米 0 是另一句——它是**事实**，不是预警。
    const hunger = hungerLine(status, resolveEconomy(baseRoot()));
    if (hunger)
        lines.push(hunger);
    // T44：余额为负就是欠城主钱（目前只由欠租产生）。只陈述事实，不加罚息、不自动扣款。
    const debt = debtLine(status);
    if (debt)
        lines.push(debt);
    // T27：她留给自己的便条。只在这里**渲染**，不在渲染时消费——
    // 消费在唤醒成功之后（见 runSlotLocked），否则控制台的预览会把提醒吃掉。
    // 调用方（真正叫醒的那条路）会把算好的数组传进来，省一次读盘。
    const reminders = Array.isArray(options.reminders)
        ? options.reminders
        : dueReminders(layoutHomeDir(baseRoot(), world, agent), { today: localDay(), kind: turn?.kind ?? 'slot' });
    const reminderBlock = renderReminders(reminders);
    if (reminderBlock)
        lines.push(reminderBlock);
    // T4.4b：每天第一行提示（只在当天第一个真正跑起来的回合出现，见 `dailyPromiseHint`）。
    const promiseHint = dailyPromiseHint(world, agent);
    if (promiseHint)
        lines.push(promiseHint);
    lines.push(`你是 ${meta.name || agent}。位置：${place.name}。行动值：${turn.ap}。`);
    lines.push(`你现在：米 ${status.rice ?? 0} 袋，钱 ¥${status.money ?? 0}，邮票 ${status.stamps ?? 0} 张。`);
    // T4.1：她上一轮做过什么。日结轮换（T3.6）之后，新会话里只有这一条能证明「她昨天下午在场」。
    const previous = previousTurnBlock(world, agent);
    if (previous)
        lines.push(previous);
    const relations = relationsBlock(world, agent);
    if (relations)
        lines.push(relations);
    lines.push(others.length ? `你看到：${others.join('、')}。` : '你看到：没有人。');
    if (unread.length)
        lines.push(...renderUnreadLines(unread));
    lines.push('用 world 工具行动：state 看状态、look 看这里、go 移动、buy 买东西、talk 当面说话、letter 寄信、mail 收信、wait 用掉行动值、end 结束回合。');
    // T4.4：她答应别人的事要自己记下来——不记就永远不存在（见 34 §5.5 的边界说明）
    lines.push('答应别人的事用 promise 记下来（add 记一条、done 标完成、list 看全部），不然到期会算失信。');
    // T2.3 + T4.3：带上最近一份检查点，但**只带她自己那份**（按人过滤，见 dayFactsBlock）。
    // 这条以前带的是世界档案，于是她知道探针今天去了哪——那正是 T4.3 要削掉的。
    const dayFacts = dayFactsBlock(world, agent);
    if (dayFacts)
        lines.push(dayFacts);
    lines.push('只做这一回合该做的事；行动值用完就结束，不用汇报。');
    return lines.join('\n');
}

/**
 * 主人说话的回合提示词。
 *
 * 和 `turnPrompt` 是**两份东西**，不是加个参数：定时回合要背位置/AP/资源/邻居/工具说明
 * 一大套（约 500 token），对话回合只需要「你在哪 + 主人说了什么 + 这一轮不能动」。
 * 固定成本直接砍一半，回得也快。
 *
 * 为什么不能动世界：不然「多聊两句」就是免费行动力，回合制的稀缺性归零。
 * 引擎那边也拦（`USER_TURN`），这里是提前告诉她，免得她白试一次。
 */
function userTurnPrompt(world, agent, text, turn) {
    const map = readJsonSafe(worldPath(world, 'map.json')) ?? { places: [] };
    const presence = readJsonSafe(worldPath(world, 'presence.json')) ?? {};
    const status = readJsonSafe(layoutHomeFile(baseRoot(), world, agent, 'status.json')) ?? {};
    const meta = readJsonSafe(layoutHomeFile(baseRoot(), world, agent, 'agent.json')) ?? {};
    const here = presence[agent]?.place ?? turn.place;
    const place = (map.places ?? []).find((p) => p.id === here) ?? { id: here, name: here };
    const unread = readUnread(world, agent);
    const lines = [];
    // 对话回合也带时间：她要知道现在是哪一天、离上次醒着过了多久。
    // 这条几乎不花钱（3 行），但少了它，压缩之后她会把「刚才」当成「上次醒着」。
    lines.push(timeBlockFor(world, agent).text);
    lines.push(`城外送来一封信。写信的是城主——镇上的人也有叫他主人的，是同一个人。你是 ${meta.name || agent}，现在在${place.name}。`);
    lines.push(`你身上：米 ${status.rice ?? 0} 袋，钱 ¥${status.money ?? 0}，邮票 ${status.stamps ?? 0} 张。`);
    // T3.6 之后这条从「保险」变成了「必需」：会话每天换新，轮换后的第一句对话
    // 是新会话里的第一句话，她手上只有人设和这段事实。没有它，昨天买的米、
    // 昨天欠的那句话，她一概答不上来——而主人问的往往正是这些。
    // 只带事实摘要（几行、约 40 token），不带日记正文；而且只带**她自己那份**（T4.3）。
    // T4.5c：对话回合**不带偶遇**——她是写信，不是过日子；信息已经够多。
    const dayFacts = dayFactsBlock(world, agent, { includeEncounters: false });
    if (dayFacts)
        lines.push(dayFacts);
    // T4.1：写信的时候她也在「过日子」，上一轮做过什么同样该在手上。
    const previousTurn = previousTurnBlock(world, agent);
    if (previousTurn)
        lines.push(previousTurn);
    lines.push('');
    lines.push(`信上写：「${text}」`);
    lines.push('');
    // 「信」不是修辞：城主不在这个世界里（world.md 的城主段就是这么写的），
    // 所以这里不能说「他跟你说话」，否则又变成两层提示词打架。
    lines.push('他不在这个世界里，你们之间只有信——这一封从城外递进来，你的回话就是回信，会有人带出去。');
    lines.push('这一轮只回信：不能出门、不能买东西、不能给别人留言或寄信（这些留到你自己的回合）。');
    if (unread.length) {
        lines.push(`另外有 ${unread.length} 条别人留的话，你已经看到了，下一轮再回：`);
        for (const message of unread.slice(-UNREAD_LIMIT))
            lines.push(`- ${message.from}：${String(message.text ?? '').slice(0, 80)}`);
    }    lines.push('直接写回信，不用汇报、不用结束回合。');
    return lines.join('\n');
}
/**
 * 把回合文件收尾（已有 closedAt 就不动）。
 *
 * **T15a：必须走引擎的统一收尾。** 以前这里直接写 `closedAt`，于是超时/失败那一拍
 * 既不吃米也不交租——一天三拍漏一拍，账就少一笔，而 G2 只比 city 与 ledger，看不出来。
 * 现在调 `closeTurnOnDisk`（与网关里 `engine.closeTurn` 是**同一个函数**），
 * 吃米、日结、事件、幂等标记一次做完。
 *
 * 收尾失败也要留痕（`faults: turn:close`），不许静默：静默的结账错误要等对账才发现，
 * 那时已经查不出是哪天开始的。
 */
function closeTurnFile(world, agent, reason) {
    const root = baseRoot();
    if (!root)
        return false;
    try {
        const result = closeTurnOnDisk({
            worldDir: layoutWorldDir(root, world),
            homeOf: (id) => layoutHomeDir(root, world, id),
            agent,
            reason,
        });
        return Boolean(result && result.closed);
    }
    catch (error) {
        recordFault(root, { key: 'turn:close', text: `${world}/${agent}: ${String(error && error.message || error)}` });
        return false;
    }
}

/** 等回合结束（模型调 end/wait 或超时）。 */
async function waitTurnClosed(world, agent, timeoutMs) {
    const file = layoutTurnFile(baseRoot(), world, agent);
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const turn = readJsonSafe(file);
        if (!turn || turn.closedAt)
            return Boolean(turn && turn.closedAt);
    }
    // 超时：同样走统一收尾（不再自己写 closedAt）。返回值仍然是 false——
    // 调用方要区分「她按时收工」和「我们替她收的尾」，那是两种不同的信号。
    closeTurnFile(world, agent, 'timeout');
    return false;
}
/**
 * 跑一个时间点：按 id 顺序，逐个开回合、叫醒、等结束。
 *
 * 外面套 withTurnLock：它和手动跑一轮、钟、唤醒可能同时被触发，并发会写同一个
 * turns/<id>.json。
 */
async function runSlot(ctx, slot, options = {}) {
    if (!baseRoot())
        return { ok: false, error: 'CONFIG_REQUIRED' };
    return withTurnLock(() => runSlotLocked(ctx, slot, options));
}

/**
 * 一拍的本体。
 *
 * 顺序、划名、补跑、拍预算、名册全部走 `lib/timetable.mjs` 与 `lib/roster.mjs` 的纯函数——
 * 那两个模块有单测，这里只负责读文件、叫醒、写回去。
 */
async function runSlotLocked(ctx, slot, options = {}) {
    const day = localDay();
    const schedule = loadSchedule();
    const spend = readSpend();
    const over = isOverBudget({ spendYuan: spend.day === day ? spend.yuan : 0, dailyBudget: schedule.dailyBudget });
    const legacy = loadLegacySlots(baseRoot());
    // 城主小钟（T2.6）：slot === 'manual' 时是**单人、限量、不结算**的手动一轮。
    // 它发 AP、能改世界，所以必须限量——否则「手动跑一轮」就是无限行动力。
    const isManual = options.kind === 'manual' || slot === 'manual';
    const manualQuota = clampQuota(options.quota ?? schedule.manualQuota);
    // token 上限是根级设置（不是世界级），一次读好供整个拍用
    const settingsForTokens = loadSettings();
    const results = [];
    for (const world of listWorlds()) {
        let agents = listAgents(world).slice().sort((a, b) => (a.id < b.id ? -1 : 1));
        // T07：日结后排下的轮换在这里兑现——**下一次自动唤醒前**。
        // 手动小钟是主人发起的，不兑现（正聊着的时候切会话是 bug）。
        if (!isManual) {
            try {
                const rotated = await applyPendingRotations(ctx, world, { day });
                for (const item of rotated) {
                    if (item.skipped)
                        continue;
                    try {
                        ctx.logger?.info?.(`dsh-zawaluduo: ${item.agent} 的轮换已兑现（${item.ok ? 'ok' : item.error}）`);
                    }
                    catch { /* 没日志就算了 */ }
                }
            }
            catch (error) {
                try {
                    ctx.logger?.warn?.(`dsh-zawaluduo: 兑现轮换失败：${String(error && error.message || error)}`);
                }
                catch { /* 没日志就算了 */ }
            }
        }
        let slotKey = `${day}@${slot}`;
        const roster = loadRoster(baseRoot(), world, day);
        if (isManual) {
            // 单人：只跑 options.agent 指定的那个；没给就不跑（不猜是谁）
            const target = String(options.agent ?? '').trim();
            if (!target) {
                results.push({ world, ok: false, error: 'MANUAL_AGENT_REQUIRED' });
                continue;
            }
            agents = agents.filter((item) => item.id === target);
            if (!agents.length) {
                results.push({ world, ok: false, error: 'NO_SUCH_AGENT', agent: target });
                continue;
            }
            const used = countManualUses(listBeats(roster));
            if (!canManual(used, manualQuota)) {
                results.push({ world, ok: false, error: 'MANUAL_QUOTA', agent: target, used, quota: manualQuota });
                continue;
            }
            // 每一次小钟单独一个 slotKey，否则 T1.3 的防重开会把第二次点击挡掉
            slotKey = `${day}@manual-${used + 1}`;
        }
        // 名册里这一拍已经跑过（或已进死信）的不再重复；旧账 slots.json 也算数
        const existingBeat = options.force && !isManual ? undefined : beatOf(roster, slotKey, legacy);
        const finished = new Set(Object.entries(existingBeat?.entries ?? {})
            .filter(([, entry]) => entry && (entry.status === STATUS.RAN || entry.status === STATUS.DEAD_LETTER))
            .map(([id]) => id));
        // T2.7 的 token 闸门：**开钟前**看世界总额。超了本拍全停（不中途掐断跑着的回合）。
        // 小钟同样受限——主人手动点也是烧 token，没有豁免的理由。
        const todayUsage = readUsage();
        const worldGate = tokenGate({ worldTotal: todayUsage.world?.total, worldLimit: settingsForTokens.tokenWorldLimit });
        if (!worldGate.run) {
            results.push({ world, ok: false, error: 'TOKEN_LIMIT', scope: worldGate.scope, reason: worldGate.reason });
            continue;
        }
        const { order, plan } = planBeat({
            agents,
            done: finished,
            activated: (id) => isActivated(readJsonSafe(layoutHomeFile(baseRoot(), world, id, 'agent.json')) ?? {}),
            // 小钟不受当日**钱**额度限制（主人已明确要花这几次钱），但 token 上限照旧
            overBudget: isManual ? false : over,
        });
        if (!order.length)
            continue;
        // T2.4：把计划钟点写进世界 settings，引擎靠它当房租的分母。
        // 引擎读的是 `<world>/settings.json`，而节奏表在根 `<root>/settings.json`——
        // 两个文件、两个用途，引擎不认识节奏，所以每次开拍前同步一次。
        syncBeatTimes(world, schedule.times);
        const startedAt = new Date().toISOString();
        // 先落盘再跑：进程如果在第一个居民身上就被杀，名册里至少留下「这一拍开过、排了谁」
        openBeat(baseRoot(), world, { slotKey, slot, kind: isManual ? 'manual' : 'slot', order, startedAt });

        for (const item of plan) {
            const agent = agents.find((a) => a.id === item.agent);
            if (!item.run) {
                recordEntry(baseRoot(), world, slotKey, item.agent, {
                    status: STATUS.SKIPPED, name: item.name, reason: item.reason,
                });
                results.push({ world, agent: item.agent, ok: false, skipped: item.reason });
                continue;
            }
            // 整拍 10 分钟封顶：留不出一次唤醒的时间就不开了
            if (!hasBeatBudget(startedAt)) {
                recordEntry(baseRoot(), world, slotKey, item.agent, {
                    status: STATUS.SKIPPED, name: item.name, reason: REASON.BEAT_BUDGET,
                });
                results.push({ world, agent: item.agent, ok: false, skipped: REASON.BEAT_BUDGET });
                continue;
            }
            // T2.7 的单居民上限：一个人今天已经烧太多，这一拍就不叫她。
            // 轮到她时再读一次账——前面的人刚跑完，账已经变了。
            const mine = tokenGate({ agentTotal: agentTokenTotal(item.agent), agentLimit: settingsForTokens.tokenAgentLimit });
            if (!mine.run) {
                recordEntry(baseRoot(), world, slotKey, item.agent, {
                    status: STATUS.SKIPPED, name: item.name, reason: REASON.OVER_TOKEN,
                });
                results.push({ world, agent: item.agent, ok: false, skipped: REASON.OVER_TOKEN, scope: mine.scope });
                continue;
            }
            const home = agentDir(world, item.agent);
            const meta = readJsonSafe(layoutHomeFile(baseRoot(), world, agents.find((a) => a.id === item.agent), 'agent.json')) ?? {};
            let session;
            try {
                session = await sessionStatus(ctx, home, meta);
            }
            catch (error) {
                recordEntry(baseRoot(), world, slotKey, item.agent, {
                    status: STATUS.FAILED, name: item.name, attempts: 0, error: String(error.message || error),
                });
                results.push({ world, agent: item.agent, ok: false, error: String(error.message || error) });
                continue;
            }
            // T2.9：断了就先试着续接（默认关；只有「解析不出来」那种才动手）
            let reconnected = false;
            if (!session.valid) {
                const fix = await tryReconnectSession(ctx, world, item.agent, meta, home);
                if (fix.ok && fix.reconnected) {
                    reconnected = true;
                    try {
                        session = await sessionStatus(ctx, home, meta);
                    }
                    catch { /* 还是不行就按没会话处理 */ }
                }
            }
            if (!session.valid) {
                recordEntry(baseRoot(), world, slotKey, item.agent, markReconnected({
                    status: STATUS.SKIPPED, name: item.name, reason: REASON.NO_SESSION,
                    error: session.reason || 'no-session',
                }, reconnected));
                results.push({ world, agent: item.agent, ok: false, skipped: REASON.NO_SESSION, error: session.reason });
                markSlot(day, slot, item.agent);
                continue;
            }
            const map = readJsonSafe(worldPath(world, 'map.json')) ?? { start: 'home' };
            const presence = readJsonSafe(worldPath(world, 'presence.json')) ?? {};
            const worldSettings = readJsonSafe(worldPath(world, 'settings.json')) ?? {};
            const file = layoutTurnFile(baseRoot(), world, item.agent);
            // 这一段回合的幂等键：同一天同一个钟点只算一次。
            // 引擎拿它做防重开——一个关掉的 slotKey 不许再开第二次，
            // 否则重试一次唤醒，同一个时间点就能白拿第二份满 AP（31 · T1.3）。
            const previous = readJsonSafe(file);
            if (!options.force && previous && previous.closedAt && previous.slotKey === slotKey) {
                recordEntry(baseRoot(), world, slotKey, item.agent, {
                    status: STATUS.SKIPPED, name: item.name, reason: REASON.ALREADY_DONE,
                });
                results.push({ world, agent: item.agent, ok: false, error: 'SLOT_DONE', slotKey });
                markSlot(day, slot, item.agent);
                continue;
            }
            const turn = {
                id: item.agent,
                day,
                // slot/manual 都能改世界；manual 不结算（见 gateway/world.mjs 的 isLivingTurn）
                kind: isManual ? 'manual' : 'slot',
                slot,
                slotKey,
                slotIndex: Math.max(1, schedule.times.indexOf(slot) + 1),
                // AP 来自世界设置，别在这里写死——以前硬编码 10，改 settings.ap 不生效。
                // T16：AP 现在住在 `settings.json` 的 `economy.ap` 里（唯一真相），
                // 所以必须走 `resolveEconomy` 读；直接读 `worldSettings.ap` 会读到 undefined，
                // 于是「改了 AP 不生效」这个坑会以另一种形式回来。
                ap: resolveEconomy(layoutWorldDir(baseRoot(), world)).ap,
                place: presence[item.agent]?.place ?? map.start,
                openedAt: new Date().toISOString(),
            };
            // 原子写：写到一半被杀，引擎读到的会是半截 JSON（当成「没有回合」），
            // 于是她这一轮白跑。临时文件 + rename 之后这种半截文件不存在。
            writeFileAtomic(file, JSON.stringify(turn, null, 2) + '\n');
            // T27：先把这一拍该响的便条算出来，再拼提示词；**唤醒成功之后**才标记已响。
            const reminders = dueReminders(layoutHomeDir(baseRoot(), world, item.agent), {
                today: day, kind: turn.kind,
            });
            const lines = [turnPrompt(world, agent.id, slot, turn, { reminders })];
            // T29：新会话 / 久别重逢的第一次唤醒，先把「我们之前说过的」贴在最前面。
            // 放在 turnPrompt 之前是有意的：先回忆，再交代当下的处境。
            const memoryBlock = memoryBlockForWake(world, item.agent, session);
            if (over && slot === schedule.times[schedule.times.length - 1])
                lines.push(`今天一共花掉约 ¥${spend.yuan.toFixed(2)}，超过额度，后面省着点。`);
            const text = [memoryBlock, lines.join('\n\n')].filter(Boolean).join('\n\n\n');
            let attempts = 0;
            let closed = false;
            let lastError;
            let opened = false;
            // 失败链（T2.5）：同一拍跳过 → 补跑一次 → 死信。
            //
            // 两条硬约束：
            //   1. **补跑复用同一个回合**：T1.3 规定关掉的 slotKey 不许重开，所以补跑只能发生在
            //      回合还没关的时候；回合一旦关上（超时 / 模型 end），这一拍就结束了。
            //   2. **没开起来的回合不要去等**：wake 就失败了（agent 不可用），那儿根本没有回合在跑，
            //      以前照样调 waitTurnClosed 干等满 180 秒，一拍就这么被一个坏会话拖死。
            for (;;) {
                attempts += 1;
                try {
                    const wake = await wakeAgent(ctx, session.id, text, 0);
                    const woke = Boolean(wake && wake.ok);
                    lastError = woke ? undefined : ((wake && wake.error) ?? 'wake-failed');
                    if (woke) {
                        opened = true;
                        // T4.4b：真的叫醒了才算「当天第一个跑起来的回合」，这时才消费掉那行提示。
                        markDailyHint(world, agent.id, day);
                        // T27 / D-56：便条也是**唤醒成功之后**才消费（和 D-32 同法）。
                        // 在拼提示词时消费，会让控制台预览把提醒吃掉，而她一次都没看见。
                        if (reminders.length)
                            markRemindersFired(layoutHomeDir(baseRoot(), world, item.agent), reminders.map((item) => item.id));
                        closed = await waitTurnClosed(world, agent.id, TURN_TIMEOUT_MS);
                    }
                    else {
                        // 没叫起来就没有回合在跑，等也没用；回合文件还在、没关，
                        // 所以下一次重试仍然复用同一个回合。
                        closed = false;
                    }
                }
                catch (error) {
                    lastError = String(error.message || error);
                    closed = false;
                }
                if (!lastError)
                    break;
                const next = nextAction({ attempts, turnOpen: !closed, maxAttempts: schedule.maxAttempts ?? 2 });
                if (next.action === 'retry') {
                    recordEntry(baseRoot(), world, slotKey, agent.id, {
                        status: STATUS.FAILED, name: item.name, attempts, error: lastError,
                    });
                    continue;
                }
                if (next.action === 'dead-letter') {
                    recordEntry(baseRoot(), world, slotKey, agent.id, {
                        status: STATUS.DEAD_LETTER, name: item.name, attempts, error: lastError,
                    });
                    fileDeadLetter(baseRoot(), world, {
                        day, slot, slotKey, agent: agent.id, name: item.name,
                        attempts, error: lastError, opened,
                    });
                }
                break;
            }
            if (!lastError) {
                const final = readJsonSafe(file) ?? {};
                recordEntry(baseRoot(), world, slotKey, agent.id, markReconnected({
                    status: STATUS.RAN, name: item.name, attempts,
                    ap: final.ap, closeReason: final.closeReason,
                }, reconnected));
                // T3 · Q3：这一刻算「她活着」。雾的计时起点就是它。
                markSeen(world, agent.id, isManual ? 'manual' : 'slot');
                results.push({ world, agent: agent.id, ok: true, closed, ap: final.ap, attempts, reconnected });
            }
            else {
                results.push({ world, agent: agent.id, ok: false, error: lastError, attempts, closed });
            }
            // 失败的回合也要「结束」，否则留一个没有 closedAt 的文件，
            // 引擎的 peekTurn() 会一直把它当成开着的回合。
            closeTurnFile(world, agent.id, lastError ? 'error' : 'done');
            // T4.1：回合关了就写摘要。只写跑成的——唤醒就失败的那一轮什么都没发生，
            // 写一份「你没做什么」只会给后面几轮添噪声。
            if (!lastError)
                writeTurnSummary(world, agent.id);
            markSlot(day, slot, agent.id);
        }
        closeBeat(baseRoot(), world, slotKey, { closeReason: 'done' });
    }
    return { ok: true, day, slot, results };
}

/**
 * 主人说话：一个**只读的额外回合**，不计入世界轮次、不占定时名额（doc 29 §2）。
 *
 * 和 slot 回合的区别只有三处：`kind`、`ap = 0`、提示词。位置/资源/留言照常给，
 * 因为「她知道自己现在什么样」是对话质量的一部分，而那几乎不花钱。
 *
 * **不写 `turns/<id>.json`**（这是关键）：写回合文件就等于「占了一轮」，
 * 也就等于白送一份行动力。引擎那边会因为没有开着的 slot 回合，按 `kind='user'`、
 * `ap=0` 现开——于是 `go/buy/talk/letter` 全被 `USER_TURN` 挡住。
 *
 * 不加 `withTurnLock`：对话不写回合文件，不需要和调度器互斥；真加了反而会让
 * 主人一句话排在一个三分钟的回合后面。
 */
async function runUserTurn(ctx, world, agent, text, options = {}) {
    if (!baseRoot())
        return { ok: false, error: 'CONFIG_REQUIRED' };
    // 城外通道只开给主 agent（见 lib/primary.mjs 的说明）：一条通道就是一份持续花费，
    // 而用户的情感带宽也不是平均分的。判定放在这里=唯一的出口，路由层绕不过去。
    const channel = externalChannel({ primaryAgent: primaryAgentOfWorld(world), agent });
    if (!channel.allowed)
        return { ok: false, error: 'NO_EXTERNAL_CHANNEL', primary: channel.primary, world, agent };
    const home = agentDir(world, agent);
    const meta = readJsonSafe(join(home, 'agent.json')) ?? {};
    let session;
    try {
        session = await sessionStatus(ctx, home, meta);
    }
    catch (error) {
        return { ok: false, error: String(error && error.message || error) };
    }
    if (!session.valid)
        return { ok: false, error: session.reason || 'no-session' };

    const map = readJsonSafe(worldPath(world, 'map.json')) ?? { start: 'home' };
    const presence = readJsonSafe(worldPath(world, 'presence.json')) ?? {};
    // 只用来拼提示词，不落盘：对话回合不开回合、不改世界。
    const turn = {
        id: agent,
        day: localDay(),
        kind: 'user',
        ap: 0,
        place: presence[agent]?.place ?? map.start,
    };
    const prompt = userTurnPrompt(world, agent, text, turn);
    // T29：跨会话失忆最明显的地方就是「主人第一句问昨天」。记忆块贴在对话回合前面，
    // 和行动钟同一条路（拼唤醒消息），但**只在不重复时才贴**。
    const memoryBlock = memoryBlockForWake(world, agent, session);
    const wake = await wakeAgent(ctx, session.id, [memoryBlock, prompt].filter(Boolean).join('\n\n\n'), options.waitMs ?? 0);
    // 主人说话也算「她活着」——不然聊到半夜，第二天早上会被判成雾。
    if (wake && wake.ok) {
        markSeen(world, agent, 'user');
        // T3.4：记下「城主来找过她」。日结那一轮会把它连同她的自主行动一起交给日记。
        // 只在真叫醒时记：没醒就没听见，写进日记等于让她编造。
        appendSay(worldDir(world), agent, text, { day: localDay() });
    }
    return {
        ok: Boolean(wake && wake.ok),
        world,
        agent,
        turnKind: 'user',
        wake: wake && wake.error,
    };
}
/** 到点跑一轮；时间或开关改了，下一轮循环自动生效。 */
function armSchedule(ctx) {
    try {
        ctx.effect(() => {
            let timer = null;
            let stopped = false;
            /**
             * 今天已经跑过的钟点（`<day>@<time>`）。
             *
             * 为什么需要：改成每分钟重算之后，同一个钟点会被「看见」两三次
             * （容错窗口是 120 秒），不记的话会把刚关掉的拍重新开一遍，
             * 名册上就会出现一拍「重开又全跳过」的垃圾记录。
             */
            const firedSlots = new Set();
            const schedule = () => {
                if (stopped)
                    return;
                let delay = 30000;
                try {
                    const config = loadSchedule();
                    if (baseRoot() && config.enabled) {
                        const now = new Date();
                        const next = config.times
                            .map((time) => Date.parse(nextClockAt(time, now)))
                            .sort((a, b) => a - b)[0];
                        // **最多等一分钟就重算一次**：以前这里直接等到下一个钟点，
                        // 于是「在控制台改了节奏表」要等下一次触发（可能几小时后）才生效——
                        // 2026-12-06 真机测试时踩到了：加了 14:20 的拍，等到 19:00 才会有反应。
                        // 重算便宜（读一个 JSON），代价是每分钟醒一次。
                        if (next)
                            delay = Math.max(5000, Math.min(next - now.getTime(), 60_000));
                    }
                }
                catch { /* 配置没写好就稍后再看 */ }
                timer = setTimeout(async () => {
                    try {
                        const config = loadSchedule();
                        if (!baseRoot() || !config.enabled)
                            return;
                        const now = new Date();
                        // 触发前后两分钟内的都算「到点了」，避免 setTimeout 抖动错过整分钟
                        const due = config.times.filter((time) => {
                            const [h, m] = time.split(':').map(Number);
                            const at = new Date(now);
                            at.setHours(h, m, 0, 0);
                            const delta = now.getTime() - at.getTime();
                            return delta >= 0 && delta < 120000;
                        });
                        // 因为现在每分钟都会醒一次，同一个钟点会被「看见」两三次
                        // （120 秒窗口）。必须记住已经跑过的，否则会把刚关的拍重新开一遍。
                        const day = localDay();
                        for (const key of [...firedSlots]) {
                            if (!key.startsWith(`${day}@`))
                                firedSlots.delete(key);
                        }
                        for (const time of due) {
                            const slotKey = `${day}@${time}`;
                            if (firedSlots.has(slotKey))
                                continue;
                            firedSlots.add(slotKey);
                            await runSlot(ctx, time);
                        }
                    }
                    catch (error) {
                        try { ctx.logger?.warn?.(`dsh-zawaluduo: 节奏没跑成：${String(error.message || error)}`); } catch { }
                    }
                    finally {
                        schedule();
                    }
                }, delay);
            };
            schedule();
            return () => { stopped = true; if (timer) clearTimeout(timer); };
        });
    }
    catch { /* 没有 effect 就不定时 */ }
}

/**
 * 故障注入（只认环境变量，**默认关**）。
 *
 * 为什么要它：T2.5 的死信链（补跑用尽 → 记死信 → 名册标 dead-letter）在真机上
 * 一直没法触发——它要求「`sessionStatus` 说这个会话好，而 `wakeAgent` 到真去叫的时候失败了」，
 * 这是个只有生产里才会出现的竞态。想在 VM 上验它，要么等它自然发生，要么花钱制造一个假失败。
 *
 * 所以留一个缝：`DSH_ZAWALUDUO_FAULT=wake-fail` 让 `wakeAgent` 直接返回失败。
 * 几条边界，写清楚免得以后有人拿它当开关用：
 *   1. **只认环境变量**，没有 HTTP 入口、没有 body 参数——不能从外面打开；
 *   2. 打开时每次唤醒都会打 warn，日志里一眼能看见；
 *   3. 生产环境不该出现这个变量（[30 §2](../docs/30-VM测试操作手册.md) 只写进测试步骤）。
 *
 * 好处是整条链**不花一分钱**：唤醒在第一行就返回了，模型根本没被调用。
 */
function faultEnabled(kind) {
    const raw = String(process.env.DSH_ZAWALUDUO_FAULT ?? '').trim();
    if (!raw)
        return false;
    return raw.split(',').map((item) => item.trim()).includes(kind);
}

/** 网关地址：和 agent 包用同一个环境变量，别在两处各写一份。 */
const GATEWAY_BASE = process.env.ZAWALUDUO_GATEWAY?.trim() || 'http://127.0.0.1:8787';

/** 每个居民最近一步的输入 token 数（T09b 判阈值用）；进程内，重启清零。 */
const lastInputByAgent = new Map();

/**
 * 探一次网关（T13）。用 `/v1/me` 而不是健康检查：网关没有 `/health`，
 * 而 `/v1/me` 同时证明两件事——网关在，且这个 token 被认。
 *
 * 返回 `GATEWAY_DOWN` / `TOKEN_REJECTED` / `TOKEN_MISSING` / `HTTP_xxx`；
 * 只有前三种算「确定不能开工」，其余交给调用方决定要不要继续。
 */
async function probeGateway(token, { timeoutMs = 1000, attempts = 2 } = {}) {
    if (!token)
        return { ok: false, error: 'TOKEN_MISSING' };
    for (let attempt = 0; attempt < attempts; attempt += 1) {
        try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), timeoutMs);
            let response;
            try {
                response = await fetch(`${GATEWAY_BASE}/v1/me`, {
                    headers: { authorization: `Bearer ${token}` },
                    signal: controller.signal,
                });
            }
            finally {
                clearTimeout(timer);
            }
            if (response.status === 401)
                return { ok: false, error: 'TOKEN_REJECTED' };
            if (!response.ok)
                return { ok: false, error: `HTTP_${response.status}` };
            const body = await response.json().catch(() => ({}));
            return { ok: true, agent: body.agent };
        }
        catch {
            if (attempt + 1 < attempts)
                await new Promise((resolve) => setTimeout(resolve, 300));
        }
    }
    return { ok: false, error: 'GATEWAY_DOWN' };
}
/** 唤醒一次：发消息并观察这个会话接下来 8 秒内的事件，把真相记下来 */
async function wakeAgent(ctx, sessionId, text, waitMs = 8000, kind) {
    if (!sessionId)
        return { ok: false, error: 'no-session' };
    // 故障注入：测试死信链用（见 faultEnabled 的说明），默认永远不生效
    if (faultEnabled('wake-fail')) {
        ctx.logger?.warn?.('dsh-zawaluduo: 故障注入生效（DSH_ZAWALUDUO_FAULT=wake-fail）——这次唤醒是假的失败');
        return { ok: false, error: 'fault-injected' };
    }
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
        // T06：把这一回合的类型交给 agent 包（同进程、只读）。`when` 读不到就退回全量工具。
        if (kind) {
            try {
                const map = globalThis.__dshZawaluduoTurnKind ?? new Map();
                globalThis.__dshZawaluduoTurnKind = map;
                map.set(sessionId, kind);
                if (agent && agent.id)
                    map.set(agent.id, kind);
            }
            catch { /* 交不出去就按全量工具跑 */ }
        }
        if (!agent || typeof agent.followup !== 'function') {
            error = 'agent-unavailable';
        }
        else {
            // T13：唤醒前先探一次网关。网关没起时她会真的醒来、花一轮钱，
            // 然后 13 个工具全部 fetch failed——宁可不叫醒。
            let blocked;
            let cwd;
            try {
                cwd = await ctx.get('workingDirectory')?.ensure(agent, undefined);
                if (cwd)
                    installIdentitySection(agent, dirname(cwd));
            }
            catch { /* 注入失败不挡唤醒 */ }
            try {
                const home = cwd ? parseHomePath(baseRoot(), cwd) : undefined;
                if (home) {
                    const token = readTextSafe(join(agentDir(home.world, home.agent), '.gateway-token')).trim();
                    const probe = await probeGateway(token);
                    // 只有「网关没起」和「token 被拒」才挡：其它异常（超时抖动）不该让世界停摆
                    if (probe.error === 'GATEWAY_DOWN' || probe.error === 'TOKEN_REJECTED' || probe.error === 'TOKEN_MISSING')
                        blocked = probe.error;
                }
            }
            catch { /* 探活本身出错就按老行为继续 */ }

            if (blocked) {
                error = blocked;
            }
            else {
                agent.followup(makeUserMessage(text));
                via = 'followup';
                if (watch) {
                    const timer = setTimeout(() => finish(), Math.max(1000, waitMs));
                    await done;
                    clearTimeout(timer);
                }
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
        ...(error === 'GATEWAY_DOWN' || error === 'TOKEN_REJECTED' || error === 'TOKEN_MISSING'
            ? { hint: '先点「开始世界」把网关拉起来；token 不对就看角色的 .gateway-token' }
            : {}),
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
    const jsonFile = layoutHomeFile(baseRoot(), world, agent, 'persona.json');
    if (existsSync(jsonFile)) {
        try {
            const parsed = JSON.parse(stripBom(readFileSync(jsonFile, 'utf8')));
            const fields = {};
            for (const layer of PERSONA_LAYERS)
                fields[layer.key] = String(parsed[layer.key] ?? '');
            return fields;
        }
        catch { /* 落到迁移 */ }
    }
    // 迁移：从 who.md / persona.md 猜
    const who = stripTitle(readText(layoutHomeFile(baseRoot(), world, agent, 'who.md')));
    const persona = stripTitle(readText(layoutHomeFile(baseRoot(), world, agent, 'persona.md')));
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
    writeFileSync(layoutHomeFile(baseRoot(), world, agent, 'persona.json'), JSON.stringify(clean, null, 2) + '\n', 'utf8');
    const text = renderPersonaFields(clean);
    writeFileSync(layoutHomeFile(baseRoot(), world, agent, 'persona.md'), text, 'utf8');
    return { fields: clean, text };
}

const WAKE_TEXT = '你醒了。看看你自己的家：人设、房间、日记都在。先写一句今天想做的事，然后去做。';
/** 世界「开始」时用的唤醒词：睡醒那种，不是任务 */
const WAKE_START_TEXT = '你睡醒了。慢慢睁眼，屋里还是你睡着前的样子；今天想做什么，就去做点什么。';

/** sessionId → 'running' | 'idle'，用于控制台的启停按钮 */
const sessionStates = new Map();
/** 这两个 Map 跟着插件活，但会话和 agent 会不断换；超过上限就丢最久没动的 */
const MAX_TRACKED = 500;

function trackState(id, state) {
    sessionStates.delete(id);
    sessionStates.set(id, state);
    while (sessionStates.size > MAX_TRACKED) {
        const oldest = sessionStates.keys().next().value;
        if (oldest === undefined)
            break;
        sessionStates.delete(oldest);
    }
}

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
    // 世界目录是 `<root>/worlds/<w>`：退两层拿根，再走 layout 取共享区
    const layoutRoot = dirname(worldRoot);
    const layoutWorld = basename(worldRoot);
    const world = readTextSafe(layoutSharedFile(baseRoot() ?? layoutRoot, layoutWorld, 'world.md')).trim();
    if (world)
        parts.push(`# 世界\n\n${world}`);
    const loreDir = layoutSharedFile(baseRoot() ?? layoutRoot, layoutWorld, 'lore');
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

/**
 * 身份变量名，必须与 agent/cordis.patch.yml 里 persona 段的
 * `{{zawaluduo_identity}}` 一致。
 *
 * 为什么是变量不是 section：预设的 persona 段设了 `complete: true`，
 * DSH 的 SystemPrompt.assemble() 会把这一段的文本恢复成**唯一的** section，
 * 其它所有 section（包括这里挂的 dsh-zawaluduo:identity）都被丢掉。
 * 变量插值发生在 section 内部，complete 压不掉它，所以身份走变量。
 */
const IDENTITY_VARIABLE = 'zawaluduo_identity';
/** 挂在 agent 上的变量 dispose；按 agent.id 记，agent 销毁时记得摘 */
const injectedSections = new Map();
/** 注入失败的原因，按 agent.id 记；控制台 /prompt 会把它显示出来 */
const identityErrors = new Map();

/** 给这个 agent 挂一次身份变量；每次请求都从文件重读 */
function installIdentitySection(agent, home) {
    if (!agent || !agent.id || !agent.ctx || !agent.ctx.systemPrompt || !home)
        return false;
    if (injectedSections.has(agent.id))
        return true;
    try {
        const dispose = agent.ctx.systemPrompt.variable(IDENTITY_VARIABLE, () => renderIdentity(home));
        injectedSections.set(agent.id, dispose);
        identityErrors.delete(agent.id);
        return true;
    }
    catch (error) {
        // 以前这里是静默 catch，导致「身份没注入」在界面上完全看不出来。
        // 现在记下来，控制台能查，日志也有。
        const reason = String(error && error.message || error);
        identityErrors.set(agent.id, reason);
        try {
            ctxRefForLog?.logger?.warn?.(`dsh-zawaluduo: 身份注入失败（${agent.id}）：${reason}`);
        }
        catch { /* 日志都没有就算了 */ }
        return false;
    }
}
/** installIdentitySection 需要一个 logger；apply() 里赋值 */
let ctxRefForLog;

/** agent 一建好（新建或恢复）就补挂身份段：这样从 DSH 界面直接说话也有身份 */
async function attachIdentity(ctx, agent) {
    if (!agent || !agent.id || injectedSections.has(agent.id))
        return;
    try {
        const cwd = await ctx.get('workingDirectory')?.ensure(agent, undefined);
        if (!cwd || agent.status === 'disposed')
            return;
        const home = dirname(cwd);
        // 只认 THE WORLD 的家（有 agent.json 才算），别人的会话不插手
        if (!existsSync(join(home, 'agent.json')))
            return;
        installIdentitySection(agent, home);
    }
    catch { /* 工作区还没准备好，等下一次机会 */ }
}

/** agent 销毁：忘掉它的身份变量；否则同 id 重建时会被误判成“已经挂过” */
function forgetIdentity(agent) {
    if (!agent || !agent.id)
        return;
    const dispose = injectedSections.get(agent.id);
    injectedSections.delete(agent.id);
    identityErrors.delete(agent.id);
    try {
        dispose?.();
    }
    catch { /* 已经随 agent.ctx 一起销毁了 */ }
}

/**
 * 本地版 renderPrompt：插件是 link 安装、不在 profile 的依赖里，
 * `import '@deepseek-ai/dsh-system-prompt'` 解析不到，所以这里照官方语义实现一份
 * （packages/core/system-prompt/src/index.ts 的 renderPrompt）：
 *   - interpolate === false 的段保留字面量；
 *   - 其它段把 {{name}} 换成 assembly.variables[name]；
 *   - 空文本段丢弃，其余用空行连接。
 * 只用于诊断接口，不参与真正的模型请求。
 */
function renderPromptText(assembly) {
    if (!assembly || !Array.isArray(assembly.sections))
        return '';
    const variables = assembly.variables ?? {};
    const rendered = [];
    for (const section of assembly.sections) {
        let text = typeof section.text === 'string' ? section.text : '';
        if (section.interpolate !== false) {
            text = text.replace(/\{\{([^{}]*)\}\}/g, (whole, name) => {
                if (!/^[a-z][a-z0-9_]*$/.test(name))
                    return whole;
                return Object.hasOwn(variables, name) ? String(variables[name] ?? '') : whole;
            });
        }
        if (text.length)
            rendered.push(text);
    }
    return rendered.join('\n\n');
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
        // 状态查询顺手保证身份段在（幂等）；从 DSH 界面直接说话也不会丢人设
        if (cwd)
            installIdentitySection(agent, home);
        const valid = Boolean(cwd) && resolve(cwd) === expected;
        let attached = undefined;
        try {
            const registry = ctx.get('workspaceRegistry');
            // 只读：按目录找已有记录，查询状态不创建、不挂载
            const record = typeof registry?.list === 'function'
                ? registry.list().find((item) => {
                    try {
                        return resolve(item.path) === expected;
                    }
                    catch {
                        return false;
                    }
                })
                : undefined;
            if (record && Array.isArray(record.sessionIds))
                attached = record.sessionIds.includes(meta.sessionId);
        }
        catch { /* 读不到就报原状 */ }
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
    ctxRefForLog = ctx;
    // 跟踪会话运行状态，给控制台的启停按钮用
    try {
        ctx.on?.('session/event', (session, event) => {
            const id = session && session.id;
            if (!id || !event)
                return;
            if (event.type === 'turn/start' || event.type === 'step/start')
                trackState(id, 'running');
            else if (event.type === 'turn/end' || event.type === 'error')
                trackState(id, 'idle');
        });
    }
    catch { /* 事件不可用就不显示运行中 */ }
    // agent 一建好就补挂身份段；销毁时忘掉，避免同 id 重建时拿不到人设
    try {
        ctx.on?.('agent/created', (payload) => { void attachIdentity(ctx, payload && payload.agent); });
        ctx.on?.('agent/disposed', (payload) => { forgetIdentity(payload && payload.agent); });
    }
    catch { /* 没有 agent 服务就只靠唤醒时挂 */ }
    // 花费：只记这个世界里会话的模型步（assistant/message 上带 usage）
    try {
        ctx.on?.('session/event', (session, event) => {
            if (!event || event.type !== 'assistant/message' || !event.data || !event.data.usage)
                return;
            if (!isWorldSession(session))
                return;
            try {
                const source = event.data.message && event.data.message.source;
                addSpend(event.data.usage, source && source.model);
                // T2.7：同时记 token 账。谁是这次用量的人——从会话 cwd 反推 homes/<id>
                const home = worldHomeOfSession(session);
                // T06：这一次用量属于哪种回合（slot / summary / user / manual），
                // 从当前回合文件读——那里已经记着 kind，不用另造协议。
                let kind;
                if (home) {
                    try {
                        kind = readJsonSafe(layoutTurnFile(baseRoot(), home.world, home.agent))?.kind;
                    }
                    catch { /* 没有回合文件就按未分类记 */ }
                }
                addUsageUsage(event.data.usage, home ? home.agent : undefined, kind);
                if (home)
                    lastInputByAgent.set(home.agent, Number(event.data.usage.input ?? 0));
            }
            catch { /* 记不下就算了，别影响会话 */ }
            // T2.3 触发③：上下文超阈值时就地写一份检查点。
            // 放在这里是因为 `assistant/message` 之后压力值才是这段对话的真实值。
            checkpointOnPressure(ctx, session);
        });
    }
    catch { /* 没有事件服务就只靠面板看 */ }
    // T28：抄本。和花费分开一个监听器——抄本写失败绝不该影响记账，反之亦然。
    try {
        ctx.on?.('session/event', (session, event) => {
            try {
                collectTranscript(session, event);
            }
            catch (error) {
                const root = baseRoot();
                if (root)
                    recordFault(root, { key: 'transcript:write', text: String(error?.message ?? error) });
            }
        });
    }
    catch { /* 没有事件服务就没有抄本 */ }
    // 节奏：每天按设定的时间点，按 id 顺序给每个角色一个回合
    armSchedule(ctx);
    // 钟：每天到点让每个角色记一笔日记（和上面的回合节奏是两件事，别混）
    armClock(ctx);
    // T08：会话卫生——每日 00:20 归档 30 天前的居民会话（可恢复、不删）
    armSessionHygiene(ctx);
    // T16：每日 00:05 补货。**错开 00:20 的会话卫生**，免得两个维护任务同时扫盘。
    armDailyTask(ctx, { hour: 0, minute: 5, label: 'restock', task: () => restockAllWorlds() });
    // T33：每日 00:10 编年史（读昨天增量，无新增不写）。三件事各占一个整点，不挤在一起。
    armDailyTask(ctx, { hour: 0, minute: 10, label: 'chronicle', task: () => runChronicleAllWorlds(ctx) });
    // T31：每日 00:30 抄本清理（180 天）。错开 00:20 的会话卫生，别两个维护任务同时扫盘。
    armDailyTask(ctx, { hour: 0, minute: 30, label: 'transcript-cleanup', task: () => cleanupTranscripts() });
    // T17：启动时先对一次城主钱包的账（只报不修），之后每次日结后再对。
    try {
        ctx.effect(() => {
            const timer = setTimeout(() => {
                try {
                    reconcileAllCities();
                }
                catch { /* 对账失败不该挡住启动 */ }
            }, 30_000);
            return () => clearTimeout(timer);
        }, 'zawaluduo.reconcile.boot');
    }
    catch { /* 没有 effect 就只靠手动 */ }
    // T2.3 触发②：重启补写。开机时把「有活动但没写检查点」的日子补上。
    // 不阻塞启动：它只读盘、写盘，最多几百毫秒，出错也只记日志。
    try {
        ctx.effect(() => {
            try {
                const done = backfillCheckpoints();
                if (done.length)
                    ctx.logger?.info?.(`dsh-zawaluduo: 补写了 ${done.length} 天的检查点（${done.join(', ')}）`);
            }
            catch (error) {
                try {
                    ctx.logger?.warn?.(`dsh-zawaluduo: 补写检查点失败：${String(error && error.message || error)}`);
                }
                catch { /* 没日志就算了 */ }
            }
        });
    }
    catch { /* 没有 effect 就不补写，手动接口仍可用 */ }
    // T3.4：老世界也要有城主设定。认标记，写过就不再动，用户改过的措辞不会被覆盖。
    try {
        ctx.effect(() => {
            try {
                const patched = listWorlds()
                    .map((world) => [world, ensureCityLord(world)])
                    .filter(([, result]) => result);
                if (patched.length)
                    ctx.logger?.info?.(`dsh-zawaluduo: 城主设定已更新 —— ${patched.map(([world, version]) => `${world}（${version}）`).join('、')}`);
            }
            catch (error) {
                try {
                    ctx.logger?.warn?.(`dsh-zawaluduo: 城主设定没写成：${String(error && error.message || error)}`);
                }
                catch { /* 没日志就算了 */ }
            }
        });
    }
    catch { /* 没有 effect 就算了 */ }
    // T44：老世界也要有规则文件。与城主设定同一套块管理：块内带版本可升级，块外用户文本不动。
    try {
        ctx.effect(() => {
            try {
                const patched = listWorlds()
                    .map((world) => [world, ensureWorldRules(world)])
                    .filter(([, result]) => result);
                if (patched.length)
                    ctx.logger?.info?.(`dsh-zawaluduo: 世界规则已更新 —— ${patched.map(([world, version]) => `${world}（${version}）`).join('、')}`);
            }
            catch (error) {
                try {
                    ctx.logger?.warn?.(`dsh-zawaluduo: 世界规则没写成：${String(error && error.message || error)}`);
                }
                catch { /* 没日志就算了 */ }
            }
        });
    }
    catch { /* 没有 effect 就算了 */ }
    // T4.1：重启补写今天的回合摘要。回合文件每天被下一拍覆盖，所以只有启动这一下能补——
    // 中途重启（改代码、机器重启）之后，上一拍的摘要不该凭空消失。
    try {
        ctx.effect(() => {
            try {
                const done = backfillTurnSummaries();
                if (done.length)
                    ctx.logger?.info?.(`dsh-zawaluduo: 补写了 ${done.length} 份回合摘要（${done.join('、')}）`);
            }
            catch (error) {
                try {
                    ctx.logger?.warn?.(`dsh-zawaluduo: 补写回合摘要失败：${String(error && error.message || error)}`);
                }
                catch { /* 没日志就算了 */ }
            }
        });
    }
    catch { /* 没有 effect 就等下一拍自然写 */ }
    // T2.2 的「归档」：超过 30 天的名册挪到 data/roster-archive/<world>/<YYYY-MM>/。
    // 放在启动时做：它是纯文件搬运，不影响任何一拍；放进 runSlot 会让每一拍都多扫一遍目录。
    try {
        ctx.effect(() => {
            try {
                const archived = archiveOldRosters({ root: baseRoot() });
                if (archived.moved.length)
                    ctx.logger?.info?.(`dsh-zawaluduo: 归档了 ${archived.moved.length} 天的旧名册`);
                if (archived.errors.length)
                    ctx.logger?.warn?.(`dsh-zawaluduo: 名册归档有 ${archived.errors.length} 处失败：${archived.errors[0]}`);
            }
            catch (error) {
                try {
                    ctx.logger?.warn?.(`dsh-zawaluduo: 名册归档失败：${String(error && error.message || error)}`);
                }
                catch { /* 没日志就算了 */ }
            }
        });
    }
    catch { /* 没有 effect 就等下次启动 */ }
    // 插件卸载时清掉两本账；agent 自己那份 section 会随 agent.ctx 一起销毁
    ctx.effect(() => () => {
        for (const dispose of injectedSections.values()) {
            try {
                dispose();
            }
            catch { /* 已经随 agent 销毁 */ }
        }
        injectedSections.clear();
        sessionStates.clear();
    });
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
                    // 只报活：不带根目录、不带世界列表，也不需要登录。
                    // T03：多报一项「工具隔离模式」——它不含路径也不含身份，
                    // 但没有它就没法在外部发现「居民其实看得见 shell」这种降级。
                    // T31 / D-19：再加 `faults`。`ok` 现在等于「没有任何故障」，
                    // 旧字段（toolIsolation）原样保留，老调用方不会断。
                    let toolIsolation = 'unknown';
                    let faults = [];
                    let checkedAt = new Date().toISOString();
                    try {
                        const root = baseRoot();
                        if (root) {
                            const status = readJson(join(layoutDataDir(root), 'tool-isolation.json'));
                            if (status && typeof status.mode === 'string')
                                toolIsolation = status.mode;
                            const report = healthFaults(root);
                            faults = report.faults;
                            checkedAt = report.checkedAt;
                            /**
                             * T17 / T31：如果故障里挂着 `city:reconcile`，**就地复核一次**。
                             *
                             * `/health` 不该报一个它自己能证伪的故障。以前这条只能等启动后 30 秒
                             * 的那次对账去清，于是「已经修好了」和「还坏着」在头半分钟里长得一模一样
                             * （VM 上就是这么假红了一次）。
                             * 只在有这条故障时才复核：正常情况下这里零成本。
                             */
                            if (faults.some((item) => item.key === 'city:reconcile')) {
                                reconcileAllCities();
                                faults = healthFaults(root).faults;
                            }
                        }
                    }
                    catch { /* 没有根目录就是 unknown */ }
                    sendJson(res, 200, { ok: faults.length === 0, checkedAt, toolIsolation, faults });
                    return;
                }
                // 除 /health 外一律要 DSH 会话（浏览器 cookie 或 API cookie）
                if (!authorizeRequest(ctx, req, res))
                    return;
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
                    // T01（D-39）：allowedRoots 已不是安全面，但用户手写过的值不主动清掉——
                    // 换根只改 root/model，其余原样保留。
                    saveRootConfig({ root, allowedRoots: previous?.allowedRoots ?? [], model });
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
                if (path === '/clock' && method === 'GET') {
                    const settings = loadSettings();
                    const day = localDay();
                    const spend = readSpend();
                    const usage = readUsage();
                    sendJson(res, 200, {
                        enabled: settings.clock.enabled,
                        time: settings.clock.time,
                        prompt: settings.clock.prompt,
                        dailyBudget: settings.dailyBudget ?? null,
                        today: day,
                        spend: Math.round((spend.day === day ? spend.yuan : 0) * 1e6) / 1e6,
                        lastClockDay: settings.lastClockDay ?? null,
                        budgetRemindedDay: settings.budgetRemindedDay ?? null,
                        nextRunAt: nextClockAt(settings.clock.time),
                        // 价目表里没有的模型：记账仍按 flash，但要让界面能看见，别静默算错账
                        unpricedModels: [...unknownPricedModels],
                        // T2.7：今天的 token 用量与上限。超了行动钟会停，只剩日结钟。
                        tokens: {
                            used: usage.world?.total ?? 0,
                            worldLimit: settings.tokenWorldLimit ?? null,
                            agentLimit: settings.tokenAgentLimit ?? null,
                            over: !tokenGate({ worldTotal: usage.world?.total, worldLimit: settings.tokenWorldLimit }).run,
                            residents: Object.fromEntries(
                                Object.entries(usage.residents ?? {}).map(([id, stat]) => [id, stat.total ?? 0]),
                            ),
                        },
                        // T06：新会话会用的模型与它的来源（agent / settings / root-config / host-default），
                        // 以及按回合类型分的 token 账——没有这两项，界面说的和跑的可能不是一回事。
                        models: (() => {
                            const resolved = resolveModelSelection(undefined);
                            return { effective: resolved.selection ?? null, source: resolved.source };
                        })(),
                        kinds: usage.kinds ?? {},
                    });
                    return;
                }
                if (path === '/clock' && method === 'POST') {
                    let body;
                    try {
                        body = await readBody(req);
                    }
                    catch {
                        sendJson(res, 400, { error: 'BAD_JSON' });
                        return;
                    }
                    const patch = {};
                    if (body.enabled !== undefined) {
                        if (typeof body.enabled !== 'boolean') {
                            sendJson(res, 400, { error: 'BAD_CLOCK', message: 'enabled 必须是布尔值' });
                            return;
                        }
                        patch.clock = { ...loadSettings().clock, enabled: body.enabled };
                    }
                    if (body.time !== undefined) {
                        const time = String(body.time ?? '').trim();
                        if (!CLOCK_TIME.test(time)) {
                            sendJson(res, 400, { error: 'BAD_CLOCK', message: '时间要写成 HH:MM（00:00–23:59）' });
                            return;
                        }
                        patch.clock = { ...(patch.clock || loadSettings().clock), time };
                    }
                    if (body.prompt !== undefined) {
                        const prompt = String(body.prompt ?? '').trim();
                        if (!prompt) {
                            sendJson(res, 400, { error: 'BAD_CLOCK', message: '记什么不能为空' });
                            return;
                        }
                        patch.clock = { ...(patch.clock || loadSettings().clock), prompt };
                    }
                    if (body.dailyBudget !== undefined) {
                        if (body.dailyBudget === null || body.dailyBudget === '') {
                            patch.dailyBudget = undefined;
                        }
                        else {
                            const budget = Number(body.dailyBudget);
                            if (!Number.isFinite(budget) || budget < 0) {
                                sendJson(res, 400, { error: 'BAD_BUDGET', message: '额度要是正数，留空表示不限' });
                                return;
                            }
                            patch.dailyBudget = budget;
                        }
                    }
                    // T2.8：额度是创世级设置，改了必须留痕（尤其是「恢复只能改上限」）
                    const before = loadSettings();
                    saveSettings(patch);
                    if (body.dailyBudget !== undefined)
                        auditGenesis(ctx, budgetAudit({
                            world: url.searchParams.get('world') || null,
                            field: 'dailyBudget',
                            before: before.dailyBudget,
                            after: patch.dailyBudget,
                            reason: typeof body.reason === 'string' ? body.reason : undefined,
                        }));
                    if (body.tokenWorldLimit !== undefined || body.tokenAgentLimit !== undefined) {
                        const tokens = { ...(readJsonSafe(settingsFile())?.tokens ?? {}) };
                        if (body.tokenWorldLimit !== undefined)
                            tokens.worldLimit = Number(body.tokenWorldLimit) || undefined;
                        if (body.tokenAgentLimit !== undefined)
                            tokens.agentLimit = Number(body.tokenAgentLimit) || undefined;
                        const raw = readJsonSafe(settingsFile()) ?? {};
                        writeFileAtomic(settingsFile(), JSON.stringify({ ...raw, tokens }, null, 2) + '\n');
                        auditGenesis(ctx, budgetAudit({
                            world: url.searchParams.get('world') || null,
                            field: body.tokenWorldLimit !== undefined ? 'tokenWorldLimit' : 'tokenAgentLimit',
                            before: before.tokenWorldLimit ?? before.tokenAgentLimit,
                            after: body.tokenWorldLimit ?? body.tokenAgentLimit,
                            reason: typeof body.reason === 'string' ? body.reason : undefined,
                        }));
                    }
                    sendJson(res, 200, { ok: true });
                    return;
                }
                if (path === '/clock/run' && method === 'POST') {
                    // T2.8：手动开钟会真花钱，留痕
                    auditGenesis(ctx, { action: 'clock.run', world: url.searchParams.get('world') || null });
                    const result = await runClock(ctx, { force: true });
                    sendJson(res, result.ok === false ? 409 : 200, result);
                    return;
                }
                // T2.9：会话健康。只报告、不自动修——该人工处理的那几个要看得见。
                if (path === '/session-health' && method === 'GET') {
                    if (!baseRoot()) {
                        sendJson(res, 409, { error: 'CONFIG_REQUIRED' });
                        return;
                    }
                    const target = url.searchParams.get('world') || world || (listWorlds()[0] ?? '');
                    if (!validId(target)) {
                        sendJson(res, 400, { error: 'BAD_WORLD' });
                        return;
                    }
                    const settings = loadSettings();
                    sendJson(res, 200, {
                        world: target,
                        autoReconnect: settings.autoReconnect,
                        reconnectLimit: settings.reconnectLimit,
                        agents: await sessionHealthReport(ctx, target),
                    });
                    return;
                }
                // T2.8：审计。创世动作（建删世界/角色、改额度、手动开钟…）都在这里。
                if (path === '/audit' && method === 'GET') {
                    if (!baseRoot()) {
                        sendJson(res, 409, { error: 'CONFIG_REQUIRED' });
                        return;
                    }
                    const wanted = url.searchParams.get('day');
                    if (wanted && !/^\d{4}-\d{2}-\d{2}$/.test(wanted)) {
                        sendJson(res, 400, { error: 'BAD_DAY', message: 'day 要写成 YYYY-MM-DD' });
                        return;
                    }
                    const days = auditDays(baseRoot());
                    const day = wanted || days[0] || localDay();
                    const rows = readAudit(baseRoot(), day);
                    // 只看创世动作：审计文件里也可能有别的写入者（网关），别混着返回
                    const genesis = rows.filter((row) => row && needsAudit(row.action));
                    sendJson(res, 200, { days, day, total: rows.length, genesis });
                    return;
                }
                // 检查点：一天的事实摘要 + 她当天写的日记（T2.3）
                if (path === '/checkpoint' && method === 'GET') {
                    if (!baseRoot()) {
                        sendJson(res, 409, { error: 'CONFIG_REQUIRED' });
                        return;
                    }
                    const wantWorld = url.searchParams.get('world') || (listWorlds()[0] ?? '');
                    if (!validId(wantWorld)) {
                        sendJson(res, 400, { error: 'BAD_WORLD' });
                        return;
                    }
                    const days = checkpointDays(worldDir(wantWorld));
                    const wanted = url.searchParams.get('day');
                    if (wanted && !CHRONICLE_DAY.test(wanted)) {
                        sendJson(res, 400, { error: 'BAD_DAY', message: 'day 要写成 YYYY-MM-DD' });
                        return;
                    }
                    const day = wanted || days[0] || null;
                    const point = day ? readDayCheckpoint(wantWorld, day) : undefined;
                    sendJson(res, 200, { world: wantWorld, days, day, checkpoint: point ?? null });
                    return;
                }
                // T3：她现在会看到什么「时间」。诊断用——不调模型，不花钱，
                // 所以「雾的措辞对不对」可以在 VM 上直接 curl 出来看，不用真跑一回合。
                if (path === '/time' && method === 'GET') {
                    if (!baseRoot()) {
                        sendJson(res, 409, { error: 'CONFIG_REQUIRED' });
                        return;
                    }
                    const wantWorld = url.searchParams.get('world') || (listWorlds()[0] ?? '');
                    if (!validId(wantWorld)) {
                        sendJson(res, 400, { error: 'BAD_WORLD' });
                        return;
                    }
                    const only = url.searchParams.get('agent');
                    const agents = listAgents(wantWorld)
                        .filter((item) => !only || item.id === only)
                        .map((item) => {
                            const block = timeBlockFor(wantWorld, item.id, new Date(), { dryRun: true });
                            return {
                                agent: item.id,
                                name: item.name,
                                kind: block.kind,
                                gapMs: block.gapMs,
                                lastSeenAt: readSeen(wantWorld, item.id) ?? null,
                                text: block.text,
                            };
                        });
                    sendJson(res, 200, { world: wantWorld, now: new Date().toISOString(), agents });
                    return;
                }
                // 名册：一天里每一拍谁上了、谁没上、为什么。控制台「运行」分区用。
                if (path === '/roster' && method === 'GET') {
                    if (!baseRoot()) {
                        sendJson(res, 409, { error: 'CONFIG_REQUIRED' });
                        return;
                    }
                    const day = url.searchParams.get('day') || localDay();
                    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
                        sendJson(res, 400, { error: 'BAD_DAY', message: 'day 要写成 YYYY-MM-DD' });
                        return;
                    }
                    const wantWorld = url.searchParams.get('world');
                    // 视图组装在 lib/roster.mjs 里（有单测）；这里只取参数、写响应
                    sendJson(res, 200, buildRosterView({
                        root: baseRoot(),
                        day,
                        worlds: wantWorld ? [wantWorld] : listWorlds(),
                        legacy: loadLegacySlots(baseRoot()),
                        plannedBeats: plannedBeats(loadSchedule().times),
                    }));
                    return;
                }
                if (path === '/schedule' && method === 'GET') {
                    const schedule = loadSchedule();
                    const day = localDay();
                    const runs = slotRuns();
                    const spend = readSpend();
                    sendJson(res, 200, {
                        enabled: schedule.enabled,
                        times: schedule.times,
                        dailyBudget: schedule.dailyBudget ?? null,
                        today: day,
                        spend: spend.day === day ? spend.yuan : 0,
                        runs: Object.fromEntries(schedule.times.map((time) => [time, runs[`${day}@${time}`] ?? []])),
                        nextRunAt: schedule.times.map((time) => nextClockAt(time)).sort()[0],
                    });
                    return;
                }
                if (path === '/schedule' && method === 'POST') {
                    let body;
                    try {
                        body = await readBody(req);
                    }
                    catch {
                        sendJson(res, 400, { error: 'BAD_JSON' });
                        return;
                    }
                    const patch = {};
                    if (body.enabled !== undefined) {
                        if (typeof body.enabled !== 'boolean') {
                            sendJson(res, 400, { error: 'BAD_SCHEDULE', message: 'enabled 必须是布尔值' });
                            return;
                        }
                        patch.enabled = body.enabled;
                    }
                    if (body.times !== undefined) {
                        if (!Array.isArray(body.times) || !body.times.length || body.times.length > 6
                            || body.times.some((t) => typeof t !== 'string' || !CLOCK_TIME.test(t))) {
                            sendJson(res, 400, { error: 'BAD_SCHEDULE', message: 'times 是 1–6 个 HH:MM' });
                            return;
                        }
                        patch.times = body.times;
                    }
                    if (body.dailyBudget !== undefined) {
                        const raw = readJsonSafe(settingsFile()) ?? {};
                        if (body.dailyBudget === null || body.dailyBudget === '')
                            delete raw.dailyBudget;
                        else
                            raw.dailyBudget = Number(body.dailyBudget);
                        writeFileSync(settingsFile(), JSON.stringify(raw, null, 2) + '\n', 'utf8');
                    }
                    if (Object.keys(patch).length)
                        saveSchedule(patch);
                    sendJson(res, 200, { ok: true });
                    return;
                }
                /**
                 * 城主小钟（T2.6）：单人、限量、不结算的手动一轮。
                 *
                 * body `{ world?, agent, quota? }`；`agent` 必填——不猜是谁。
                 * 配额默认 3、最多 3，按天从名册数（每次小钟一个独立 slotKey，
                 * 否则 T1.3 的防重开会把第二次点击挡掉）。
                 * 不结算：它不是又过了一天，主人多点几次不该凭空变出米和零花。
                 */
                if (path === '/schedule/run' && method === 'POST') {
                    let body = {};
                    try {
                        body = await readBody(req);
                    }
                    catch { /* 空 body 也算合法，留给下面报缺 agent */ }
                    const target = String(body.agent ?? '').trim();
                    if (!validId(target)) {
                        sendJson(res, 400, {
                            error: 'AGENT_REQUIRED',
                            message: '城主小钟要指定 agent（单人手动一轮）',
                        });
                        return;
                    }
                    const result = await runSlot(ctx, 'manual', {
                        kind: 'manual',
                        agent: target,
                        quota: body.quota,
                    });
                    // 配额用完 / 没有这个人，都不是 500，是「这一轮没跑成」
                    const failed = (result.results ?? []).find((item) => item.error === 'MANUAL_QUOTA' || item.error === 'NO_SUCH_AGENT');
                    sendJson(res, failed ? 409 : 200, result);
                    return;
                }
                /**
                 * 主人跟她说话（doc 29 §2 的用户额外回合）：**不开回合、不给 AP、不结算**。
                 *
                 * body `{ world?, agent, text }`。这是给控制台/脚本用的入口；
                 * DSH 聊天框里直接说话不经过这里，但引擎对两者一视同仁（都按 `kind='user'`）。
                 *
                 * 返回 `200` + `{ ok, world, agent, turnKind: 'user', wake }`：
                 * `wake` 是唤醒失败的原因（会话在、但叫不醒），不要把这种情况变成 500。
                 */
                if (path === '/agent-say' && method === 'POST') {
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
                    const text = typeof body.text === 'string' ? body.text.trim() : '';
                    if (!validId(targetWorld) || !validId(targetAgent) || !text) {
                        sendJson(res, 400, { error: 'BAD_INPUT', message: '要 world、agent 和 text' });
                        return;
                    }
                    const result = await runUserTurn(ctx, targetWorld, targetAgent, text.slice(0, 2000), { waitMs: 0 });
                    sendJson(res, result.ok ? 200 : 409, result);
                    return;
                }
                if (path === '/agent-world' && method === 'GET') {
                    const target = String(url.searchParams.get('agent') ?? '');
                    if (!validId(target)) {
                        sendJson(res, 400, { error: 'agent required' });
                        return;
                    }
                    const world = String(url.searchParams.get('world') ?? 'default');
                    const home = agentDir(world, target);
                    const turn = readJsonSafe(layoutTurnFile(baseRoot(), world, target)) ?? {};
                    const presence = readJsonSafe(worldPath(world, 'presence.json')) ?? {};
                    const map = readJsonSafe(worldPath(world, 'map.json')) ?? { places: [] };
                    const status = readJsonSafe(join(home, 'status.json')) ?? {};
                    const placeId = presence[target]?.place ?? turn.place;
                    const place = (map.places ?? []).find((p) => p.id === placeId);
                    sendJson(res, 200, {
                        agent: target,
                        place: place ? { id: place.id, name: place.name } : null,
                        ap: typeof turn.ap === 'number' ? turn.ap : null,
                        turnOpen: Boolean(turn.openedAt && !turn.closedAt),
                        rice: status.rice ?? null,
                        money: status.money ?? null,
                        stamps: status.stamps ?? null,
                    });
                    return;
                }
                if (path === '/map' && method === 'GET') {
                    // T52 第 1 步：/map 在全局 ?world= 校验之前，必须自己挡一次。
                    // 空 world 会让 layoutWorldDir 抛 BAD_WORLD 变成 500；地图屏实际需要的是 400。
                    if (!validId(world)) {
                        sendJson(res, 400, { error: 'world required' });
                        return;
                    }
                    sendJson(res, 200, { map: readJsonSafe(worldPath(world, 'map.json')) ?? null });
                    return;
                }
                if (path === '/map' && method === 'POST') {
                    if (!validId(world)) {
                        sendJson(res, 400, { error: 'world required' });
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
                    const places = Array.isArray(body.places) ? body.places : null;
                    const roads = Array.isArray(body.roads) ? body.roads : null;
                    if (!places || !roads) {
                        sendJson(res, 400, { error: 'BAD_MAP', message: 'places 和 roads 都必须是数组' });
                        return;
                    }
                    const ids = new Set();
                    for (const place of places) {
                        if (!validId(place?.id) || typeof place?.name !== 'string' || !place.name.trim()) {
                            sendJson(res, 400, { error: 'BAD_PLACE', message: '地点要有 id（小写字母/数字/-/_）和名字' });
                            return;
                        }
                        if (ids.has(place.id)) {
                            sendJson(res, 400, { error: 'DUP_PLACE', message: `地点 id 重复：${place.id}` });
                            return;
                        }
                        ids.add(place.id);
                    }
                    const seen = new Set();
                    for (const road of roads) {
                        const from = String(road?.from ?? '');
                        const to = String(road?.to ?? '');
                        const ap = Number(road?.ap);
                        if (!ids.has(from) || !ids.has(to) || from === to || !Number.isInteger(ap) || ap < 1 || ap > 9) {
                            sendJson(res, 400, { error: 'BAD_ROAD', message: `道路不合法：${from} → ${to}` });
                            return;
                        }
                        const key = [from, to].sort().join('|');
                        if (seen.has(key)) {
                            sendJson(res, 400, { error: 'DUP_ROAD', message: `道路重复：${from} ↔ ${to}` });
                            return;
                        }
                        seen.add(key);
                    }
                    // T52 第 3 步：有 x,y 的相邻地点自动补双向路；已有路（任意方向）绝不覆盖。
                    // 校验只针对调用方提交的路；自动补出来的路由纯函数按合法坐标生成，距离 1–2 必在 1–9 内。
                    const auto = autoRoads(places, roads);
                    writeFileSync(worldPath(world, 'map.json'), JSON.stringify({ start: body.start ?? places[0]?.id, places, roads: auto.roads }, null, 2) + '\n', 'utf8');
                    sendJson(res, 200, { ok: true, places: places.length, roads: auto.roads.length, roadsAdded: auto.added.length });
                    return;
                }
                if (path === '/economy' && method === 'GET') {
                    // T16 / D-50：经济参数的唯一真相是 `<world>/settings.json` 的 `economy` 段，
                    // 货架（`shops.json`）只剩库存与商品目录。这里把生效值、货架、预览、城主钱包
                    // 一起返回，控制台不需要自己算（算错了主人会照着错的数配经济）。
                    const root = baseRoot();
                    if (!root) {
                        sendJson(res, 409, { error: 'CONFIG_REQUIRED' });
                        return;
                    }
                    // 这条路由在 `?world=` 的全局校验之前，所以自己挡一次：
                    // 空 world 会让 `layoutWorldDir` 抛 BAD_WORLD，变成 500——
                    // 而控制台那边只会静默 catch，看起来像「经济卡打不开」。
                    const targetWorld = String(url.searchParams.get('world') ?? '').trim();
                    if (!validId(targetWorld)) {
                        sendJson(res, 400, { error: 'world required' });
                        return;
                    }
                    const dir = layoutWorldDir(root, targetWorld);
                    // T16：老世界的扁平经济键在这里**第一次被摊平**。
                    // 放在读路由里是因为它是控制台的入口：主人一打开「商店与经济」，
                    // 看到的就是新口径，而不是「页面上是 50、文件里还是 10」。
                    try {
                        migrateEconomyShape(dir);
                    }
                    catch { /* 迁移失败不该让页面打不开 */ }
                    const economy = resolveEconomy(dir);
                    const shops = readJsonSafe(layoutWorldFile(root, targetWorld, 'shops.json')) ?? {};
                    const beatTimes = readJsonSafe(layoutWorldFile(root, targetWorld, 'settings.json'))?.beatTimes;
                    const beatsPerDay = Array.isArray(beatTimes) && beatTimes.length ? beatTimes.length : 3;
                    const rice = shops['rice-shop']?.items?.rice ?? null;
                    const stamp = shops['rice-shop']?.items?.stamp ?? null;
                    sendJson(res, 200, {
                        ...economy,
                        shops: { rice, stamp },
                        preview: economyPreview(economy, { beatsPerDay }),
                        beatsPerDay,
                        // 兼容旧控制台的三个字段名（rice / stamp / allowance 仍在上面）
                        rice,
                        stamp,
                        city: ensureCity(dir),
                        reconcile: reconcileCity(dir),
                    });
                    return;
                }
                if (path === '/economy' && method === 'POST') {
                    let body;
                    try {
                        body = await readBody(req);
                    }
                    catch {
                        sendJson(res, 400, { error: 'BAD_JSON' });
                        return;
                    }
                    const root = baseRoot();
                    if (!root) {
                        sendJson(res, 409, { error: 'CONFIG_REQUIRED' });
                        return;
                    }
                    // 控制台的 `post()` 不带查询串，所以 world 从 body 里拿；
                    // 直接 curl 的人用 `?world=` 也照样能用。
                    const targetWorld = String(body.world ?? world ?? '').trim();
                    if (!validId(targetWorld)) {
                        sendJson(res, 400, { error: 'world required' });
                        return;
                    }
                    const dir = layoutWorldDir(root, targetWorld);
                    // 先摊平老口径，再写补丁：否则「只改房租」会把没写进 economy 的
                    // allowance / ricePrice 一起落回默认值（旧键被删、新键又没写）。
                    try {
                        migrateEconomyShape(dir);
                    }
                    catch { /* 迁移失败就在后面按默认值写，至少不会崩 */ }
                    /**
                     * **写入口收口到引擎**（T16 的并发口径）。
                     *
                     * 以前这里直接 `writeFileSync(shops.json)` + `writeFileSync(settings.json)`，
                     * 和回合里的 `buy`（读改写同一份 shops.json）不共锁——加了 5 个字段之后，
                     * 「控制台保存」和「回合买米」会互相盖掉。现在一律走
                     * `updateEconomy` / `updateShops`，由引擎负责合并与夹取。
                     */
                    const ECONOMY_KEYS = ['allowance', 'ricePrice', 'stampPrice', 'rentPerDay', 'mealsPerTurn', 'ap', 'riceStock', 'stampStock'];
                    const patch = {};
                    for (const key of ECONOMY_KEYS) {
                        const value = body[key];
                        if (value === undefined || value === null || value === '')
                            continue;
                        const n = Number(value);
                        if (!Number.isFinite(n)) {
                            sendJson(res, 400, { error: 'BAD_ECONOMY', message: `${key} 必须是数字` });
                            return;
                        }
                        patch[key] = n;
                    }
                    try {
                        updateEconomy(dir, patch);
                        // 直接调库存（0–999），和「补货上限」是两件事：
                        // 上限管明天补到多少，库存管现在货架上还有几袋。
                        const stockPatch = {};
                        if (body.stockRice !== undefined && body.stockRice !== null && body.stockRice !== '')
                            stockPatch.rice = { stock: Number(body.stockRice) };
                        if (body.stockStamp !== undefined && body.stockStamp !== null && body.stockStamp !== '')
                            stockPatch.stamp = { stock: Number(body.stockStamp) };
                        if (Object.keys(stockPatch).length)
                            updateShops(dir, stockPatch);
                    }
                    catch (error) {
                        sendJson(res, 400, { error: 'BAD_ECONOMY', message: String(error?.message ?? error) });
                        return;
                    }
                    const economy = resolveEconomy(dir);
                    const beatTimes = readJsonSafe(layoutWorldFile(root, targetWorld, 'settings.json'))?.beatTimes;
                    const beatsPerDay = Array.isArray(beatTimes) && beatTimes.length ? beatTimes.length : 3;
                    sendJson(res, 200, { ok: true, ...economy, preview: economyPreview(economy, { beatsPerDay }) });
                    return;
                }
                if (path === '/settings/memory' && method === 'GET') {
                    // T31 / D-61：记忆六项设置。返回的是**生效值**（含默认值），
                    // 不是「文件里写了什么」——控制台的输入框该显示她真正在用的那个数。
                    const settings = loadSettings();
                    sendJson(res, 200, {
                        ...memoryConfig(settings),
                        note: '改完下一次注入生效（已经贴过的记忆块不会撤回）。',
                    });
                    return;
                }
                if (path === '/settings/memory' && method === 'POST') {
                    let body;
                    try {
                        body = await readBody(req);
                    }
                    catch {
                        sendJson(res, 400, { error: 'BAD_JSON' });
                        return;
                    }
                    const patch = {};
                    for (const key of ['enabled', 'turns', 'windowHours', 'injectOn', 'keepDays', 'scope', 'coldHours']) {
                        if (body[key] !== undefined)
                            patch[key] = body[key];
                    }
                    try {
                        // 深合并一层：`saveSettings` 是浅合并，直接传 `{memory: patch}` 会把
                        // 没在这次表单里的记忆键（比如 `injectOn`）整个抹掉。
                        const raw = readJson(settingsFile()) ?? {};
                        const currentMemory = raw.memory && typeof raw.memory === 'object' ? raw.memory : {};
                        saveSettings({ memory: { ...currentMemory, ...patch } });
                    }
                    catch (error) {
                        sendJson(res, 400, { error: 'BAD_MEMORY', message: String(error?.message ?? error) });
                        return;
                    }
                    sendJson(res, 200, { ok: true, ...memoryConfig(loadSettings()) });
                    return;
                }
                // ---------- T32：观察者（D-62） ----------
                //
                // 观察者是**另一个会话、另一个预设、另一个钱包**：不挂在 homes/ 下、
                // 不进角色列表、不被钟唤醒、不进抄本、不进网关。它只有一个只读工具集。
                if (path === '/watch' && method === 'GET') {
                    const root = baseRoot();
                    if (!root) {
                        sendJson(res, 409, { error: 'CONFIG_REQUIRED' });
                        return;
                    }
                    const home = layoutWatchDir(root);
                    const meta = readJsonSafe(join(home, 'agent.json')) ?? {};
                    // T32：观察者的花费单独一份账，**不进** `usage.json` / `spend.json`。
                    // 这里用插件自己的 `stepCost` 把 token 折成钱——价目表只有这一处。
                    const watchSpend = readJsonSafe(join(layoutDataDir(root), 'watch-spend.json')) ?? null;
                    const yuan = watchSpend
                        ? stepCost({
                            inputTokens: watchSpend.inputTokens,
                            outputTokens: watchSpend.outputTokens,
                            cacheReadTokens: watchSpend.cacheReadTokens,
                        }, resolveModelSelection(undefined).selection?.model)
                        : 0;
                    sendJson(res, 200, {
                        ok: true,
                        exists: Boolean(meta.sessionId),
                        sessionId: meta.sessionId ?? null,
                        home,
                        spend: watchSpend ? { ...watchSpend, yuan: Math.round(yuan * 1e6) / 1e6 } : null,
                        chronicleDays: chronicleDays(world).length,
                    });
                    return;
                }
                if (path === '/watch' && method === 'POST') {
                    const root = baseRoot();
                    if (!root) {
                        sendJson(res, 409, { error: 'CONFIG_REQUIRED' });
                        return;
                    }
                    const home = layoutWatchDir(root);
                    const metaFile = join(home, 'agent.json');
                    const meta = readJsonSafe(metaFile) ?? {};
                    if (meta.sessionId) {
                        // 已经有就复用：反复点按钮不该在同一个目录上挂第二条工作区记录
                        sendJson(res, 200, { ok: true, created: false, sessionId: meta.sessionId, home });
                        return;
                    }
                    mkdirSync(home, { recursive: true });
                    let created;
                    try {
                        created = await createAgentSession(ctx, home, '观察者', 'watch');
                    }
                    catch (error) {
                        const reason = String(error?.message ?? error);
                        recordFault(root, { key: 'watch:session', text: reason });
                        sendJson(res, 500, { error: 'WATCH_SESSION_FAILED', message: reason });
                        return;
                    }
                    writeFileAtomic(metaFile, JSON.stringify({
                        ...meta,
                        name: '观察者',
                        presetId: 'watch',
                        workspaceId: created.workspaceId,
                        sessionId: created.sessionId,
                        createdAt: new Date().toISOString(),
                    }, null, 2) + '\n');
                    sendJson(res, 201, {
                        ok: true,
                        created: true,
                        sessionId: created.sessionId ?? null,
                        workspaceId: created.workspaceId ?? null,
                        home,
                    });
                    return;
                }
                if (path === '/watch/wake' && method === 'POST') {
                    // 手动叫醒观察者（T33 的编年史也走这条路，只是由定时器触发）。
                    const root = baseRoot();
                    if (!root) {
                        sendJson(res, 409, { error: 'CONFIG_REQUIRED' });
                        return;
                    }
                    const home = layoutWatchDir(root);
                    const meta = readJsonSafe(join(home, 'agent.json')) ?? {};
                    if (!meta.sessionId) {
                        sendJson(res, 409, { error: 'NO_WATCH_SESSION', message: '先 POST /watch 建一个' });
                        return;
                    }
                    let body = {};
                    try {
                        body = await readBody(req);
                    }
                    catch { /* 空 body 用默认提示词 */ }
                    const prompt = String(body.prompt ?? '').trim()
                        || `请用 world_overview 看一眼今天的世界，再用一句话说今天发生了什么。今天是 ${localDay()}。`;
                    const wake = await wakeAgent(ctx, meta.sessionId, prompt, 0);
                    if (!wake?.ok)
                        recordFault(root, { key: 'watch:wake', text: String(wake?.error ?? 'wake-failed') });
                    sendJson(res, wake?.ok ? 200 : 502, {
                        ok: Boolean(wake?.ok),
                        error: wake?.ok ? undefined : (wake?.error ?? 'wake-failed'),
                        sessionId: meta.sessionId,
                    });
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
                    const meta = readJson(layoutHomeFile(baseRoot(), targetWorld, targetAgent, 'agent.json'));
                    const status = await sessionStatus(ctx, home, meta ?? {});
                    if (!status.valid) {
                        sendJson(res, 409, { error: 'NO_SESSION', message: '没有可用的会话：' + (status.reason || 'missing') });
                        return;
                    }
                    const wake = await wakeAgent(ctx, status.id, WAKE_TEXT, 8000, isManual ? 'manual' : 'slot');
                    // 请求本身是成功的：唤醒失败的原因放在 body 里，别让前端只剩 "HTTP 500"
                    sendJson(res, 200, { ok: wake.ok, sessionId: status.id, woke: wake.ok, error: wake.error });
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
                    const meta = readJson(layoutHomeFile(baseRoot(), targetWorld, targetAgent, 'agent.json')) ?? { id: targetAgent, name: targetAgent };
                    if (method === 'GET') {
                        const fields = readPersonaFields(targetWorld, targetAgent, meta);
                        sendJson(res, 200, { fields, layers: PERSONA_LAYERS, text: renderPersonaFields(fields) });
                        return;
                    }
                    const saved = savePersonaFields(targetWorld, targetAgent, meta, body.fields || body);
                    if (body.fields && body.fields.名字)
                        writeFileSync(layoutHomeFile(baseRoot(), targetWorld, targetAgent, 'who.md'), `# ${body.fields.名字}\n\n${body.fields.她是谁 || ''}\n`, 'utf8');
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
                    const metaFile = layoutHomeFile(baseRoot(), targetWorld, targetAgent, 'agent.json');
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
                    // 先把世界自己的服务拉起来（网关/朋友圈等）
                    const started = await startServicesLocked(targetWorld);
                    if (started.busy) {
                        sendJson(res, 409, { error: 'BUSY', message: '这个世界正在启停，稍等一下' });
                        return;
                    }
                    // 唤醒角色会真的产生模型请求（烧 token），所以默认不叫醒：
                    // 只有显式 body.wake === true 才走下面那段。
                    const shouldWake = body.wake === true;
                    const results = [];
                    const registry = ctx.get('workspaceRegistry');
                    for (const item of (shouldWake ? listAgents(targetWorld) : [])) {
                        const home = agentDir(targetWorld, item.id);
                        const meta = readJson(layoutHomeFile(baseRoot(), targetWorld, item.id, 'agent.json')) ?? { id: item.id, name: item.name };
                        // 已关联的会话：优先取工作区记录里的；没有就建一个
                        let ids = [];
                        try {
                            const record = registry && typeof registry.create === 'function'
                                ? await registry.create(layoutWorkspaceDir(baseRoot(), targetWorld, item.id), meta.name || item.id)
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
                                    writeFileSync(layoutHomeFile(baseRoot(), targetWorld, item.id, 'agent.json'), JSON.stringify({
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
                    sendJson(res, 200, { ok: true, state: 'running', services: started.results, wake: shouldWake, results });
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
                    // 先停世界自己的服务，再取消角色回合
                    const stopped = await stopServicesLocked(targetWorld);
                    if (stopped.busy) {
                        sendJson(res, 409, { error: 'BUSY', message: '这个世界正在启停，稍等一下' });
                        return;
                    }
                    const results = [];
                    const sessions = ctx.get('sessionController');
                    for (const item of listAgents(targetWorld)) {
                        const home = agentDir(targetWorld, item.id);
                        const meta = readJson(layoutHomeFile(baseRoot(), targetWorld, item.id, 'agent.json')) ?? { id: item.id };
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
                                trackState(status.id, 'idle');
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
                    sendJson(res, 200, { ok: true, state: 'stopped', services: stopped.results, results });
                    return;
                }
                if ((path === '/service-start' || path === '/service-stop') && method === 'POST') {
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
                    const targetWorld = String(body.world ?? world ?? '').trim();
                    const id = String(body.id ?? '').trim();
                    if (!validId(targetWorld) || !validId(id)) {
                        sendJson(res, 400, { error: 'BAD_ID' });
                        return;
                    }
                    // 只认检测出来的服务 id：不接受请求里自带命令
                    const service = detectServices(targetWorld).find((item) => item.id === id);
                    if (!service) {
                        sendJson(res, 404, { error: 'NO_SERVICE', message: '没有这个服务' });
                        return;
                    }
                    if (worldOps.has(targetWorld)) {
                        sendJson(res, 409, { error: 'BUSY', message: '这个世界正在启停，稍等一下' });
                        return;
                    }
                    worldOps.add(targetWorld);
                    try {
                        const result = path === '/service-start'
                            ? await startService(targetWorld, service)
                            : await stopService(targetWorld, service);
                        sendJson(res, result.ok ? 200 : 500, result);
                    }
                    finally {
                        worldOps.delete(targetWorld);
                    }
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
                    // T2.8：删角色不可逆（家、日记、相册一起走），必须留痕
                    auditGenesis(ctx, { action: 'agent.delete', world, agent });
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
                    const meta = readJson(layoutHomeFile(baseRoot(), targetWorld, targetAgent, 'agent.json')) ?? { id: targetAgent };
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
                        trackState(status.id, 'idle');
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
                    if (!existsSync(layoutHomeFile(baseRoot(), targetWorld, targetAgent, 'agent.json'))) {
                        sendJson(res, 404, { error: 'NOT_FOUND', message: '没有这个角色' });
                        return;
                    }
                    const metaFile = layoutHomeFile(baseRoot(), targetWorld, targetAgent, 'agent.json');
                    const meta = readJson(metaFile) ?? { id: targetAgent, name: targetAgent };
                    // 已经有能用会话：只叫醒她，不再开新会话（否则每点一次「再唤醒」就多一个）
                    const existing = await sessionStatus(ctx, home, meta);
                    if (existing.valid && existing.id) {
                        const wake = await wakeAgent(ctx, existing.id, WAKE_TEXT);
                        sendJson(res, 200, {
                            ok: wake.ok,
                            agent: targetAgent,
                            workspace: layoutWorkspaceDir(baseRoot(), world, agent),
                            workspaceId: meta.workspaceId,
                            sessionId: existing.id,
                            reused: true,
                            woke: wake.ok,
                            wakeEvents: wake.events,
                            error: wake.ok ? undefined : wake.error,
                        });
                        return;
                    }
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
                        workspace: layoutWorkspaceDir(baseRoot(), world, agent),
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
                    let sessionError;
                    try {
                        const agentMeta = readJson(join(created.home, 'agent.json')) ?? {};
                        const createdSession = await createAgentSession(ctx, created.home, created.name, 'zawaluduo', agentMeta.model);
                        workspaceId = createdSession.workspaceId;
                        sessionId = createdSession.sessionId;
                    }
                    catch (error) {
                        // 数据建好了但 DSH 侧没建成：把原因带回去，别静默失败。
                        // 2026-12-13：以前这里只回 `sessionError`，控制台不显示，
                        // 于是「world is not defined」藏了很久。现在同时进 faults。
                        sessionError = String(error && error.message || error);
                        try {
                            recordFault(baseRoot(), { key: 'agent:session', text: `${targetWorld}/${id}: ${sessionError}` });
                        }
                        catch { /* 记不下就算了，别把建角色也拖垮 */ }
                    }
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
                    // T2.8：建角色是创世动作
                    auditGenesis(ctx, { action: 'agent.create', world: targetWorld, agent: created.id, name: created.name });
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
                        sessionError,
                    });                    return;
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
                    if (existsSync(layoutWorldMetaFile(baseRoot(), id))) {
                        sendJson(res, 409, { error: 'ALREADY_EXISTS', message: '这个世界已经存在' });
                        return;
                    }
                    for (const sub of ['shared/lore', 'shared/room', 'shared/album', 'homes'])
                        mkdirSync(join(dir, sub), { recursive: true });
                    writeFileSync(layoutWorldMetaFile(baseRoot(), id), JSON.stringify({ schemaVersion: 2, id, name: name || id, createdAt: new Date().toISOString() }, null, 2) + '\n');
                    // T3.4：建世界就把城主那一段写进 shared/world.md，居民一入住就有世界观。
                    ensureCityLord(id);
                    // T44：建世界同时生成 shared/rules.md；之后升级走块内版本替换。
                    ensureWorldRules(id);
                    let createdAgent;
                    if (agentId) {
                        try {
                            createdAgent = createAgentLayout(id, agentId, agentName || agentId);
                        }
                        catch (error) {
                            sendJson(res, 500, { error: 'AGENT_FAILED', message: String(error.message || error) });
                            return;
                        }
                        // 第一个角色默认就是主 agent：他拿到城外通道（信 / 以后的外部通讯）。
                        // 只在没配过的时候写，避免「建第二个角色把主 agent 抢走」。
                        try {
                            const settingsPath = worldPath(id, 'settings.json');
                            const worldSettings = readJsonSafe(settingsPath) ?? {};
                            if (!worldSettings.primaryAgent) {
                                worldSettings.primaryAgent = agentId;
                                writeFileAtomic(settingsPath, JSON.stringify(worldSettings, null, 2) + '\n');
                            }
                        }
                        catch { /* 写不进去就等控制台配，不影响建角色 */ }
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
                        catch (error) {
                            // 世界和家都建好了，只是 DSH 侧没接上；把原因带回去
                            createdAgent = { ...createdAgent, sessionError: String(error && error.message || error) };
                        }
                    }
                    // T2.8：建世界是创世动作（连带的首个角色也记一笔）
                    auditGenesis(ctx, { action: 'world.create', world: id, name: name || id });
                    if (createdAgent)
                        auditGenesis(ctx, { action: 'agent.create', world: id, agent: createdAgent.id, name: createdAgent.name });
                    sendJson(res, 201, {
                        ok: true,
                        world: { id, name: name || id },
                        agent: createdAgent ? {
                            id: createdAgent.id, name: createdAgent.name, token: createdAgent.token,
                            home: createdAgent.home, workspace: createdAgent.workspace,
                            workspaceId: createdAgent.workspaceId, sessionId: createdAgent.sessionId, woke: createdAgent.woke,
                            wakeError: createdAgent.wakeError, sessionError: createdAgent.sessionError,
                        } : undefined,
                    });
                    return;
                }
                if (path === '/worlds' && method === 'GET') {
                    // 世界列表只回元信息 + 成员数；服务是运行层的事，不在这里查
                    const worlds = listWorlds().map((id) => ({
                        ...worldMeta(id),
                        agents: listAgents(id).length,
                    }));
                    sendJson(res, 200, { root: baseRoot(), worlds });
                    return;
                }
                /**
                 * 除 `/health`、`/worlds` 之外，一律要 `?world=`。
                 *
                 * 例外（T33/T34）：`/chronicle/run` 与 `/chronicle/promote` 的 world 可以放在
                 * **body** 里。原因是控制台的 `post()` 不带查询串——把 world 只认在 query 上，
                 * 这两个按钮就永远回「world required」，而那种 400 看起来像按钮坏了。
                 */
                if (!validId(world) && !(path === '/chronicle/run' || path === '/chronicle/promote')) {
                    sendJson(res, 400, { error: 'world required' });
                    return;
                }
                if (path === '/world' && method === 'GET') {
                    // 世界层只回世界内容：元信息、成员、设定、房间、主文件。
                    // 服务走 /services，相册走 /album，模型走 /config。
                    const agents = listAgents(world);
                    const files = worldFileList(world);
                    // T55：总览建筑卡只读 id/name/kind，不依赖可能坏掉的 /map 编辑路由。
                    const places = placesForOverview(readJsonSafe(worldPath(world, 'map.json')));
                    sendJson(res, 200, {
                        ...worldMeta(world),
                        agents,
                        lore: files.lore,
                        roomDocs: files.roomDocs,
                        worldDoc: worldDocInfo(world),
                        places,
                    });
                    return;
                }
                if (path === '/services' && method === 'GET') {
                    sendJson(res, 200, { services: await serviceStates(world) });
                    return;
                }
                if (path === '/album' && method === 'GET') {
                    const scope = url.searchParams.get('scope') === 'agent' ? 'agent' : 'world';
                    if (scope === 'agent' && !validId(agent)) {
                        sendJson(res, 400, { error: 'agent required' });
                        return;
                    }
                    sendJson(res, 200, { scope, photos: photoList(world, scope, agent) });
                    return;
                }
                if (path === '/chronicle' && method === 'GET') {
                    const days = chronicleDays(world);
                    const wanted = url.searchParams.get('day');
                    const day = wanted && CHRONICLE_DAY.test(wanted) ? wanted : (days[0] ?? null);
                    const text = day ? (readChronicle(world, day) ?? '') : '';
                    // T34：把条目也返回，列表页要按条列、升格要按锚点定位。
                    // `text` 保留：老控制台读的是它。
                    sendJson(res, 200, {
                        days,
                        day,
                        text,
                        entries: day ? parseEntries(text).map((entry) => ({
                            anchor: entry.anchor, summary: entry.summary,
                        })) : [],
                        lastDay: readState(baseRoot(), world).lastDay ?? null,
                    });
                    return;
                }
                if (path === '/chronicle' && method === 'POST') {
                    // 编年史只读：控制台不提供写入。观察者通过 `chronicle_append` 写（T33）。
                    sendJson(res, 403, { error: 'READ_ONLY', message: '编年史只能读；写入由观察者负责' });
                    return;
                }
                // ---------- T33 / T34：编年史的写、跳转、升格 ----------
                if (path === '/chronicle/run' && method === 'POST') {
                    // 手动触发一次（也用于验收：定时器只在 00:10 跑，等不起）。
                    let body = {};
                    try {
                        body = await readBody(req);
                    }
                    catch { /* 空 body = 按游标自动算窗口 */ }
                    const targetWorld = String(body.world ?? world ?? '').trim();
                    if (!validId(targetWorld)) {
                        sendJson(res, 400, { error: 'BAD_WORLD' });
                        return;
                    }
                    try {
                        const result = await runChronicle(ctx, targetWorld, {
                            day: body.day ? String(body.day) : undefined,
                            force: body.force === true,
                        });
                        sendJson(res, 200, result);
                    }
                    catch (error) {
                        recordFault(baseRoot(), { key: 'chronicle:write', text: String(error?.message ?? error) });
                        sendJson(res, 500, { error: 'CHRONICLE_FAILED', message: String(error?.message ?? error) });
                    }
                    return;
                }
                if (path === '/chronicle/ref' && method === 'GET') {
                    // T34：点「证据」跳到原文。改过的正文返回 sourceChanged（T30 的同一套口径）。
                    const ref = url.searchParams.get('ref') ?? '';
                    const result = readByRef({ root: baseRoot(), world, ref });
                    if (!result.ok) {
                        sendJson(res, result.error === 'BAD_REF' ? 400 : 409, result);
                        return;
                    }
                    sendJson(res, 200, result);
                    return;
                }
                if (path === '/chronicle/promote' && method === 'POST') {
                    // T34：把一条编年史升格进 `shared/lore/<topic>.md`。
                    // 不自动升格（叙事污染，D-15），只在主人点的时候做。
                    let body;
                    try {
                        body = await readBody(req);
                    }
                    catch {
                        sendJson(res, 400, { error: 'BAD_JSON' });
                        return;
                    }
                    const day = String(body.day ?? '').trim();
                    const anchor = String(body.anchor ?? '').trim();
                    const topic = String(body.topic ?? '').trim();
                    const targetWorld = String(body.world ?? world ?? '').trim();
                    if (!validId(targetWorld)) {
                        sendJson(res, 400, { error: 'BAD_WORLD' });
                        return;
                    }
                    if (!CHRONICLE_DAY.test(day)) {
                        sendJson(res, 400, { error: 'BAD_DAY' });
                        return;
                    }
                    if (!isValidTopic(topic)) {
                        sendJson(res, 400, { error: 'BAD_TOPIC', message: 'topic 只能用小写字母、数字、连字符，1–32 位' });
                        return;
                    }
                    const markdown = readChronicle(targetWorld, day) ?? '';
                    const entry = extractEntry(markdown, anchor);
                    if (!entry) {
                        sendJson(res, 404, { error: 'NO_SUCH_ANCHOR', message: '这一天里没有这个锚点' });
                        return;
                    }
                    const rel = lorePath(topic);
                    const block = promotionBlock({ day, anchor, topic, entry });
                    const loreFile = layoutSharedFile(baseRoot(), targetWorld, rel);
                    const existing = readTextSafe(loreFile) ?? '';
                    if (alreadyPromoted(existing, block.marker)) {
                        sendJson(res, 200, { ok: true, already: true, path: rel });
                        return;
                    }
                    mkdirSync(dirname(loreFile), { recursive: true });
                    writeFileAtomic(loreFile, `${existing}${block.text}`);
                    auditGenesis(ctx, { action: 'chronicle.promote', world: targetWorld, day, anchor, topic });
                    sendJson(res, 201, { ok: true, path: rel, topic });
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
                    const album = photoList(world, 'agent', agent);
                    sendJson(res, 200, {
                        id: agent,
                        meta,
                        session,
                        files: listAgentFiles(world, agent),
                        posts: readPosts(world, agent),
                        diary: listDiary(world, agent),
                        photos: album.length,
                        album,
                    });
                    return;
                }
                // 轻量轮询用：只回会话状态和 agent.json，不读日记/说说/相册
                if (path === '/agent-status' && method === 'GET') {
                    if (!validId(agent)) {
                        sendJson(res, 400, { error: 'agent required' });
                        return;
                    }
                    const home = agentDir(world, agent);
                    const meta = readJson(join(home, 'agent.json')) ?? { id: agent, name: agent };
                    sendJson(res, 200, { id: agent, meta, session: await sessionStatus(ctx, home, meta) });
                    return;
                }
                /**
                 * 身份注入诊断：把「这一刻真正会发出去的 system prompt」拼出来给人看。
                 *
                 * 这个接口存在的理由是一个真实缺陷：预设的 persona 段 `complete: true`
                 * 会把所有 section 压掉，身份段根本进不了提示词，而错误又被 catch 吞了，
                 * 从界面上完全看不出来。冒烟脚本靠它断言，人也靠它排查。
                 *
                 * 返回：
                 *   identityVariable  变量名
                 *   identity          renderIdentity() 现在算出来的文本（空 = 人设文件是空的）
                 *   expectedFirstLine who.md 的第一行（非空行），冒烟断言用
                 *   injection         attached / error
                 *   systemPrompt      真正渲染出来的提示词（assemble 一遍，尽力而为）
                 */
                if (path === '/prompt' && method === 'GET') {
                    if (!validId(agent)) {
                        sendJson(res, 400, { error: 'agent required' });
                        return;
                    }
                    const home = agentDir(world, agent);
                    if (!existsSync(layoutHomeFile(baseRoot(), world, agent, 'agent.json'))) {
                        sendJson(res, 404, { error: 'NOT_FOUND' });
                        return;
                    }
                    const meta = readJson(join(home, 'agent.json')) ?? { id: agent, name: agent };
                    const identity = renderIdentity(home);
                    const firstLine = readTextSafe(layoutHomeFile(baseRoot(), world, agent, 'who.md'))
                        .split('\n').map((line) => line.replace(/^#+\s*/, '').trim()).find(Boolean) ?? '';
                    let attached = false;
                    let injectionError = identityErrors.get(meta.sessionId) ?? identityErrors.get(agent);
                    let systemPrompt;
                    let assembleError;
                    try {
                        const sessions = ctx.get('sessionController');
                        const found = meta.sessionId ? await sessions.resolveAgent(meta.sessionId) : undefined;
                        const liveAgent = found && !found.error ? found.agent : undefined;
                        if (!liveAgent) {
                            injectionError = injectionError ?? 'no-live-agent';
                        }
                        else {
                            // 查询即幂等挂载：状态页刷新一下也能把漏掉的注入补上
                            attached = installIdentitySection(liveAgent, home);
                            injectionError = attached ? undefined : (identityErrors.get(liveAgent.id) ?? 'install-failed');
                            if (liveAgent.ctx && liveAgent.ctx.systemPrompt) {
                                try {
                                    const assembly = await liveAgent.ctx.systemPrompt.assemble({ agent: liveAgent, scope: liveAgent });
                                    systemPrompt = renderPromptText(assembly);
                                }
                                catch (error) {
                                    assembleError = String(error && error.message || error);
                                }
                            }
                        }
                    }
                    catch (error) {
                        injectionError = injectionError ?? String(error && error.message || error);
                    }
                    sendJson(res, 200, {
                        world, agent,
                        sessionId: meta.sessionId ?? null,
                        identityVariable: IDENTITY_VARIABLE,
                        identity,
                        identityLength: identity.length,
                        expectedFirstLine: firstLine,
                        identityInPrompt: Boolean(systemPrompt) && firstLine !== '' && systemPrompt.includes(firstLine),
                        injection: { attached, error: injectionError ?? null },
                        assembleError: assembleError ?? null,
                        systemPrompt: systemPrompt ?? null,
                        systemPromptLength: systemPrompt ? systemPrompt.length : null,
                    });
                    return;
                }
                // T4.1 诊断：把「行动钟这一轮会收到什么」原样打出来。
                // 不调模型、不花钱，所以「你上一轮」有没有带上，curl 一下就知道。
                if (path === '/prompt/turn' && method === 'GET') {
                    const wantWorld = url.searchParams.get('world') || world || (listWorlds()[0] ?? '');
                    if (!validId(wantWorld)) {
                        sendJson(res, 400, { error: 'BAD_WORLD' });
                        return;
                    }
                    const wantAgent = url.searchParams.get('agent') || listAgents(wantWorld)[0]?.id;
                    if (!validId(wantAgent)) {
                        sendJson(res, 400, { error: 'agent required' });
                        return;
                    }
                    const slot = CLOCK_TIME.test(url.searchParams.get('slot') ?? '') ? url.searchParams.get('slot') : '08:00';
                    const presence = readJsonSafe(worldPath(wantWorld, 'presence.json')) ?? {};
                    const map = readJsonSafe(worldPath(wantWorld, 'map.json')) ?? { start: 'home' };
                    const preview = {
                        id: wantAgent,
                        day: localDay(),
                        kind: 'slot',
                        slot,
                        slotKey: `${localDay()}@${slot}`,
                        slotIndex: 1,
                        ap: 10,
                        place: presence[wantAgent]?.place ?? map.start,
                        openedAt: new Date().toISOString(),
                    };
                    sendJson(res, 200, {
                        world: wantWorld,
                        agent: wantAgent,
                        slot,
                        preview: true,
                        text: turnPrompt(wantWorld, wantAgent, slot, preview),
                    });
                    return;
                }
                if (path === '/file' && method === 'GET') {
                    const root = scopeRoot(world, scope, agent);
                    const relPath = url.searchParams.get('path');
                    // 会话、记忆、token、工作区都不给控制台看
                    if (isHiddenPath(relPath)) {
                        sendJson(res, 404, { error: 'no such file' });
                        return;
                    }
                    const target = root ? safeJoin(resolve(root), relPath) : undefined;
                    // 还没写过的、控制台可以新建的文件，返回空文本而不是 404。
                    // prompt.md 也要算进来：老世界（控制台建居民不写 prompt.md 那版）
                    // 里的居民没有这个文件，不补的话「提示词」页永远打不开。
                    if (target && !existsSync(target) && (relPath === 'who.md'
                        || (scope === 'agent' && relPath === 'prompt.md')
                        || (scope === 'world' && (relPath === 'world.md' || isNewLorePath(relPath))))) {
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
                        && !isHiddenPath(relPath)
                        && !relPath.startsWith('diary/')
                        && !relPath.startsWith('space/');
                    const creatable = relPath === 'who.md'
                        || (scope === 'agent' && relPath === 'prompt.md')
                        || (scope === 'world' && (relPath === 'world.md' || isNewLorePath(relPath)));
                    if (!target || !editable || (!existsSync(target) && !creatable)) {
                        sendJson(res, 404, { error: 'not editable' });
                        return;
                    }
                    if (!existsSync(target))
                        mkdirSync(dirname(target), { recursive: true });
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
