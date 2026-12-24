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
    planBeat, plannedBeats, slotAgentMeta, tokenGate, tokenUsageOf,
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
import { mergeCityLordSection, alignCityLordOwnerWords } from './lib/citylord.mjs';
import { debtLine, mergeRulesSection } from './lib/rules.mjs';
import { placesForOverview } from './lib/world-places.mjs';
import { autoRoads } from './lib/map-layout.mjs';
import { applyAgentDelete, applyAgentModel, applyBrowseMkdir, applyChroniclePromote, applyClockPost, applyConfigModel, applyEconomyPost, applyFilePut, applyMapPost, applyMemorySettingsPost, applySessionHealthPost, applyPostCreate, applyPostDelete, applyPrimaryAgentPost, applyWorldFieldsPost, applyRootConfig, applySchedulePost, buildAgentDetailResponse, applyAgentAllowancePost, buildAgentAllowanceResponse, buildAgentStatusResponse, buildAgentWorldResponse, buildAlbumResponse, buildAuditResponse, buildBrowseResponse, buildCheckpointResponse, buildChroniclePostResponse, buildChronicleRefResponse, buildChronicleResponse, buildClockGetResponse, buildConfigPayload, buildDiaryResponse, buildEconomyResponse, buildFileGetResponse, buildHealthPayload, buildMapGetResponse, buildMemorySettingsResponse, buildModelsPayload, buildPromptResponse, buildPromptTurnResponse, buildRosterRouteResponse, buildScheduleResponse, buildServicesResponse, buildSessionHealthResponse, buildTimeResponse, buildWatchResponse, buildWorldResponse, buildWorldsResponse, handleAgentSay, handleAgentSession, handleAgentStop, handleAgentCreate, handleAgentWake, handleChronicleRun, handleClockRun, handlePersona, handleScheduleRun, handleServiceToggle, handleWatchPost, handleWatchWake, handleWorldCreate, handleWorldStart, handleWorldStop, invokePhotoGet } from './routes.mjs';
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
    ledgerBriefForAgent, grantAllowance,
} from '../gateway/world.mjs';
import { clearFault, healthFaults, recordFault } from './lib/faults.mjs';
import { appendLine as appendJsonlLine } from './lib/store.mjs';
import {
    appendTranscript, expiredDays, groupTurns, makeRecord, renderTurn, textOfContent,
} from './lib/transcript.mjs';
import { economyPreview, hungerLine } from './lib/economy.mjs';
import {
    alreadyPromoted, appendEntry, buildInput, countEntries, daysInWindow, extractEntry,
    isObserverEntry, isValidTopic, lorePath, nextWindow, parseEntries, promotionBlock, readState, validateEntries,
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
    imBridgeConfigFile as layoutImBridgeConfigFile,
    imBridgeStateFile as layoutImBridgeStateFile,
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
import { wakeSourceFor, userTurnContextSource } from './lib/wake-source.mjs';
import { bindTurnKind, clearTurnKind } from './lib/turn-kind.mjs';
import { releaseWorkspace, sessionIdsFor, workspaceRecordFor } from './lib/agent-cleanup.mjs';
import { planTrashPrune, trashRetention } from './lib/trash-retention.mjs';
import { normalizeOwner, renderOwnerSection } from './lib/owner.mjs';
import { usageTrend, withUsageDay } from './lib/usage-history.mjs';
import { cleanWorldFields, fieldsFromWorldMarkdown, renderWorldFields } from './lib/world-fields.mjs';
import { migrateRoomDir } from './lib/room-migration.mjs';
import {
    createImBridgeRuntime, imReplyOperationId, normalizeImBridgeConfig, normalizeImBridgeState,
    parseImBridgeConfigText, summarizeImBridgeRecord, applyImBridgeAction, serializeImBridgeConfig,
    retargetAutoBindings,
} from './lib/im-bridge.mjs';
import {
    checkProactive, inboxView, normalizeOwnerInboxState, normalizeProactive, ownerChatTargets,
    proactivePromptLine, readOwnerMessages,
} from './lib/proactive.mjs';

/**
 * DSH 0.3.0 / Cordis 4.2：访问服务属性（connection.admit 内部读 connection.authentication）必须先声明注入，
 * 否则会抛 cannot get property "connection.authentication" without inject（控制台 API 全部 401）。
 * 这两个服务由 Web 组合提供；控制台本来只在 Web 上用。
 */
export const inject = ['connection', 'connection.authentication'];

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

/**
 * 删角色（T68）：先 release 工作区注册/会话，再把家目录移到 trash、删 token。
 * 返回 `{ ok, cleaned, skipped }`；服务不可用时仍会把 home 移走，跳过项如实记录。
 */
async function removeAgentData(world, agent, ctx = ctxRefForLog) {
    const root = baseRoot();
    const home = agentDir(world, agent);
    if (!root || !existsSync(home))
        return false;
    const meta = readJson(layoutHomeFile(root, world, agent, 'agent.json')) ?? {};
    const workspacePath = layoutWorkspaceDir(root, world, agent);
    let registry;
    let record;
    try {
        registry = ctx?.get?.('workspaceRegistry');
        if (registry && typeof registry.list === 'function')
            record = workspaceRecordFor(registry.list() || [], workspacePath, resolve);
    }
    catch { /* registry 不可用：仍继续移目录，跳过项记下来 */ }
    const released = await releaseWorkspace({
        registry,
        record,
        sessionIds: sessionIdsFor(meta, record),
    });
    mkdirSync(layoutTrashDir(root), { recursive: true });
    // 回收站名字里带冒号会被 Windows 拒绝：先把 ISO 时间里的 `:` 与 `.` 换成 `-`
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    renameSync(home, layoutTrashEntry(root, world, agent, stamp));
    const token = join(root, 'tokens', `${agent}.token`);
    if (existsSync(token))
        rmSync(token, { force: true });
    // 新条目刚进来是最新的，不会立刻被清掉；顺手按策略收一下旧的（T68）。
    try { pruneTrash(); }
    catch { /* 回收站清理失败不影响删除结果 */ }
    return { ok: true, cleaned: released.cleaned, skipped: released.skipped };
}

/** 回收站目录占用的字节数（递归；读不了的项跳过，不因一项坏掉报错）。 */
function trashBytes(dir) {
    let bytes = 0;
    let seen = 0;
    const walk = (path) => {
        let entries;
        try {
            entries = readdirSync(path, { withFileTypes: true });
        }
        catch {
            return;
        }
        for (const entry of entries) {
            if (seen > 20000)
                return;
            try {
                if (entry.isSymbolicLink())
                    continue;
                if (entry.isDirectory())
                    walk(join(path, entry.name));
                else {
                    bytes += statSync(join(path, entry.name)).size;
                    seen += 1;
                }
            }
            catch { /* 单个文件读不了就跳过 */ }
        }
    };
    walk(dir);
    return bytes;
}

/** 回收站现状：条数、占用与当前生效的保留策略（控制台「运行」页显示用）。 */
function trashSummary() {
    const { keepDays, keepCount } = trashRetention(loadSettings());
    const summary = { count: 0, bytes: 0, keepDays, keepCount };
    const root = baseRoot();
    if (!root)
        return summary;
    const dir = layoutTrashDir(root);
    if (!existsSync(dir))
        return summary;
    try {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            if (!entry.isDirectory())
                continue;
            summary.count += 1;
        }
        summary.bytes = trashBytes(dir);
    }
    catch { /* 读不了就当 0 */ }
    return summary;
}

/**
 * 按保留策略清理回收站（T68 / D-89）：只删超期或超量的，最近删的永远保留。
 * 启动后与每日 00:20 的会话卫生同批跑；失败不影响归档。
 */
function pruneTrash() {
    const root = baseRoot();
    if (!root)
        return { removed: [], kept: 0 };
    const dir = layoutTrashDir(root);
    if (!existsSync(dir))
        return { removed: [], kept: 0 };
    const entries = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory())
            continue;
        try {
            entries.push({ name: entry.name, mtimeMs: statSync(join(dir, entry.name)).mtimeMs });
        }
        catch { /* 读不到 mtime 的条目留给下一次 */ }
    }
    const plan = planTrashPrune(entries, { ...trashRetention(loadSettings()), now: Date.now() });
    const removed = [];
    for (const name of plan.remove) {
        try {
            rmSync(join(dir, name), { recursive: true, force: true });
            removed.push(name);
        }
        catch (error) {
            try {
                ctxRefForLog?.logger?.warn?.(`dsh-zawaluduo: 清理回收站 ${name} 失败：${String(error?.message ?? error)}`);
            }
            catch { /* 没日志就算了 */ }
        }
    }
    return { removed, kept: plan.keep.length };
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

/** 世界层的内容只有设定（lore）。T73：世界房间已退场（旧 shared/room 由 migrateWorldRoom 迁移）。 */
function worldFileList(world) {
    const lore = [];
    listMarkdown(layoutSharedFile(baseRoot(), world, 'lore'), 'lore', 0, lore, 'lore');
    return { lore };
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

/** T72：世界设定的分层字段存 shared/world.json；没有它时从 world.md 猜一次（不写盘）。 */
function readWorldFields(world) {
    const root = baseRoot();
    const jsonFile = layoutSharedFile(root, world, 'world.json');
    if (existsSync(jsonFile)) {
        try {
            const parsed = JSON.parse(stripBom(readFileSync(jsonFile, 'utf8')));
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
                return cleanWorldFields(parsed);
        }
        catch { /* 坏 JSON：落到从 world.md 猜 */ }
    }
    const md = readTextSafe(layoutSharedFile(root, world, 'world.md'));
    let fallback = world;
    try { fallback = worldMeta(world).name || world; }
    catch { /* 没有 world.json 元信息就用 world id */ }
    return fieldsFromWorldMarkdown(md, fallback);
}

/** 模型此刻读到的世界设定（world.md 的渲染副本 + owner 称呼对齐），给预览用。 */
function worldPreviewText(world) {
    let text = readTextSafe(layoutSharedFile(baseRoot(), world, 'world.md')).trim();
    try { text = alignCityLordOwnerWords(text, loadSettings().owner); }
    catch { /* 设置读不到就显示 world.md 原文 */ }
    return text;
}

/**
 * T72：保存世界设定五层 → shared/world.json → 渲染 shared/world.md。
 * 城主块始终用 mergeCityLordSection 重新拼上（代码管理的段落不被表单覆盖）。
 */
function saveWorldFields(world, fields) {
    const root = baseRoot();
    const clean = cleanWorldFields(fields);
    const jsonFile = layoutSharedFile(root, world, 'world.json');
    const mdFile = layoutSharedFile(root, world, 'world.md');
    mkdirSync(dirname(jsonFile), { recursive: true });
    writeFileAtomic(jsonFile, JSON.stringify(clean, null, 2) + '\n');
    const merged = mergeCityLordSection(renderWorldFields(clean));
    writeFileAtomic(mdFile, merged.text.endsWith('\n') ? merged.text : `${merged.text}\n`);
    return { fields: clean, text: worldPreviewText(world) };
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
        // 「已经写过」只看观察者的条目：雾条目（logFogOnce 自动写）也会落进同一天的
        // 编年史，但它不算观察者交过稿——否则有雾的那天 00:10 会被当成 ALREADY 跳过。
        const observerBefore = existing.filter(isObserverEntry).length;
        if (!events.length && !turns.length) {
            results.push({ day: target, skipped: 'NO_ACTIVITY' });
            advanceChronicleCursor(world, target);
            continue;
        }
        if (!force && observerBefore > 0) {
            results.push({ day: target, skipped: 'ALREADY', entries: observerBefore });
            advanceChronicleCursor(world, target);
            continue;
        }

        const input = buildInput({ day: target, people: listAgents(world), events, turns });
        const prompt = chroniclePrompt(target, input);
        const chronicleSource = wakeSourceFor('chronicle', '观察者编年史');
        let wake = await wakeAgent(ctx, watch.sessionId, prompt, 0, undefined, chronicleSource);
        if (!wake?.ok) {
            // 失败重试一次（D-63）。观察者可能刚好在忙上一件事。
            await new Promise((done) => setTimeout(done, 3000));
            wake = await wakeAgent(ctx, watch.sessionId, prompt, 0, undefined, chronicleSource);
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
        return worldFileList(world).lore;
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

/** 公共相册目录：`<world>/shared/album`（T73 起；旧 shared/room 的图片由迁移搬到这里）。 */
function sharedAlbumDir(world) {
    return layoutSharedFile(baseRoot(), world, 'album');
}

function photoList(world, scope, agent) {
    const root = scope === 'agent' ? agentAlbumDir(world, agent) : sharedAlbumDir(world);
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
    // 相册：角色自己的 `public/album`，或世界的 `shared/album`（与 `photoList` 同源）
    const root = scope === 'agent' ? agentAlbumDir(world, agent) : sharedAlbumDir(world);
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
        // DSH 0.3.0：permissionPresets 不再有 names()，改由 catalog().options（{ value, name, description }）列出；
        // 旧版（0.2.2）仍是 names()。两种都读。
        let names = [];
        if (typeof presets.names === 'function')
            names = presets.names() || [];
        else if (typeof presets.catalog === 'function') {
            try {
                const catalog = presets.catalog();
                names = (catalog && Array.isArray(catalog.options) ? catalog.options : [])
                    .map((option) => option && (option.value ?? option.id))
                    .filter((value) => typeof value === 'string' && value);
            }
            catch { names = []; }
        }
        let chosen;
        for (const candidate of ['read-only', 'workspace-write']) {
            if (names.includes(candidate)) {
                chosen = candidate;
                break;
            }
        }
        if (!chosen) {
            for (const name of names) {
                let option;
                try { option = typeof presets.optionOf === 'function' ? presets.optionOf(name) : undefined; }
                catch { option = undefined; }
                let sandbox = option && (option.sandbox ?? option.sandboxMode);
                if (!sandbox && typeof presets.resolve === 'function') {
                    try { sandbox = presets.resolve(name)?.sandbox; }
                    catch { /* 认不出的预设跳过 */ }
                }
                if (sandbox === 'read-only') {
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
        // DSH 0.3.0：sessions.create() 只返回 { sessionId, agentPreset }（SessionCreateValue），
        // 而 permissionPresets.set(session, name) 需要真正的 Session 对象（内部会调 session.append）。
        // 用 ctx.sessions.get(id) 取回活着的 Session；旧版 create 直接返回 Session，取不到就退回原值。
        const liveSession = sessionId ? ctx.get('sessions')?.get?.(sessionId) : undefined;
        const permission = applySessionPermission(ctx, liveSession ?? session);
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
function makeUserMessage(text, source) {
    const message = {
        id: randomBytes(16).toString('hex'),
        role: 'user',
        // 默认是真人（气泡）。自动回合传 {kind:'schedule',...} → DSH Chat 画成默认收起的「自动化任务」通知行；
        // 完整模型可见正文一个字不改（content 还是传进来的 text）。
        source: source && typeof source === 'object' && typeof source.kind === 'string' ? source : { kind: 'user' },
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

export function loadSettings() {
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
        // T31：记忆设置原样带出，交给 memoryConfig() 归一。以前这里漏了 memory，
        // 于是保存成功、原文也在 settings.json 里，读回/生效却永远落回默认值。
        memory: raw.memory && typeof raw.memory === 'object' ? raw.memory : {},
        // T08：会话卫生（每日 00:20 + 启动各一次）
        archiveSessions: raw.archiveSessions !== false,
        archiveKeepDays: Number.isFinite(raw.archiveKeepDays) && raw.archiveKeepDays > 0 ? Math.floor(raw.archiveKeepDays) : 30,
        archiveLimit: Number.isFinite(raw.archiveLimit) && raw.archiveLimit > 0 ? Math.floor(raw.archiveLimit) : 50,
        // T68 / D-89：回收站保留策略。默认 30 天 / 50 条；0 表示关掉那一维（不自动删）。
        ...trashRetention(raw),
        // T70：可配置的「主人身份」段。默认未启用（老世界提示词不变）。
        owner: normalizeOwner(raw.owner),
        // C 系列：主 agent 主动消息的频率设置（用户可配：开关 / 每天几条 / 间隔 / 静默时段）。
        proactive: raw.proactive && typeof raw.proactive === 'object' ? raw.proactive : undefined,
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
    // T75：除了顶层当天，还把每天记进 days（最多 30 天），首页近 7 天趋势从这里读。
    // 旧格式（只有顶层）在第一次跨天写入时由 withUsageDay 自动迁进 days，不丢历史。
    const raw = readJson(usageFile()) ?? {};
    writeFileAtomic(usageFile(), JSON.stringify(withUsageDay(raw, today.day, {
        world: next.world,
        residents: next.residents,
        kinds,
    }), null, 2) + '\n');
}

/** 最近 7 个自然日的 token 总量（含今天；没记录的天补 0）。 */
function readUsageHistory(days = 7) {
    const raw = readJson(usageFile()) ?? {};
    return usageTrend(raw, localDay(), days);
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
                const wake = await wakeAgent(ctx, status.id, text, 0, 'summary', wakeSourceFor('summary', `${meta.name || item.id} · 日结`));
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
        // DSH 0.3.0：list(_request, signal) 变成 async，返回 { items: [...] }，且 cwd 扁平化（session.cwd，不再有 header.cwd），
        // updatedAt 也从 ISO 字符串变成 epoch 毫秒数字。旧版（0.2.2）是数组 + header.cwd + 字符串时间——两种形状都兼容。
        let raw = typeof sessions?.list === 'function' ? sessions.list() : [];
        if (raw && typeof raw.then === 'function')
            raw = await raw;
        const list = Array.isArray(raw) ? raw : (Array.isArray(raw?.items) ? raw.items : []);
        let best = 0;
        for (const session of list) {
            const cwd = session && (session.cwd ?? session.header?.cwd);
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
            // 自动回合的 source 不再是 user（Chat 里会是「自动化任务」通知行），session-title 的自动取名
            // 只会看 source.kind==='user' 的第一条。所以轮换出来的新会话在这里直接给自己起个名。
            try {
                const liveSession = ctx.get?.('sessions')?.get?.(fresh.sessionId);
                const title = ctx.get?.('sessionTitle');
                if (liveSession && typeof title?.rename === 'function')
                    title.rename(liveSession, `${item.name || item.id} · ${String(day).slice(5)}`);
            }
            catch { /* 取不到名不影响轮换 */ }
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
    // DSH 0.3.0：旧的 workspaces 服务不在服务目录里了，归档改由 workspaceRegistry.archiveSession 提供；
    // 旧版（0.2.2）仍是 workspaces。两者都有 archiveSession，取在的那个。
    const workspaces = ctx.get('workspaces') ?? ctx.get('workspaceRegistry');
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
        // DSH 0.3.0 的 list 是 async 且返回 { items }；旧版直接是数组。
        let listed = await sessions.list();
        if (!Array.isArray(listed))
            listed = Array.isArray(listed?.items) ? listed.items : [];
        candidates = selectArchivable({
            sessions: listed,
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
                    try { pruneTrash(); }
                    catch { /* 回收站清理失败不该影响世界 */ }
                    schedule();
                }, Math.max(1000, next.getTime() - now.getTime()));
            };
            startup = setTimeout(() => {
                archiveOldSessions(ctx).catch(() => {});
                try { pruneTrash(); }
                catch { /* 回收站清理失败不该影响世界 */ }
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
export function memoryConfig(settings) {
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

/**
 * 升级迁移：老世界没有 primaryAgent（或指向已不存在的角色）时，如果恰好只有一个
 * 已激活居民，就把它补成主 agent；有多个则留空并让外部通道拒绝（等主人在控制台选）。
 */
function migratePrimaryAgents(ctx) {
    if (!baseRoot())
        return;
    for (const world of listWorlds()) {
        try {
            const settingsPath = worldPath(world, 'settings.json');
            const settings = readJsonSafe(settingsPath) ?? {};
            const current = primaryAgentOf(settings);
            const ids = listAgents(world).map((item) => item.id);
            if (current && ids.includes(current))
                continue;
            const active = ids.filter((id) => isActivated(readJson(layoutHomeFile(baseRoot(), world, id, 'agent.json')) ?? {}));
            if (active.length !== 1)
                continue;
            writeFileAtomic(settingsPath, JSON.stringify({ ...settings, primaryAgent: active[0] }, null, 2) + '\n');
            ctx?.logger?.info?.(`dsh-zawaluduo: ${world} 的主 agent 迁移为 ${active[0]}（原来没配或已失效）`);
        }
        catch { /* 单个世界迁移失败不影响启动 */ }
    }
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
 * T73：把一个旧世界的 `shared/room/` 迁走（身份文件→homes、md→lore、图片→album）。
 * 先整目录备份到 `<root>/backup/room-<world>-<stamp>`；幂等，没 room 目录直接跳过。
 */
function migrateWorldRoom(world) {
    const root = baseRoot();
    if (!root)
        return { changed: false };
    const roomDir = layoutSharedFile(root, world, 'room');
    if (!existsSync(roomDir))
        return { changed: false };
    const homeIds = [];
    try {
        for (const entry of readdirSync(layoutHomesDir(root, world), { withFileTypes: true })) {
            if (entry.isDirectory())
                homeIds.push(entry.name);
        }
    }
    catch { /* 没有 homes 就当没有角色：身份文件进 lore 并记 ambiguous */ }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupDir = layoutBackupDir(root, `room-${world}-${stamp}`);
    return migrateRoomDir({ worldDir: layoutWorldDir(root, world), homeIds, backupDir });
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
    // I 系列：背包摘要（有道具才出现，没有就不占 token）。
    try {
        const bag = readJsonSafe(join(layoutHomeDir(baseRoot(), world, agent), 'inventory.json'));
        const slots = bag && typeof bag === 'object' && bag.slots && typeof bag.slots === 'object' ? bag.slots : {};
        const entries = Object.entries(slots).filter(([, n]) => Number(n) > 0);
        if (entries.length) {
            const rawItems = readJsonSafe(join(worldDir(world), 'items.json'));
            const list = Array.isArray(rawItems) ? rawItems : (Array.isArray(rawItems?.items) ? rawItems.items : []);
            const names = new Map(list.map((x) => [x && x.id, x && x.name]));
            lines.push('背包：' + entries.map(([id, n]) => `${names.get(id) || id}×${n}`).join('、') + '。');
        }
    }
    catch { /* 背包读不到就当空的 */ }
    const ledgerBrief = ledgerBriefForAgent(worldDir(world), agent, 6);
    if (ledgerBrief)
        lines.push(`你的账本（只含你自己的流水）：${ledgerBrief}。余额变动来自这些收支，不是系统凭空多给。`);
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
    // C 系列：只有主 agent 能主动给主人发消息；这里提醒一句（不提醒她大概不会想起来）。
    if (primaryAgentOfWorld(world) === agent) {
        const ownerLine = proactivePromptLine(loadSettings().proactive);
        if (ownerLine)
            lines.push(ownerLine);
    }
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
 * 主人说话的回合提示词（拆成「上下文」+「来信原文」两条消息）。
 *
 * 和 `turnPrompt` 是**两份东西**，不是加个参数：定时回合要背位置/AP/资源/邻居/工具说明
 * 一大套（约 500 token），对话回合只需要「你在哪 + 主人说了什么 + 这一轮不能动」。
 * 固定成本直接砍一半，回得也快。
 *
 * 为什么不能动世界：不然「多聊两句」就是免费行动力，回合制的稀缺性归零。
 * 引擎那边也拦（`USER_TURN`），这里是提前告诉她，免得她白试一次。
 *
 * 为什么要拆成两条：以前 `信上写：「${text}」` 连同时间/状态/上一轮/未读全是**一条**
 * source.kind='user' 的消息，DSH Chat 就把整段几千字画成一个大气泡（T70 的「会话美化」）。
 * 现在 context（时间/状态/规则）用非 user source 的 `agent.inject` 走默认收起的上下文行；
 * 紧接着的 user 消息只有来信原文 `text`，Chat 里就是一个正常大小的气泡。
 * 模型看到的正文没有删减，只是换成了相邻两条消息。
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
    lines.push(`城主从城外给你传话来了——镇上的人也有叫他主人的，是同一个人。你是 ${meta.name || agent}，现在在${place.name}。`);
    lines.push(`你身上：米 ${status.rice ?? 0} 袋，钱 ¥${status.money ?? 0}，邮票 ${status.stamps ?? 0} 张。`);
    const ledgerBrief = ledgerBriefForAgent(worldDir(world), agent, 6);
    if (ledgerBrief)
        lines.push(`你的账本（只含你自己的流水）：${ledgerBrief}。余额变动来自这些收支，不是系统凭空多给。`);
    // T3.6 之后这条从「保险」变成了「必需」：会话每天换新，轮换后的第一句对话
    // 是新会话里的第一句话，她手上只有人设和这段事实。没有它，昨天买的米、
    // 昨天欠的那句话，她一概答不上来——而主人问的往往正是这些。
    // 只带事实摘要（几行、约 40 token），不带日记正文；而且只带**她自己那份**（T4.3）。
    // T4.5c：对话回合**不带偶遇**——她是在回话，不是过日子；信息已经够多。
    const dayFacts = dayFactsBlock(world, agent, { includeEncounters: false });
    if (dayFacts)
        lines.push(dayFacts);
    // T4.1：回话的时候她也在「过日子」，上一轮做过什么同样该在手上。
    const previousTurn = previousTurnBlock(world, agent);
    if (previousTurn)
        lines.push(previousTurn);
    lines.push('');
    lines.push('下面那条消息就是城主这次说的话——原文，一字未改。');
    lines.push('');
    // 城主不在这个世界里（world.md 的城主段就是这么写的），所以这里不能说「他跟你说话」，
    // 否则又变成两层提示词打架。「送信」只是世界观说法：回话就按平常说话来，不要求书信格式。
    lines.push('他不在这个世界里，你们只能这样隔空说话——他的话从城外递进来，你的回话也会带出去。');
    lines.push('这一轮只回话：不能出门、不能买东西、不能给别人留言或寄信（这些留到你自己的回合）。');
    if (unread.length) {
        lines.push(`另外有 ${unread.length} 条别人留的话，你已经看到了，下一轮再回：`);
        for (const message of unread.slice(-UNREAD_LIMIT))
            lines.push(`- ${message.from}：${String(message.text ?? '').slice(0, 80)}`);
    }
    lines.push('直接回话就行，像平常说话那样——不用写成信、不用书信格式，也不用汇报、不用结束回合。');
    return { context: lines.join('\n'), human: text };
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
                const meta = slotAgentMeta({ root: baseRoot(), world, item, layoutHomeFile, readJsonSafe });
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
            // 自动回合走 DSH 的「自动化任务」通知样式（默认收起）；手动小钟是另一个来源，别冒充定时任务。
            // content 一个字都不少——只改 source.kind，模型可见提示词不变。
            const source = wakeSourceFor(isManual ? 'manual' : 'slot', `${item.name || item.agent} · ${slot}${isManual ? ' · 手动' : ''}`);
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
                    const wake = await wakeAgent(ctx, session.id, text, 0, isManual ? 'manual' : 'slot', source);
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
    // 模型可见的上下文（时间/状态/上一轮/规则）走非 user source 的 context；
    // 真正的人类原文 text 单独作为 user 消息 → Chat 只显示人来信那个短气泡。
    const contextText = [memoryBlock, prompt.context].filter(Boolean).join('\n\n\n');
    // IM 桥要认领「这一轮」：detail 里给足 sessionId / 唤醒前的 seq / 实际写进去的 prompt。
    // 平时（/agent-say）不带 detail，返回形状保持不变。
    let detail;
    if (options.detail) {
        let beforeSeq;
        try {
            const live = ctx.get?.('sessions')?.get?.(session.id);
            if (typeof live?.seq === 'number')
                beforeSeq = live.seq;
            else if (typeof live?.snapshotEvents === 'function')
                beforeSeq = live.snapshotEvents().length;
        }
        catch { /* 取不到就让桥判 NO_TURN_DETAIL，别瞎猜 */ }
        detail = { sessionId: session.id, beforeSeq, prompt: text, context: contextText };
    }
    const wake = await wakeAgent(ctx, session.id, contextText, options.waitMs ?? 0, 'user', userTurnContextSource(text), text);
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
        ...(detail || {}),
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
async function wakeAgent(ctx, sessionId, text, waitMs = 8000, kind, source, humanText) {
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
        // turn/end、error（以及本轮没发出去的 finally）会清掉标记：绝不让日结的窄工具表漏给下一轮。
        if (kind) {
            try {
                bindTurnKind(kind, [sessionId, agent && agent.id]);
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
                if (typeof humanText === 'string' && typeof agent.inject === 'function') {
                    // 拆成两条：上下文（非 user source，默认收起的上下文行）+ 原文（user，小气泡）。
                    // 两条都在同一个 pre-step 被领取，模型读到的顺序 = context → 原文。
                    agent.inject(makeUserMessage(text, source));
                    agent.followup(makeUserMessage(humanText));
                }
                else if (typeof humanText === 'string') {
                    // 很老的 DSH 没有 inject：退回一条合并消息，别丢上下文。
                    agent.followup(makeUserMessage(`${text}\n\n${humanText}`, source));
                }
                else {
                    agent.followup(makeUserMessage(text, source));
                }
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
        // 没发出去（网关没起、agent 不可用、异常）：不会再有 turn/end 替我们清，就地删掉。
        if (via !== 'followup')
            clearTurnKind([sessionId]);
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
    // T70：可配置的主人身份段（settings.owner）。默认未启用 → 空串，不改变老世界的提示词。
    // 走这个变量而不是 systemPrompt.section：预设 persona 段是 complete，section 会被压掉。
    let ownerSettings;
    let owner = '';
    try { ownerSettings = loadSettings().owner; owner = renderOwnerSection(ownerSettings); }
    catch { /* 根目录未配置/设置读不到：不加主人段，不影响其它身份内容 */ }
    let world = readTextSafe(layoutSharedFile(baseRoot() ?? layoutRoot, layoutWorld, 'world.md')).trim();
    if (world) {
        // 城主段里写死的称呼句按 owner 配置改写（只改渲染副本，不回写 world.md）。
        try { world = alignCityLordOwnerWords(world, ownerSettings); }
        catch { /* 改写出错就用原文 */ }
        parts.push(`# 世界\n\n${world}`);
    }
    if (owner)
        parts.push(owner);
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

// ---------- IM 中转桥（可选；没有安装 @deepseek-ai/dsh-im-bundle 时整段不生效） ----------

/** 挂在 `ctx.inject(['im'])` 的作用域里；下次注入回调再赋值。 */
let imBridgeRuntime = null;
let imBridgeAttached = false;
let imBridgeLastError;

function readImBridgeConfig() {
    const root = baseRoot();
    if (!root)
        return normalizeImBridgeConfig(undefined);
    try {
        return parseImBridgeConfigText(readFileSync(layoutImBridgeConfigFile(root), 'utf8'));
    }
    catch {
        return normalizeImBridgeConfig(undefined);
    }
}

/** 读原始配置对象（管理动作要基于它）；没有文件 / 读坏就是 undefined。 */
function readImBridgeConfigRaw() {
    const root = baseRoot();
    if (!root)
        return undefined;
    try {
        return JSON.parse(stripBom(readFileSync(layoutImBridgeConfigFile(root), 'utf8')));
    }
    catch {
        return undefined;
    }
}

function readImBridgeState() {
    const root = baseRoot();
    if (!root)
        return normalizeImBridgeState(undefined);
    return normalizeImBridgeState(readJson(layoutImBridgeStateFile(root)));
}

function writeImBridgeState(state) {
    const root = baseRoot();
    if (!root)
        return;
    writeFileAtomic(layoutImBridgeStateFile(root), JSON.stringify(state, null, 2) + '\n');
}

/** 这条绑定现在能不能走：世界在、角色在、且是世界配置的 primaryAgent。 */
function imBridgeResolveTarget(world, agent) {
    if (!baseRoot())
        return { ok: false, reason: 'CONFIG_REQUIRED' };
    if (!listWorlds().includes(world))
        return { ok: false, reason: 'no-world' };
    if (!listAgents(world).some((item) => item.id === agent))
        return { ok: false, reason: 'no-agent' };
    const primary = primaryAgentOfWorld(world);
    if (!primary)
        return { ok: false, reason: 'no-primary-agent' };
    if (primary !== agent)
        return { ok: false, reason: 'not-primary' };
    return { ok: true };
}

function imBridgeSnapshotEvents(sessionId) {
    try {
        const session = ctxRefForLog?.get?.('sessions')?.get?.(sessionId);
        if (!session)
            return undefined;
        if (typeof session.snapshotEvents === 'function')
            return session.snapshotEvents();
        if (Array.isArray(session.events))
            return session.events;
    }
    catch { /* 读不到就当这一轮还没出来 */ }
    return undefined;
}

/**
 * 发一封回信：优先带 quote（飞书里就是「回复这条消息」），操作号按 message.key 固定。
 * quote 的消息已过期（im_messages 有保留期）时，退回不带 quote 的版本；两个操作号都稳定，重试可去重。
 */
async function imBridgeSendReply({ messageKey, chatKey, text, thread }) {
    const im = ctxRefForLog?.get?.('im');
    if (!im || typeof im.send !== 'function')
        return { status: 'failed', error: 'im-unavailable' };
    const operationId = imReplyOperationId(messageKey);
    const threaded = typeof thread === 'string' && thread ? { thread } : {};
    try {
        return await im.send(chatKey, text, { operationId, quote: messageKey, ...threaded });
    }
    catch (error) {
        const message = String(error?.message || error);
        try {
            return await im.send(chatKey, text, { operationId: operationId + ':plain', ...threaded });
        }
        catch (second) {
            return { status: 'failed', error: `${message} / ${String(second?.message || second)}` };
        }
    }
}

function imBridgeSummary() {
    try {
        const im = ctxRefForLog?.get?.('im');
        if (!im || typeof im.status !== 'function')
            return undefined;
        const status = im.status();
        let platforms = [];
        let connectorBots = [];
        try {
            const connector = ctxRefForLog?.get?.('imConnector');
            if (connector && typeof connector.platforms === 'function')
                platforms = connector.platforms() || [];
            if (connector && typeof connector.list === 'function')
                connectorBots = connector.list() || [];
        }
        catch { /* connector 没挂就等于没平台 */ }
        return {
            platforms,
            bots: (status.bots || []).map((bot) => {
                const record = connectorBots.find((item) => item && item.satoriId === bot.id);
                return {
                    id: bot.id, platform: bot.platform, sid: bot.sid, status: bot.status,
                    ...(record ? {
                        label: record.label, owner: record.owner, enabled: record.enabled !== false,
                        accessUsers: Array.isArray(record.access?.users) ? record.access.users.length : 0,
                        dispatch: Boolean(record.access?.dispatch),
                    } : {}),
                };
            }),
            sources: (status.sources || []).map((source) => ({
                id: source.id, bot: source.bot, chats: (source.chats || []).length, users: (source.users || []).length,
                writable: Boolean(source.writable), dispatch: Boolean(source.dispatch),
            })),
            pendingDeliveries: status.pendingDeliveries ?? 0,
            pendingMessages: status.pendingMessages ?? 0,
            recent: (status.recent || []).slice(-10).map((row) => ({
                key: row.key, outcome: row.outcome && row.outcome.kind, at: row.at,
            })),
        };
    }
    catch {
        return undefined;
    }
}

/** 当前世界（console 选中的）是不是能当一键配置的目标：要有一个真实存在的 primaryAgent。 */
function imBridgeTargetInfo(worldParam) {
    const world = typeof worldParam === 'string' && worldParam && listWorlds().includes(worldParam) ? worldParam : null;
    if (!world)
        return null;
    const primaryAgent = primaryAgentOfWorld(world);
    const valid = Boolean(primaryAgent && listAgents(world).some((item) => item.id === primaryAgent));
    return { world, primaryAgent: primaryAgent || null, valid, ...(valid ? {} : { reason: primaryAgent ? 'no-agent' : 'no-primary-agent' }) };
}

/** GET /im-bridge 的 payload；没有 im 服务也回 200，好让控制台说清「没装/没开」。 */
function buildImBridgeStatus(worldParam) {
    const config = readImBridgeConfig();
    const state = readImBridgeState();
    const entries = Object.entries(state.messages || {})
        .sort((a, b) => (Number(b[1].updatedAt ?? b[1].at) || 0) - (Number(a[1].updatedAt ?? a[1].at) || 0));
    const recent = entries.slice(0, 10).map(([key, record]) => summarizeImBridgeRecord(key, record));
    return {
        ok: true,
        available: Boolean(imBridgeAttached),
        enabled: config.enabled === true,
        replyTimeoutMs: config.replyTimeoutMs,
        autoBind: config.autoBind || null,
        target: imBridgeTargetInfo(worldParam),
        configFile: baseRoot() ? layoutImBridgeConfigFile(baseRoot()) : null,
        bindings: config.bindings.map((binding) => {
            const target = imBridgeResolveTarget(binding.world, binding.agent);
            return { ...binding, valid: target.ok, reason: target.reason };
        }),
        errors: config.errors,
        pending: entries
            .filter(([, record]) => record.status === 'started')
            .map(([key, record]) => summarizeImBridgeRecord(key, record)),
        recent,
        unmatched: Array.isArray(state.unmatched) ? state.unmatched : [],
        im: imBridgeSummary(),
        lastError: imBridgeLastError || undefined,
    };
}

// ---------- 主 agent 主动消息 / 主人信箱（C 系列） ----------

/** `<root>/data/owner-inbox.json`：已读 + 投递状态（按消息 id）。 */
function ownerInboxStateFile() {
    const root = baseRoot();
    return root ? join(layoutDataDir(root), 'owner-inbox.json') : null;
}

function readOwnerInboxState() {
    try {
        return normalizeOwnerInboxState(readJson(ownerInboxStateFile()));
    }
    catch {
        return normalizeOwnerInboxState(undefined);
    }
}

function writeOwnerInboxState(state) {
    const file = ownerInboxStateFile();
    if (!file)
        return;
    mkdirSync(dirname(file), { recursive: true });
    writeFileAtomic(file, JSON.stringify(normalizeOwnerInboxState(state), null, 2) + '\n');
}

/** GET /owner-inbox 的 payload：主 agent 的主动消息 + 已读 + 投递状态（新的在前）。 */
function buildOwnerInboxPayload(worldParam) {
    const root = baseRoot();
    const worlds = root ? listWorlds() : [];
    const world = typeof worldParam === 'string' && worlds.includes(worldParam) ? worldParam : (worlds[0] || '');
    const proactive = normalizeProactive(loadSettings().proactive);
    if (!root || !world)
        return { ok: false, error: 'CONFIG_REQUIRED', world: '', agent: null, messages: [], unread: 0, today: 0, proactive };
    const agent = primaryAgentOfWorld(world) || null;
    const messages = agent ? readOwnerMessages(root, world, agent, new Date(), 6) : [];
    const state = readOwnerInboxState();
    const list = inboxView(messages, state);
    const today = localDay();
    let config = { bindings: [] };
    try { config = readImBridgeConfig(); } catch { /* 读不到就当没绑定 */ }
    return {
        ok: true, world, agent, messages: list,
        unread: list.filter((m) => !m.read).length,
        today: list.filter((m) => localDay(new Date(m.at)) === today).length,
        proactive,
        im: { available: Boolean(imBridgeAttached), boundChats: agent ? ownerChatTargets(config, world, agent).length : 0 },
    };
}

/** 把消息标为已读（只动 data/owner-inbox.json，不改 outbox 原文）。 */
function markOwnerInboxRead(body) {
    const state = readOwnerInboxState();
    const payload = buildOwnerInboxPayload(body?.world);
    const known = new Set((payload.messages || []).map((m) => m.id));
    const ids = Array.isArray(body?.ids) ? body.ids.map(String) : [];
    if (body?.action === 'readAll') {
        for (const id of known)
            state.read[id] = true;
    }
    else {
        for (const id of ids) {
            if (known.has(id))
                state.read[id] = true;
        }
    }
    writeOwnerInboxState(state);
    return payload;
}

/**
 * 投递主 agent 的主动消息到主人绑定的私聊（QQ / 飞书）。
 * 由 initImBridge 里的定时器每 5 秒调一次；幂等 operationId；失败最多重试 3 次。
 */
async function deliverOwnerMessages() {
    if (!imBridgeAttached || !baseRoot())
        return;
    const im = ctxRefForLog?.get?.('im');
    if (!im || typeof im.send !== 'function')
        return;
    const state = readOwnerInboxState();
    let dirty = false;
    for (const world of listWorlds()) {
        const agent = primaryAgentOfWorld(world);
        if (!agent)
            continue;
        let config;
        try { config = readImBridgeConfig(); } catch { continue; }
        const targets = ownerChatTargets(config, world, agent);
        if (!targets.length)
            continue;
        const messages = readOwnerMessages(baseRoot(), world, agent, new Date(), 1);
        for (const msg of messages) {
            if (!msg.id || typeof msg.text !== 'string')
                continue;
            const record = state.delivery[msg.id];
            if (record && (record.status === 'sent' || (record.attempts || 0) >= 3))
                continue;
            let ok = true;
            let lastError = '';
            for (const chatKey of targets) {
                try {
                    const result = await im.send(chatKey, msg.text, { operationId: `owner-msg:${msg.id}` });
                    if (result?.status !== 'confirmed') {
                        ok = false;
                        lastError = String(result?.error || result?.status || 'unknown');
                    }
                }
                catch (error) {
                    ok = false;
                    lastError = String(error?.message || error);
                }
            }
            state.delivery[msg.id] = {
                status: ok ? 'sent' : 'failed',
                at: new Date().toISOString(),
                chatKey: targets[0],
                attempts: (record?.attempts || 0) + 1,
                ...(lastError ? { error: lastError } : {}),
            };
            dirty = true;
            writeOwnerInboxState(state);
        }
    }
    if (dirty)
        writeOwnerInboxState(state);
}

/**
 * 一键配置：把当前世界的对外通道接到已建好的机器人。
 *
 * 用户只需要先建好机器人，然后在控制台点一下：
 *   1. 找到启用的 connector bot；access.users 收紧成 bot.owner（只有主人能进）、chats 清空（聊天不限但受 users 门）；
 *      去掉官方 dispatch（否则消息会走分派会话，不到主 agent）；
 *   2. 打开桥的总开关，并设 autoBind = { world, agent: 该世界 primaryAgent }；
 *   3. 主人之后从机器人私聊说第一句话时，imBridge 自动为那个 chat 建一条绑定（users=[sender]）并照常回信。
 *      群聊不自动绑定（避免不小心把整个群接进来）。
 *
 * 返回 `{ status, body }`；失败时把原因说成人能看懂的话（UI 直接显示 message）。
 */
async function imBridgeAutoConfigure(targetWorld) {
    if (!imBridgeAttached)
        return { status: 409, body: { error: 'IM_UNAVAILABLE', message: '没有挂上 im 服务：先安装并启用 @deepseek-ai/dsh-im-bundle，然后重启 DSH。' } };
    const worlds = listWorlds();
    const world = typeof targetWorld === 'string' && targetWorld ? targetWorld : (worlds.length === 1 ? worlds[0] : '');
    if (!world || !worlds.includes(world))
        return { status: 400, body: { error: 'BAD_WORLD', message: '要指定一个存在的世界。' } };
    const agent = primaryAgentOfWorld(world);
    if (!agent)
        return { status: 409, body: { error: 'NO_PRIMARY_AGENT', message: `世界「${world}」的 settings.json 还没有 primaryAgent；先在创世/设置里定好主 agent。` } };
    const agents = listAgents(world);
    if (!agents.some((item) => item.id === agent))
        return { status: 409, body: { error: 'NO_PRIMARY_AGENT', message: `primaryAgent「${agent}」不在世界「${world}」的角色里。` } };
    const connector = ctxRefForLog?.get?.('imConnector');
    if (!connector || typeof connector.list !== 'function' || typeof connector.update !== 'function')
        return { status: 409, body: { error: 'IM_UNAVAILABLE', message: '官方 IM 接入服务（imConnector）没挂上。' } };
    const bots = (connector.list() || []).filter((bot) => bot && bot.enabled !== false);
    if (!bots.length)
        return { status: 409, body: { error: 'NO_BOT', message: '还没建机器人：先去左侧「机器人」页建一个，再回来点「一键配置」。' } };

    const results = [];
    for (const bot of bots) {
        const owner = typeof bot.owner === 'string' && bot.owner.trim() ? bot.owner.trim() : '';
        const oldUsers = Array.isArray(bot.access?.users) ? bot.access.users.filter(Boolean) : [];
        // 有 owner（扫码创建会记）→ 一键就只放 owner；没有 owner（手工凭据建的）→ 沿用原来已填 users，空了就让它去机器人页填。
        const users = owner ? [owner] : [...new Set(oldUsers)];
        if (!users.length) {
            results.push({ id: bot.id, label: bot.label || bot.id, ok: false, error: 'NO_OWNER',
                message: '这条机器人没有 owner，也没有 users 白名单；在「机器人」页把 access.users 填上你自己的 id 再试。' });
            continue;
        }
        const access = { ...(bot.access || {}), chats: [], users, writable: true };
        delete access.dispatch;
        try {
            await connector.update(bot.id, { access });
            results.push({ id: bot.id, label: bot.label || bot.id, owner: owner || null, users, ok: true });
        }
        catch (error) {
            results.push({ id: bot.id, label: bot.label || bot.id, ok: false, error: String(error?.message || error) });
        }
    }
    const configured = results.filter((item) => item.ok);
    if (!configured.length) {
        return { status: 409, body: { error: 'AUTO_CONFIGURE_FAILED', message: results.map((item) => item.message || item.error).filter(Boolean).join('；') || '一个机器人都没配置成功。', bots: results } };
    }

    const config = normalizeImBridgeConfig(readImBridgeConfigRaw());
    config.enabled = true;
    config.autoBind = { world, agent };
    // 换世界：只把**自动绑定**（auto:true）的私聊一并挪到新目标；手工 bind 的绑定保持原样。
    const moved = retargetAutoBindings(config, world, agent);
    try {
        writeFileAtomic(layoutImBridgeConfigFile(baseRoot()), JSON.stringify(serializeImBridgeConfig(config), null, 2) + '\n');
    }
    catch (error) {
        return { status: 500, body: { error: 'WRITE_FAILED', message: String(error?.message || error), bots: results } };
    }
    const names = configured.map((item) => item.label || item.id).join('、');
    return {
        status: 200,
        body: {
            ok: true, world, agent,
            bots: results,
            autoBind: config.autoBind,
            moved,
            message: `一键配置好了：机器人「${names}」的 access 已只在主人（users 白名单）放行，官方 dispatch 已去掉，桥已打开。`
                + (moved.length ? `之前自动绑定的 ${moved.length} 个私聊也已改指 ${world} / ${agent}。` : '')
                + `现在去飞书/QQ 给机器人发一条私聊消息——第一句会自动绑定到 ${world} 的主 agent「${agent}」。`,
        },
    };
}

/** 在 apply() 里调一次：等 `im` 服务出现再挂 waterfall 监听；没装 bundle 时什么都不做。 */
function initImBridge(ctx) {
    try {
        if (typeof ctx.inject !== 'function')
            return;
        ctx.inject(['im'], (scoped) => {
            try {
                const runtime = createImBridgeRuntime({
                    readConfig: readImBridgeConfig,
                    readState: readImBridgeState,
                    writeState: writeImBridgeState,
                    log: (level, text) => {
                        try {
                            const logger = ctx.logger || ctxRefForLog?.logger;
                            if (level === 'warn')
                                logger?.warn?.(text);
                            else
                                logger?.info?.(text);
                        }
                        catch { /* 日志都没有就算了 */ }
                    },
                    resolveTarget: imBridgeResolveTarget,
                    runUserTurn: (world, agent, text, options) => runUserTurn(ctx, world, agent, text, options),
                    snapshotEvents: imBridgeSnapshotEvents,
                    sendReply: imBridgeSendReply,
                    // 一键配置的 autoBind：只让 connector 登记过的 bot 的 owner / 显式 users 白名单进。
                    allowAutoBind: async (event) => {
                        try {
                            const connector = ctx.get?.('imConnector');
                            if (!connector || typeof connector.list !== 'function')
                                return false;
                            const botId = event?.message?.chat?.bot;
                            const sender = String(event?.message?.sender?.id || '');
                            const bot = (connector.list() || []).find((item) => item && item.satoriId === botId);
                            if (!bot || bot.enabled === false || !sender)
                                return false;
                            if (typeof bot.owner === 'string' && bot.owner && bot.owner === sender)
                                return true;
                            return Array.isArray(bot.access?.users) && bot.access.users.includes(sender);
                        }
                        catch {
                            return false;
                        }
                    },
                    onAutoBind: async (binding) => {
                        try {
                            const result = applyImBridgeAction(readImBridgeConfigRaw(), {
                                action: 'bind', chatKey: binding.chatKey, world: binding.world,
                                agent: binding.agent, users: binding.users, auto: binding.auto === true,
                            });
                            if (!result.ok)
                                return false;
                            writeFileAtomic(layoutImBridgeConfigFile(baseRoot()), JSON.stringify(result.config, null, 2) + '\n');
                            return true;
                        }
                        catch {
                            return false;
                        }
                    },
                });
                imBridgeRuntime = runtime;
                imBridgeAttached = true;
                imBridgeLastError = undefined;
                scoped.on('im/message', async (event, next) => {
                    try {
                        const outcome = await runtime.handleMessage(event);
                        if (outcome)
                            return outcome;
                        return await next();
                    }
                    catch (error) {
                        imBridgeLastError = String(error?.message || error);
                        try { ctx.logger?.warn?.(`dsh-zawaluduo: im-bridge 处理消息失败：${imBridgeLastError}`); }
                        catch { /* 没有 logger 也要把它吞掉：再抛会被 im 当成待重试 */ }
                        return { kind: 'handled', by: 'zawaluduo' };
                    }
                });
                // C 系列：每 5 秒看一次 outbox 里还没投递的主 agent 主动消息（不新开回合、不叫模型）。
                try {
                    const timer = setInterval(() => {
                        deliverOwnerMessages().catch((error) => {
                            try { ctx.logger?.warn?.(`dsh-zawaluduo: 主动消息投递失败：${String(error?.message || error)}`); }
                            catch { /* 吞掉 */ }
                        });
                    }, 5000);
                    if (typeof timer.unref === 'function')
                        timer.unref();
                    if (typeof scoped.effect === 'function')
                        scoped.effect(() => () => clearInterval(timer));
                }
                catch { /* 定时器起不来不影响入站回信 */ }
                ctx.logger?.info?.(`dsh-zawaluduo: im-bridge 已挂上（${readImBridgeConfig().bindings.length} 条绑定）`);
            }
            catch (error) {
                imBridgeLastError = String(error?.message || error);
                try { ctx.logger?.warn?.(`dsh-zawaluduo: im-bridge 没挂上：${imBridgeLastError}`); }
                catch { /* ignore */ }
            }
        });
    }
    catch (error) {
        imBridgeLastError = String(error?.message || error);
        try { ctx.logger?.warn?.(`dsh-zawaluduo: im-bridge 注册失败：${imBridgeLastError}`); }
        catch { /* ignore */ }
    }
}

export function apply(ctx) {
    ctxRefForLog = ctx;
    try { migratePrimaryAgents(ctx); }
    catch { /* 迁移失败只影响外部通道可用性，不影响插件加载 */ }
    // 跟踪会话运行状态，给控制台的启停按钮用
    try {
        ctx.on?.('session/event', (session, event) => {
            const id = session && session.id;
            if (!id || !event)
                return;
            if (event.type === 'turn/start' || event.type === 'step/start')
                trackState(id, 'running');
            else if (event.type === 'turn/end' || event.type === 'error') {
                trackState(id, 'idle');
                // T06/T70：这一轮已收尾，回合类型标记不能留给下一轮（日结的窄工具表不许漏出去）。
                clearTurnKind([id]);
            }
        });
    }
    catch { /* 事件不可用就不显示运行中 */ }
    // agent 一建好就补挂身份段；销毁时忘掉，避免同 id 重建时拿不到人设
    try {
        ctx.on?.('agent/created', (payload) => { void attachIdentity(ctx, payload && payload.agent); });
        ctx.on?.('agent/disposed', (payload) => {
            forgetIdentity(payload && payload.agent);
            clearTurnKind([payload && payload.agent && payload.agent.id]);
        });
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
    // T73：旧世界的 shared/room 退场（身份文件→homes、md→lore、图片→album），先备份、幂等。
    try {
        ctx.effect(() => {
            for (const world of listWorlds()) {
                try {
                    const report = migrateWorldRoom(world);
                    if (report && report.changed) {
                        ctx.logger?.info?.(`dsh-zawaluduo: 房间迁移 ${world} —— 搬 ${report.moved.length}、去重 ${report.deduped.length}、待归属 ${report.ambiguous.length}、留下 ${report.leftover.length}`);
                    }
                }
                catch (error) {
                    ctx.logger?.warn?.(`dsh-zawaluduo: 房间迁移 ${world} 失败：${String(error && error.message || error)}`);
                }
            }
        });
    }
    catch { /* 没有 effect 就靠脚本 */ }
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
        // DSH 0.3.0：WebRoute.auth 默认 'required'，整条 prefix 会先被 DSH 挡在门外，/health 不再公开
        // （0.2.2 里它在 handler 里先于 authorizeRequest 放行）。这里把 /health 放回 anonymous，其余仍 required；
        // 非 /health 的请求在 handler 里还会走自己的 authorizeRequest（owner 校验）。
        // 旧版 DSH 没有 auth 字段：带 auth 注册失败就退回不带 auth 的旧写法。
        const routeAuth = (request) => {
            try {
                const pathname = request && request.url ? new URL(request.url).pathname : '';
                return pathname === `${PREFIX}/health` ? 'anonymous' : 'required';
            }
            catch {
                return 'required';
            }
        };
        const route = {
            kind: 'prefix',
            path: PREFIX,
            auth: routeAuth,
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
                    // T57：payload 逻辑已抽到 routes.mjs#buildHealthPayload，便于直接单测；这里只注入依赖并发送。
                    sendJson(res, 200, buildHealthPayload({
                        baseRoot, readJson, layoutDataDir, healthFaults, reconcileAllCities, trashStats: trashSummary,
                    }));
                    return;
                }
                // 除 /health 外一律要 DSH 会话（浏览器 cookie 或 API cookie）
                if (!authorizeRequest(ctx, req, res))
                    return;
                // IM 中转桥：查状态 / 管理绑定（和别的控制台路由一样，cookie 才进得来）。
                if (path === '/im-bridge' && method === 'GET') {
                    sendJson(res, 200, buildImBridgeStatus(world));
                    return;
                }
                if (path === '/im-bridge' && method === 'POST') {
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
                    if (body && body.action === 'auto') {
                        const auto = await imBridgeAutoConfigure(body.world || world || '');
                        sendJson(res, auto.status, auto.body);
                        return;
                    }
                    if (body && body.action === 'bind') {
                        const check = imBridgeResolveTarget(body.world, body.agent);
                        if (!check.ok) {
                            sendJson(res, 409, { error: 'BAD_BINDING', message: `这个 world/agent 不能当对外主 agent：${check.reason}` });
                            return;
                        }
                    }
                    const result = applyImBridgeAction(readImBridgeConfigRaw(), body);
                    if (!result.ok) {
                        sendJson(res, 400, { error: 'BAD_IM_BRIDGE_ACTION', message: result.error });
                        return;
                    }
                    try {
                        writeFileAtomic(layoutImBridgeConfigFile(baseRoot()), JSON.stringify(result.config, null, 2) + '\n');
                    }
                    catch (error) {
                        sendJson(res, 500, { error: 'WRITE_FAILED', message: String(error && error.message || error) });
                        return;
                    }
                    sendJson(res, 200, { ok: true, config: result.config });
                    return;
                }
                // C 系列：主人信箱（主 agent 主动消息）与主动消息频率设置。
                if (path === '/owner-inbox' && method === 'GET') {
                    sendJson(res, 200, buildOwnerInboxPayload(world));
                    return;
                }
                if (path === '/owner-inbox' && method === 'POST') {
                    let body;
                    try {
                        body = await readBody(req);
                    }
                    catch {
                        sendJson(res, 400, { error: 'BAD_JSON' });
                        return;
                    }
                    sendJson(res, 200, markOwnerInboxRead(body));
                    return;
                }
                if (path === '/proactive' && method === 'GET') {
                    sendJson(res, 200, { ok: true, proactive: normalizeProactive(loadSettings().proactive) });
                    return;
                }
                if (path === '/proactive' && method === 'POST') {
                    let body;
                    try {
                        body = await readBody(req);
                    }
                    catch {
                        sendJson(res, 400, { error: 'BAD_JSON' });
                        return;
                    }
                    const current = normalizeProactive(loadSettings().proactive);
                    const next = normalizeProactive({ ...current, ...(body && typeof body === 'object' ? body : {}) });
                    try {
                        saveSettings({ proactive: next });
                    }
                    catch (error) {
                        sendJson(res, 500, { error: 'WRITE_FAILED', message: String(error?.message || error) });
                        return;
                    }
                    sendJson(res, 200, { ok: true, proactive: next });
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
                    // T57：校验/建目录抽到 routes.mjs#applyBrowseMkdir。
                    const result = applyBrowseMkdir({ body, join, resolve, mkdirSync });
                    sendJson(res, result.status, result.body);
                    return;
                }
                if (path === '/browse' && method === 'GET') {
                    const result = buildBrowseResponse({
                        requestedPath: url.searchParams.get('path'), loadRootConfig, homedir, homeDir,
                        includeHidden: url.searchParams.get('hidden') === '1',
                        resolve, readdirSync, existsSync, dirname,
                    });
                    sendJson(res, result.status, result.body);
                    return;
                }
                if (path === '/models' && method === 'GET') {
                    const llm = ctx.get('llm');
                    // T57：目录聚合抽到 routes.mjs#buildModelsPayload；llm/配置注入，失败仍回空目录。
                    sendJson(res, 200, await buildModelsPayload({ llm, loadRootConfig }));
                    return;
                }
                if (path === '/config' && method === 'GET') {
                    const config = loadRootConfig();
                    // T57：payload 抽到 routes.mjs#buildConfigPayload；不泄露白名单以外的字段。
                    sendJson(res, 200, buildConfigPayload({ config, homeDir }));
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
                    // T57：校验/落盘抽到 routes.mjs#applyRootConfig（依赖注入）。
                    const result = applyRootConfig({ body, resolve, mkdirSync, loadRootConfig, saveRootConfig });
                    sendJson(res, result.status, result.body);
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
                    // T57：校验/保存抽到 routes.mjs#applyConfigModel（saveRootConfig 注入）。
                    const result = applyConfigModel({ config, body, saveRootConfig });
                    sendJson(res, result.status, result.body);
                    return;
                }
                if (path === '/clock' && method === 'GET') {
                    const result = buildClockGetResponse({
                        loadSettings, localDay, readSpend, readUsage, nextClockAt, unknownPricedModels, tokenGate, resolveModelSelection,
                        readUsageHistory,
                    });
                    sendJson(res, result.status, result.body);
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
                    const result = applyClockPost({
                        body, timePattern: CLOCK_TIME, loadSettings, saveSettings, auditGenesis, budgetAudit,
                        readJsonSafe, settingsFile, writeFileAtomic, ctx, worldQuery: url.searchParams.get('world') || null,
                    });
                    sendJson(res, result.status, result.body);
                    return;
                }

                if (path === '/clock/run' && method === 'POST') {
                    // T57：审计+开钟+状态码抽到 routes.mjs#handleClockRun。
                    const result = await handleClockRun({ world: url.searchParams.get('world') || null, auditGenesis, ctx, runClock });
                    sendJson(res, result.status, result.body);
                    return;
                }
                // T2.9：会话健康。只报告、不自动修——该人工处理的那几个要看得见。
                if (path === '/session-health' && method === 'GET') {
                    const result = await buildSessionHealthResponse({
                        requestedWorld: url.searchParams.get('world'), world, baseRoot, listWorlds, validId, loadSettings, sessionHealthReport, ctx,
                    });
                    sendJson(res, result.status, result.body);
                    return;
                }
                if (path === '/session-health' && method === 'POST') {
                    let body;
                    try {
                        body = await readBody(req);
                    }
                    catch {
                        sendJson(res, 400, { error: 'BAD_JSON' });
                        return;
                    }
                    const result = applySessionHealthPost({ body, saveSettings, loadSettings });
                    sendJson(res, result.status, result.body);
                    return;
                }
                // T2.8：审计。创世动作（建删世界/角色、改额度、手动开钟…）都在这里。
                if (path === '/audit' && method === 'GET') {
                    // T57：日校验/选日/创世过滤抽到 routes.mjs#buildAuditResponse。
                    const result = buildAuditResponse({
                        wanted: url.searchParams.get('day'), baseRoot, auditDays, readAudit, needsAudit, localDay,
                    });
                    sendJson(res, result.status, result.body);
                    return;
                }
                // 检查点：一天的事实摘要 + 她当天写的日记（T2.3）
                if (path === '/checkpoint' && method === 'GET') {
                    // T57：校验/选日/读取抽到 routes.mjs#buildCheckpointResponse。
                    const result = buildCheckpointResponse({
                        wantedWorld: url.searchParams.get('world'), wantedDay: url.searchParams.get('day'),
                        baseRoot, listWorlds, validId, worldDir, checkpointDays, dayPattern: CHRONICLE_DAY, readDayCheckpoint,
                    });
                    sendJson(res, result.status, result.body);
                    return;
                }
                // T3：她现在会看到什么「时间」。诊断用——不调模型，不花钱，
                // 所以「雾的措辞对不对」可以在 VM 上直接 curl 出来看，不用真跑一回合。
                if (path === '/time' && method === 'GET') {
                    // T57：响应逻辑抽到 routes.mjs#buildTimeResponse；这里只注入依赖并发送。
                    const result = buildTimeResponse({
                        params: url.searchParams, baseRoot, listWorlds, validId, listAgents, timeBlockFor, readSeen,
                    });
                    sendJson(res, result.status, result.body);
                    return;
                }
                // 名册：一天里每一拍谁上了、谁没上、为什么。控制台「运行」分区用。
                if (path === '/roster' && method === 'GET') {
                    const result = buildRosterRouteResponse({
                        wantedDay: url.searchParams.get('day'), wantedWorld: url.searchParams.get('world'), localDay, baseRoot,
                        buildRosterView, listWorlds, loadLegacySlots, loadSchedule, plannedBeats,
                    });
                    sendJson(res, result.status, result.body);
                    return;
                }
                if (path === '/schedule' && method === 'GET') {
                    // T57：节奏读盘/聚合成响应抽到 routes.mjs#buildScheduleResponse。
                    sendJson(res, 200, buildScheduleResponse({ loadSchedule, localDay, slotRuns, readSpend, nextClockAt }));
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
                    const result = applySchedulePost({ body, timePattern: CLOCK_TIME, readJsonSafe, settingsFile, writeFileSync, saveSchedule });
                    sendJson(res, result.status, result.body);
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
                    const handled = await handleScheduleRun({ body, validId, runSlot, ctx });
                    sendJson(res, handled.status, handled.body);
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
                    const result = await handleAgentSay({ baseRoot, body, validId, runUserTurn, ctx });
                    sendJson(res, result.status, result.body);
                    return;
                }
                if (path === '/agent-world' && method === 'GET') {
                    // T57：聚合逻辑抽到 routes.mjs#buildAgentWorldResponse。
                    const result = buildAgentWorldResponse({
                        params: url.searchParams, validId, agentDir, readJsonSafe, layoutTurnFile, baseRoot, worldPath, join,
                    });
                    sendJson(res, result.status, result.body);
                    return;
                }
                if (path === '/map' && method === 'GET') {
                    const result = buildMapGetResponse({ world, validId, readJsonSafe, worldPath });
                    sendJson(res, result.status, result.body);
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
                    // T57：地点/道路校验 + 自动补路 + 写盘抽到 routes.mjs#applyMapPost。
                    const result = applyMapPost({ world, body, validId, autoRoads, writeFileSync, worldPath });
                    sendJson(res, result.status, result.body);
                    return;
                }
                if (path === '/economy' && method === 'GET') {
                    // T16 / D-50：经济参数的唯一真相是 `<world>/settings.json` 的 `economy` 段，
                    // 货架（`shops.json`）只剩库存与商品目录。这里把生效值、货架、预览、城主钱包
                    // 一起返回，控制台不需要自己算（算错了主人会照着错的数配经济）。
                    // T57：世界校验/迁移/解析/货架/预览/城主钱包聚合抽到 routes.mjs#buildEconomyResponse。
                    const result = buildEconomyResponse({
                        requestedWorld: url.searchParams.get('world'), baseRoot, validId, layoutWorldDir,
                        migrateEconomyShape, resolveEconomy, readJsonSafe, layoutWorldFile, economyPreview, ensureCity, reconcileCity,
                    });
                    sendJson(res, result.status, result.body);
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
                    const result = applyEconomyPost({
                        body, world, baseRoot, validId, layoutWorldDir, migrateEconomyShape, updateEconomy, updateShops, resolveEconomy, readJsonSafe, layoutWorldFile, economyPreview,
                    });
                    sendJson(res, result.status, result.body);
                    return;
                }

                if (path === '/settings/memory' && method === 'GET') {
                    const result = buildMemorySettingsResponse({ loadSettings, memoryConfig });
                    sendJson(res, result.status, result.body);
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
                    const result = applyMemorySettingsPost({ body, readJson, settingsFile, saveSettings, loadSettings, memoryConfig });
                    sendJson(res, result.status, result.body);
                    return;
                }
                // ---------- T32：观察者（D-62） ----------
                //
                // 观察者是**另一个会话、另一个预设、另一个钱包**：不挂在 homes/ 下、
                // 不进角色列表、不被钟唤醒、不进抄本、不进网关。它只有一个只读工具集。
                if (path === '/watch' && method === 'GET') {
                    const result = buildWatchResponse({
                        baseRoot, layoutWatchDir, layoutDataDir, join, readJsonSafe, stepCost, resolveModelSelection, chronicleDays, world,
                    });
                    sendJson(res, result.status, result.body);
                    return;
                }
                if (path === '/watch' && method === 'POST') {
                    const result = await handleWatchPost({
                        baseRoot, layoutWatchDir, join, readJsonSafe, mkdirSync, createAgentSession, recordFault, writeFileAtomic, ctx,
                    });
                    sendJson(res, result.status, result.body);
                    return;
                }
                if (path === '/watch/wake' && method === 'POST') {
                    // 手动叫醒观察者（T33 的编年史也走这条路，只是由定时器触发）。
                    let body = {};
                    try {
                        body = await readBody(req);
                    }
                    catch { /* 空 body 用默认提示词 */ }
                    const result = await handleWatchWake({
                        body, baseRoot, layoutWatchDir, join, readJsonSafe, localDay, wakeAgent, ctx, recordFault,
                    });
                    sendJson(res, result.status, result.body);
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
                    const result = await handleAgentWake({
                        // 控制台点「唤醒」是主人手动触发；原先漏传 isManual，route 直接 ReferenceError → INTERNAL。
                        body, baseRoot, validId, agentDir, layoutHomeFile, readJson, sessionStatus, ctx, wakeAgent, WAKE_TEXT, isManual: true,
                    });
                    sendJson(res, result.status, result.body);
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
                    const result = handlePersona({
                        method, body, world, agent, validId, agentDir, existsSync, layoutHomeFile, baseRoot, readJson,
                        readPersonaFields, PERSONA_LAYERS, renderPersonaFields, savePersonaFields, writeFileSync,
                    });
                    sendJson(res, result.status, result.body);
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
                    // T57：校验/写盘/切会话抽到 routes.mjs#applyAgentModel。
                    const result = await applyAgentModel({
                        body, baseRoot, validId, agentDir, layoutHomeFile, existsSync, readJson, writeFileSync, sessionStatus, ctx,
                    });
                    sendJson(res, result.status, result.body);
                    return;
                }
                if (path === '/world-start' && method === 'POST') {
                    let body = {};
                    try {
                        body = await readBody(req);
                    }
                    catch { /* 空 body 也能用 query */ }
                    const result = await handleWorldStart({
                        body, world, validId, startServicesLocked, ctx, listAgents, agentDir, readJson, layoutHomeFile, baseRoot,
                        layoutWorkspaceDir, sessionStatus, createAgentSession, writeFileSync, wakeAgent, WAKE_START_TEXT, setWorldState,
                    });
                    sendJson(res, result.status, result.body);
                    return;
                }

                if (path === '/world-stop' && method === 'POST') {
                    let stopBody = {};
                    try {
                        stopBody = await readBody(req);
                    }
                    catch { /* 空 body 也能用 query */ }
                    const result = await handleWorldStop({
                        stopBody, world, validId, stopServicesLocked, ctx, listAgents, agentDir, readJson, layoutHomeFile, baseRoot, sessionStatus, trackState, setWorldState,
                    });
                    sendJson(res, result.status, result.body);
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
                    const result = await handleServiceToggle({
                        path, body, world, baseRoot, validId, detectServices, worldOps, startService, stopService,
                    });
                    sendJson(res, result.status, result.body);
                    return;
                }
                if (path === '/agent' && method === 'DELETE') {
                    const result = await applyAgentDelete({
                        world, agent, confirm: url.searchParams.get('confirm'), validId, removeAgentData, auditGenesis, ctx,
                        primaryAgent: primaryAgentOfWorld(world),
                    });
                    sendJson(res, result.status, result.body);
                    return;
                }
                if (path === '/agent-stop' && method === 'POST') {
                    let stopBody = {};
                    try {
                        stopBody = await readBody(req);
                    }
                    catch { /* 空 body 也能用 query */ }
                    const result = await handleAgentStop({
                        stopBody, world, agent, validId, agentDir, layoutHomeFile, baseRoot, readJson, sessionStatus, ctx, trackState,
                    });
                    sendJson(res, result.status, result.body);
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
                    const result = await handleAgentSession({
                        body, baseRoot, validId, agentDir, existsSync, layoutHomeFile, readJson, sessionStatus, ctx, wakeAgent, WAKE_TEXT,
                        layoutWorkspaceDir, world, agent, createAgentSession, writeFileSync,
                    });
                    sendJson(res, result.status, result.body);
                    return;
                }

                // T74：按人零花（GET 看当前值 / POST 设单独零花、清回默认、一次性发放）。
                if (path === '/agent-allowance' && method === 'GET') {
                    const result = buildAgentAllowanceResponse({
                        world, agent, validId, agentDir, existsSync, layoutHomeFile, baseRoot, readJson, resolveEconomy, worldDir,
                    });
                    sendJson(res, result.status, result.body);
                    return;
                }
                if (path === '/agent-allowance' && method === 'POST') {
                    let body;
                    try {
                        body = await readBody(req);
                    }
                    catch {
                        sendJson(res, 400, { error: 'BAD_JSON' });
                        return;
                    }
                    const result = applyAgentAllowancePost({
                        world: String(body?.world ?? world ?? ''), agent: String(body?.agent ?? agent ?? ''), body,
                        validId, agentDir, existsSync, layoutHomeFile, baseRoot, readJson, writeFileSync,
                        resolveEconomy, worldDir, grantAllowance, auditGenesis, ctx,
                    });
                    sendJson(res, result.status, result.body);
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
                    const result = await handleAgentCreate({
                        body, baseRoot, validId, createAgentLayout, readJson, join, createAgentSession, ctx, recordFault, wakeAgent, WAKE_TEXT,
                        writeFileSync, auditGenesis, savePersonaFields,
                    });
                    sendJson(res, result.status, result.body);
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
                    const result = await handleWorldCreate({
                        body, baseRoot, validId, worldDir, existsSync, layoutWorldMetaFile, join, mkdirSync, writeFileSync,
                        ensureCityLord, ensureWorldRules, createAgentLayout, worldPath, readJsonSafe, writeFileAtomic, ctx,
                        createAgentSession, wakeAgent, WAKE_TEXT, readJson, auditGenesis, savePersonaFields,
                    });
                    sendJson(res, result.status, result.body);
                    return;
                }

                if (path === '/worlds' && method === 'GET') {
                    // 世界列表只回元信息 + 成员数；服务是运行层的事，不在这里查
                    sendJson(res, 200, buildWorldsResponse({ baseRoot, listWorlds, worldMeta, listAgents }));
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
                if (path === '/world' && method === 'POST') {
                    let body;
                    try {
                        body = await readBody(req);
                    }
                    catch {
                        sendJson(res, 400, { error: 'BAD_JSON' });
                        return;
                    }
                    // T72：世界设定分层表单（shared/world.json → world.md）；没有 fields 时走原来的主 agent 保存。
                    if (body && body.fields !== undefined) {
                        const result = applyWorldFieldsPost({
                            world, body, saveWorldFields, auditGenesis, ctx,
                        });
                        sendJson(res, result.status, result.body);
                        return;
                    }
                    const result = applyPrimaryAgentPost({
                        world, body, listAgents, readJsonSafe, worldPath, writeFileAtomic, auditGenesis, ctx,
                    });
                    if (result.status === 200 && result.body.changed) {
                        // 主 agent 换了：IM 桥的 autoBind 与 auto:true 绑定一起改指新主 agent（手工绑定不动）。
                        try {
                            const config = normalizeImBridgeConfig(readImBridgeConfigRaw());
                            config.autoBind = { world, agent: result.body.primaryAgent };
                            const moved = retargetAutoBindings(config, world, result.body.primaryAgent);
                            writeFileAtomic(layoutImBridgeConfigFile(baseRoot()), JSON.stringify(serializeImBridgeConfig(config), null, 2) + '\n');
                            result.body.imBridge = { autoBind: config.autoBind, moved };
                        }
                        catch { /* IM 桥配置不存在/写不进，不影响主 agent 保存 */ }
                    }
                    sendJson(res, result.status, result.body);
                    return;
                }
                if (path === '/world' && method === 'GET') {
                    // 世界层只回世界内容：元信息、成员、设定、主文件。
                    // 服务走 /services，相册走 /album，模型走 /config。
                    // T57：世界总览聚合抽到 routes.mjs#buildWorldResponse。
                    sendJson(res, 200, buildWorldResponse({
                        world, listAgents, worldFileList, placesForOverview, readJsonSafe, worldPath, worldMeta, worldDocInfo,
                        primaryAgent: primaryAgentOfWorld(world),
                        worldFields: readWorldFields(world), worldPreview: worldPreviewText(world),
                    }));
                    return;
                }
                if (path === '/services' && method === 'GET') {
                    const result = await buildServicesResponse({ world, serviceStates });
                    sendJson(res, result.status, result.body);
                    return;
                }
                if (path === '/album' && method === 'GET') {
                    const result = buildAlbumResponse({ scopeParam: url.searchParams.get('scope'), agent, validId, world, photoList });
                    sendJson(res, result.status, result.body);
                    return;
                }
                if (path === '/chronicle' && method === 'GET') {
                    const result = buildChronicleResponse({
                        world, wantedDay: url.searchParams.get('day'), dayPattern: CHRONICLE_DAY,
                        chronicleDays, readChronicle, parseEntries, readState, baseRoot,
                    });
                    sendJson(res, result.status, result.body);
                    return;
                }
                if (path === '/chronicle' && method === 'POST') {
                    const result = buildChroniclePostResponse();
                    sendJson(res, result.status, result.body);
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
                    const handled = await handleChronicleRun({ body, world, validId, runChronicle, ctx, recordFault, baseRoot });
                    sendJson(res, handled.status, handled.body);
                    return;
                }
                if (path === '/chronicle/ref' && method === 'GET') {
                    const result = buildChronicleRefResponse({ ref: url.searchParams.get('ref') ?? '', baseRoot, world, readByRef });
                    sendJson(res, result.status, result.body);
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
                    const result = applyChroniclePromote({
                        body, world, validId, dayPattern: CHRONICLE_DAY, isValidTopic, readChronicle, extractEntry,
                        lorePath, promotionBlock, layoutSharedFile, baseRoot, readTextSafe, alreadyPromoted,
                        mkdirSync, dirname, writeFileAtomic, auditGenesis, ctx,
                    });
                    sendJson(res, result.status, result.body);
                    return;
                }
                if (path === '/agent' && method === 'GET') {
                    const result = await buildAgentDetailResponse({
                        world, agent, validId, agentDir, readJson, join, sessionStatus, ctx,
                        photoList, listAgentFiles, readPosts, listDiary,
                    });
                    sendJson(res, result.status, result.body);
                    return;
                }
                // 轻量轮询用：只回会话状态和 agent.json，不读日记/说说/相册
                if (path === '/agent-status' && method === 'GET') {
                    // T57：元信息/会话聚合抽到 routes.mjs#buildAgentStatusResponse。
                    const result = await buildAgentStatusResponse({ world, agent, validId, agentDir, readJson, join, sessionStatus, ctx });
                    sendJson(res, result.status, result.body);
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
                    const result = await buildPromptResponse({
                        world, agent, validId, agentDir, existsSync, layoutHomeFile, baseRoot, join, readJson, renderIdentity, readTextSafe,
                        identityErrors, ctx, installIdentitySection, renderPromptText, IDENTITY_VARIABLE,
                    });
                    sendJson(res, result.status, result.body);
                    return;
                }
                // T4.1 诊断：把「行动钟这一轮会收到什么」原样打出来。
                // 不调模型、不花钱，所以「你上一轮」有没有带上，curl 一下就知道。

                if (path === '/prompt/turn' && method === 'GET') {
                    const result = buildPromptTurnResponse({
                        requestedWorld: url.searchParams.get('world'), requestedAgent: url.searchParams.get('agent'),
                        requestedSlot: url.searchParams.get('slot'), world, listWorlds, validId, listAgents,
                        timePattern: CLOCK_TIME, readJsonSafe, worldPath, localDay, turnPrompt,
                    });
                    sendJson(res, result.status, result.body);
                    return;
                }
                if (path === '/file' && method === 'GET') {
                    const result = buildFileGetResponse({
                        world, scope, agent, relPath: url.searchParams.get('path'),
                        scopeRoot, isHiddenPath, safeJoin, resolve, existsSync, isNewLorePath, readText,
                    });
                    sendJson(res, result.status, result.body);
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
                    const result = applyFilePut({
                        world, scope, agent, relPath, body, scopeRoot, isHiddenPath, safeJoin, resolve,
                        existsSync, isNewLorePath, mkdirSync, dirname, writeText,
                    });
                    sendJson(res, result.status, result.body);
                    return;
                }
                if (path === '/diary' && method === 'GET') {
                    const result = buildDiaryResponse({ date: url.searchParams.get('date') ?? '', agent, validId, readDiary, world });
                    sendJson(res, result.status, result.body);
                    return;
                }
                if (path === '/photo' && method === 'GET') {
                    invokePhotoGet({ req, res, world, scope, agent, filePath: url.searchParams.get('path') ?? '', servePhoto });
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
                    const result = applyPostCreate({ agent, body, validId, appendPost, readPosts, world });
                    sendJson(res, result.status, result.body);
                    return;
                }
                if (path.startsWith('/posts/') && method === 'DELETE') {
                    const index = Number(path.slice('/posts/'.length));
                    const result = applyPostDelete({ agent, index, validId, deletePost, readPosts, world });
                    sendJson(res, result.status, result.body);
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
        };
        try {
            injected.webServer.register(route);
        }
        catch (error) {
            // 旧版 DSH 的 WebRoute 没有 auth 字段：带 auth 注册失败就退回旧写法。
            delete route.auth;
            injected.webServer.register(route);
        }
        ctx.logger?.info?.(`dsh-zawaluduo: serving ${PREFIX} from ${baseRoot()}`);
    });
    // 可选：IM 中转桥。没有装 @deepseek-ai/dsh-im-bundle（没有 im 服务）时 inject 永远不回调，其他功能照常。
    initImBridge(ctx);
}
