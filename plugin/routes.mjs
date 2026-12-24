/**
 * 控制台路由清单（T57 的第 2 步起步）。
 *
 * 现状边界：本文件先收口「有哪些路径」这一层契约，供 route-probe 与单测对账；
 * handler 仍内联在 plugin/index.js（routes.mjs 尚未承担 handler 映射，T57 仍为部分完成）。
 * 新增路由时必须同时登记这里与 scripts/route-probe.mjs，否则静态对账会失败。
 */
import { join } from 'node:path';
import { primaryAgentChoice } from './lib/primary.mjs';
import { normalizeOwner } from './lib/owner.mjs';
import { WORLD_LAYERS } from './lib/world-fields.mjs';

export const ROUTE_PREFIX = '/dsh-zawaluduo';

/** 不需要 DSH 会话 cookie 的唯一路由（/health 只报活，不含路径或身份）。 */
export const PUBLIC_ROUTES = Object.freeze(['/health']);

/** 当前 plugin/index.js 声明的全部路径（52 条；与 route-probe.staticCheck().declared 对账）。 */
export const ROUTE_PATHS = Object.freeze([
    '/agent', '/agent-allowance', '/agent-model', '/agent-say', '/agent-session', '/agent-status', '/agent-stop',
    '/agent-wake', '/agent-world', '/agents', '/album', '/audit', '/browse', '/browse/mkdir',
    '/checkpoint', '/chronicle', '/chronicle/promote', '/chronicle/ref', '/chronicle/run',
    '/clock', '/clock/run', '/config', '/config/model', '/diary', '/economy', '/file', '/health',
    '/im-bridge', '/map', '/models', '/owner-inbox', '/persona', '/photo', '/posts', '/proactive', '/prompt', '/prompt/turn', '/roster',
    '/schedule', '/schedule/run', '/service-start', '/service-stop', '/services', '/session-health',
    '/settings/memory', '/time', '/watch', '/watch/wake', '/world', '/world-start', '/world-stop',
    '/worlds',
]);

const ROUTE_SET = new Set(ROUTE_PATHS);

/**
 * 每条路径的 HTTP 方法（T57 第二步：路由契约从「路径」扩到「路径+方法」）。
 * `'*'` 表示该 handler 不检查 method（当前只有 /health）。handler 仍内联，故这里只是声明，不是可执行映射。
 */
export const ROUTE_METHODS = Object.freeze({
    '/agent': ['DELETE', 'GET'],
    '/agent-allowance': ['GET', 'POST'],
    '/agent-model': ['POST'],
    '/agent-say': ['POST'],
    '/agent-session': ['POST'],
    '/agent-status': ['GET'],
    '/agent-stop': ['POST'],
    '/agent-wake': ['POST'],
    '/agent-world': ['GET'],
    '/agents': ['POST'],
    '/album': ['GET'],
    '/audit': ['GET'],
    '/browse': ['GET'],
    '/browse/mkdir': ['POST'],
    '/checkpoint': ['GET'],
    '/chronicle': ['GET', 'POST'],
    '/chronicle/promote': ['POST'],
    '/chronicle/ref': ['GET'],
    '/chronicle/run': ['POST'],
    '/clock': ['GET', 'POST'],
    '/clock/run': ['POST'],
    '/config': ['GET', 'POST'],
    '/config/model': ['POST'],
    '/diary': ['GET'],
    '/economy': ['GET', 'POST'],
    '/file': ['GET', 'PUT'],
    '/health': ['*'],
    '/im-bridge': ['GET', 'POST'],
    '/map': ['GET', 'POST'],
    '/models': ['GET'],
    '/owner-inbox': ['GET', 'POST'],
    '/persona': ['GET', 'POST'],
    '/photo': ['GET'],
    '/posts': ['POST'],
    '/proactive': ['GET', 'POST'],
    '/prompt': ['GET'],
    '/prompt/turn': ['GET'],
    '/roster': ['GET'],
    '/schedule': ['GET', 'POST'],
    '/schedule/run': ['POST'],
    '/service-start': ['POST'],
    '/service-stop': ['POST'],
    '/services': ['GET'],
    '/session-health': ['GET', 'POST'],
    '/settings/memory': ['GET', 'POST'],
    '/time': ['GET'],
    '/watch': ['GET', 'POST'],
    '/watch/wake': ['POST'],
    '/world': ['GET', 'POST'],
    '/world-start': ['POST'],
    '/world-stop': ['POST'],
    '/worlds': ['GET', 'POST'],
});

/** 路径是否已登记为控制台路由。 */
export function routeKnown(path) {
    return ROUTE_SET.has(path);
}

/** 该路径声明的方法；未知路径返回空数组，'*' 表示 handler 不检查 method。 */
export function methodsForRoute(path) {
    return ROUTE_METHODS[path] ? [...ROUTE_METHODS[path]] : [];
}

/** 路径+方法是否在契约内（'*' 匹配任意大写方法）。 */
export function routeAllows(path, method) {
    const methods = ROUTE_METHODS[path];
    if (!methods)
        return false;
    return methods.includes('*') || methods.includes(String(method).toUpperCase());
}

// ---------- 已抽出的 handler 纯逻辑（T57 进行中：先做 /health、GET /models、GET /config） ----------

/**
 * GET /health 的 payload。依赖全部注入，便于单测；index.js 只负责把结果 sendJson。
 * 行为与抽取前一致：无根目录 → ok:true/faults:[]；有 city:reconcile → 就地复核一次并重读 faults。
 */
export function buildHealthPayload({ baseRoot, readJson, layoutDataDir, healthFaults, reconcileAllCities, trashStats, now = Date.now() }) {
    let toolIsolation = 'unknown';
    let faults = [];
    let checkedAt = new Date(now).toISOString();
    try {
        const root = baseRoot();
        if (root) {
            const status = readJson(join(layoutDataDir(root), 'tool-isolation.json'));
            if (status && typeof status.mode === 'string')
                toolIsolation = status.mode;
            const report = healthFaults(root);
            faults = report.faults;
            checkedAt = report.checkedAt;
            if (faults.some((item) => item.key === 'city:reconcile')) {
                reconcileAllCities();
                faults = healthFaults(root).faults;
            }
        }
    }
    catch { /* 没有根目录就是 unknown */ }
    const payload = { ok: faults.length === 0, checkedAt, toolIsolation, faults };
    // T68：回收站条数/占用/保留策略。只在调用方注入时带上，旧调用方与既有测试的 payload 形状不变。
    if (typeof trashStats === 'function') {
        try { payload.trash = trashStats(); }
        catch { /* 统计失败不影响 /health */ }
    }
    return payload;
}

/** GET /models 的 payload：把 llm 的 provider/model 目录压成 {provider,model,name}，取不到就空。 */
export async function buildModelsPayload({ llm, loadRootConfig }) {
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
            for (const m of list)
                models.push({ provider: provider.id, model: m.id, name: m.name || m.id });
        }
    }
    catch { /* 拿不到目录就返回空 */ }
    const config = loadRootConfig();
    return { models, current: config?.model ?? null };
}

/** GET /config 的 payload：只回配置是否就绪与白名单，不泄露其他。 */
export function buildConfigPayload({ config, homeDir }) {
    return {
        configured: Boolean(config),
        root: config?.root ?? null,
        allowedRoots: config?.allowedRoots ?? [],
        suggestion: join(homeDir(), 'zawaluduo'),
    };
}

/**
 * GET /time 的完整响应（状态码 + body）。与抽取前行为一致：
 * 无根 → 409 CONFIG_REQUIRED；world 不合法 → 400 BAD_WORLD；否则列出（可按 agent 过滤）每人此刻的时段文本。
 */
export function buildTimeResponse({
    params, baseRoot, listWorlds, validId, listAgents, timeBlockFor, readSeen, now = new Date(),
}) {
    if (!baseRoot())
        return { status: 409, body: { error: 'CONFIG_REQUIRED' } };
    const wantWorld = params.get('world') || (listWorlds()[0] ?? '');
    if (!validId(wantWorld))
        return { status: 400, body: { error: 'BAD_WORLD' } };
    const only = params.get('agent');
    const agents = listAgents(wantWorld)
        .filter((item) => !only || item.id === only)
        .map((item) => {
            const block = timeBlockFor(wantWorld, item.id, now, { dryRun: true });
            return {
                agent: item.id,
                name: item.name,
                kind: block.kind,
                gapMs: block.gapMs,
                lastSeenAt: readSeen(wantWorld, item.id) ?? null,
                text: block.text,
            };
        });
    return { status: 200, body: { world: wantWorld, now: now.toISOString(), agents } };
}

/**
 * POST /config/model 的校验与保存（副作用 saveRootConfig 注入）。
 * 返回 { status, body }，与抽取前一致：无配置409、缺 provider/model 400、成功保存并只回 provider/model。
 */
export function applyConfigModel({ config, body, saveRootConfig }) {
    if (!config)
        return { status: 409, body: { error: 'CONFIG_REQUIRED' } };
    const provider = String(body.provider ?? '').trim();
    const model = String(body.model ?? '').trim();
    if (!provider || !model)
        return { status: 400, body: { error: 'BAD_MODEL' } };
    saveRootConfig({
        ...config,
        model: { provider, model, ...(body.reasoningEffort ? { reasoningEffort: String(body.reasoningEffort) } : {}) },
    });
    return { status: 200, body: { ok: true, model: { provider, model } } };
}

/**
 * POST /config 的校验/落盘（resolve、mkdirSync、load/saveRootConfig 注入）。
 * 只改 root/model，保留手写 allowedRoots；新 model 形状不合法时沿用 previous.model。
 */
export function applyRootConfig({ body, resolve, mkdirSync, loadRootConfig, saveRootConfig }) {
    const raw = String(body.root ?? '').trim();
    if (!raw || !(raw.startsWith('/') || /^[A-Za-z]:[\\/]/.test(raw)))
        return { status: 400, body: { error: 'BAD_ROOT', message: '请填一个绝对路径' } };
    const root = resolve(raw);
    try {
        mkdirSync(root, { recursive: true });
    }
    catch {
        return { status: 400, body: { error: 'ROOT_UNWRITABLE', message: '这个路径建不了目录' } };
    }
    const previous = loadRootConfig();
    const wanted = body.model;
    const model = wanted && typeof wanted.provider === 'string' && typeof wanted.model === 'string'
        ? { provider: wanted.provider, model: wanted.model, ...(typeof wanted.reasoningEffort === 'string' ? { reasoningEffort: wanted.reasoningEffort } : {}) }
        : previous?.model;
    saveRootConfig({ root, allowedRoots: previous?.allowedRoots ?? [], model });
    return { status: 200, body: { ok: true, root, model } };
}

/** POST /browse/mkdir：文件夹名校验 + 建目录（join/resolve/mkdirSync 注入）。 */
export function applyBrowseMkdir({ body, join, resolve, mkdirSync }) {
    const base = String(body.path ?? '').trim();
    const name = String(body.name ?? '').trim();
    if (!base || !name || !/^[^\\/:*?"<>|.][^\\/:*?"<>|]*$/.test(name) || name === '..' || name === '.')
        return { status: 400, body: { error: 'BAD_NAME', message: '文件夹名不合法' } };
    const target = join(resolve(base), name);
    try {
        mkdirSync(target, { recursive: true });
    }
    catch {
        return { status: 400, body: { error: 'MKDIR_FAILED', message: '建不了这个文件夹' } };
    }
    return { status: 201, body: { ok: true, path: target } };
}

/** GET /agent-world：按 agent 聚合位置/AP/回合开关/米钱邮票（文件读取全部注入）。 */
export function buildAgentWorldResponse({
    params, validId, agentDir, readJsonSafe, layoutTurnFile, baseRoot, worldPath, join,
}) {
    const target = String(params.get('agent') ?? '');
    if (!validId(target))
        return { status: 400, body: { error: 'agent required' } };
    const world = String(params.get('world') ?? 'default');
    const home = agentDir(world, target);
    const turn = readJsonSafe(layoutTurnFile(baseRoot(), world, target)) ?? {};
    const presence = readJsonSafe(worldPath(world, 'presence.json')) ?? {};
    const map = readJsonSafe(worldPath(world, 'map.json')) ?? { places: [] };
    const status = readJsonSafe(join(home, 'status.json')) ?? {};
    const placeId = presence[target]?.place ?? turn.place;
    const place = (map.places ?? []).find((p) => p.id === placeId);
    return {
        status: 200,
        body: {
            agent: target,
            place: place ? { id: place.id, name: place.name } : null,
            ap: typeof turn.ap === 'number' ? turn.ap : null,
            turnOpen: Boolean(turn.openedAt && !turn.closedAt),
            rice: status.rice ?? null,
            money: status.money ?? null,
            stamps: status.stamps ?? null,
        },
    };
}

/** GET /agent-status：居民元信息 + 会话状态（sessionStatus 注入，可异步）。 */
export async function buildAgentStatusResponse({ world, agent, validId, agentDir, readJson, join, sessionStatus, ctx }) {
    if (!validId(agent))
        return { status: 400, body: { error: 'agent required' } };
    const home = agentDir(world, agent);
    const meta = readJson(join(home, 'agent.json')) ?? { id: agent, name: agent };
    return { status: 200, body: { id: agent, meta, session: await sessionStatus(ctx, home, meta) } };
}

/** POST /agent-model：写 agent.json 的 model，并尽量把模型切到现有会话（依赖全部注入）。 */
export async function applyAgentModel({
    body, baseRoot, validId, agentDir, layoutHomeFile, existsSync, readJson, writeFileSync, sessionStatus, ctx,
}) {
    if (!baseRoot())
        return { status: 409, body: { error: 'CONFIG_REQUIRED' } };
    const targetWorld = String(body.world ?? 'default').trim();
    const targetAgent = String(body.agent ?? '').trim();
    const provider = String(body.provider ?? '').trim();
    const model = String(body.model ?? '').trim();
    if (!validId(targetWorld) || !validId(targetAgent) || !provider || !model)
        return { status: 400, body: { error: 'BAD_MODEL' } };
    const home = agentDir(targetWorld, targetAgent);
    const metaFile = layoutHomeFile(baseRoot(), targetWorld, targetAgent, 'agent.json');
    if (!existsSync(metaFile))
        return { status: 404, body: { error: 'NOT_FOUND' } };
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
    return { status: 200, body: { ok: true, model: selection, applied } };
}

/** GET /world：世界元信息 + 成员 + 设定/房间文档 + 建筑只读投影（全部注入）。 */
export function buildWorldResponse({
    world, listAgents, worldFileList, placesForOverview, readJsonSafe, worldPath, worldMeta, worldDocInfo, primaryAgent,
    worldFields, worldPreview,
}) {
    const agents = listAgents(world);
    const files = worldFileList(world);
    const places = placesForOverview(readJsonSafe(worldPath(world, 'map.json')));
    return {
        ...worldMeta(world),
        primaryAgent: typeof primaryAgent === 'string' && primaryAgent ? primaryAgent : null,
        agents,
        lore: files.lore,
        worldDoc: worldDocInfo(world),
        places,
        // T72：分层世界设定（shared/world.json）与模型读到的渲染副本。只在调用方注入时带。
        ...(worldFields && typeof worldFields === 'object' ? { worldFields, worldLayers: WORLD_LAYERS } : {}),
        ...(typeof worldPreview === 'string' ? { worldPreview } : {}),
    };
}

/**
 * POST /world {fields}（T72）：保存世界设定的五层字段。
 * 字段都必须是字符串（缺省按空串）；不合法 400 BAD_WORLD_FIELDS，不写盘。
 */
export function applyWorldFieldsPost({ world, body, saveWorldFields, auditGenesis, ctx }) {
    const raw = body && body.fields;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        return { status: 400, body: { error: 'BAD_WORLD_FIELDS', message: 'fields 要是一个对象' } };
    for (const layer of WORLD_LAYERS) {
        if (raw[layer.key] !== undefined && typeof raw[layer.key] !== 'string')
            return { status: 400, body: { error: 'BAD_WORLD_FIELDS', message: `fields.${layer.key} 要是字符串` } };
    }
    const saved = saveWorldFields(world, raw);
    try { auditGenesis?.(ctx, { action: 'world.fields.save', world }); }
    catch { /* 审计失败不影响已保存的设定 */ }
    return { status: 200, body: { ok: true, ...saved } };
}

/**
 * POST /world {primaryAgent}：保存本世界的对外主 agent（T6.11 收口）。
 * 只接受世界里存在的角色；写 world/settings.json#primaryAgent 并审计。
 */
export function applyPrimaryAgentPost({ world, body, listAgents, readJsonSafe, worldPath, writeFileAtomic, auditGenesis, ctx }) {
    const agentIds = listAgents(world).map((item) => item && item.id).filter(Boolean);
    const settingsPath = worldPath(world, 'settings.json');
    const settings = readJsonSafe(settingsPath) ?? {};
    const choice = primaryAgentChoice({ current: settings.primaryAgent, candidate: body && body.primaryAgent, agentIds });
    if (!choice.ok)
        return { status: 400, body: { error: choice.error, message: choice.message } };
    if (choice.changed) {
        writeFileAtomic(settingsPath, JSON.stringify({ ...settings, primaryAgent: choice.primaryAgent }, null, 2) + '\n');
        auditGenesis(ctx, { action: 'world.primary.set', world, agent: choice.primaryAgent, previous: choice.previous });
    }
    return { status: 200, body: { ok: true, primaryAgent: choice.primaryAgent, changed: choice.changed, previous: choice.previous } };
}

/** GET /services：服务状态聚合（serviceStates 注入，可异步）。 */
export async function buildServicesResponse({ world, serviceStates }) {
    return { status: 200, body: { services: await serviceStates(world) } };
}

/** POST /clock/run：手动开钟必留审计；result.ok===false → 409，否则 200。 */
export async function handleClockRun({ world, auditGenesis, ctx, runClock }) {
    auditGenesis(ctx, { action: 'clock.run', world: world || null });
    const result = await runClock(ctx, { force: true });
    return { status: result.ok === false ? 409 : 200, body: result };
}

/** GET /session-health：world 校验 + 设置项 + 会话健康报告（全部注入）。 */
export async function buildSessionHealthResponse({
    requestedWorld, world, baseRoot, listWorlds, validId, loadSettings, sessionHealthReport, ctx,
}) {
    if (!baseRoot())
        return { status: 409, body: { error: 'CONFIG_REQUIRED' } };
    const target = requestedWorld || world || (listWorlds()[0] ?? '');
    if (!validId(target))
        return { status: 400, body: { error: 'BAD_WORLD' } };
    const settings = loadSettings();
    return {
        status: 200,
        body: {
            world: target,
            autoReconnect: settings.autoReconnect,
            reconnectLimit: settings.reconnectLimit,
            ...(settings.owner ? { owner: normalizeOwner(settings.owner) } : {}),
            agents: await sessionHealthReport(ctx, target),
        },
    };
}

/** GET /audit：日校验 + 选日（wanted → 最近有记录的天 → 今天）+ 只保留创世动作。 */
export function buildAuditResponse({ wanted, baseRoot, auditDays, readAudit, needsAudit, localDay }) {
    if (!baseRoot())
        return { status: 409, body: { error: 'CONFIG_REQUIRED' } };
    if (wanted && !/^\d{4}-\d{2}-\d{2}$/.test(wanted))
        return { status: 400, body: { error: 'BAD_DAY', message: 'day 要写成 YYYY-MM-DD' } };
    const days = auditDays(baseRoot());
    const day = wanted || days[0] || localDay();
    const rows = readAudit(baseRoot(), day);
    const genesis = rows.filter((row) => row && needsAudit(row.action));
    return { status: 200, body: { days, day, total: rows.length, genesis } };
}

/** GET /checkpoint：world/day 校验 + 检查点列表/选日/读取（全部注入）。 */
export function buildCheckpointResponse({
    wantedWorld, wantedDay, baseRoot, listWorlds, validId, worldDir, checkpointDays, dayPattern, readDayCheckpoint,
}) {
    if (!baseRoot())
        return { status: 409, body: { error: 'CONFIG_REQUIRED' } };
    const targetWorld = wantedWorld || (listWorlds()[0] ?? '');
    if (!validId(targetWorld))
        return { status: 400, body: { error: 'BAD_WORLD' } };
    const days = checkpointDays(worldDir(targetWorld));
    if (wantedDay && !dayPattern.test(wantedDay))
        return { status: 400, body: { error: 'BAD_DAY', message: 'day 要写成 YYYY-MM-DD' } };
    const day = wantedDay || days[0] || null;
    const point = day ? readDayCheckpoint(targetWorld, day) : undefined;
    return { status: 200, body: { world: targetWorld, days, day, checkpoint: point ?? null } };
}

/** GET /worlds：只回根目录与各世界元信息+成员数（不查服务）。 */
export function buildWorldsResponse({ baseRoot, listWorlds, worldMeta, listAgents }) {
    const worlds = listWorlds().map((id) => ({
        ...worldMeta(id),
        agents: listAgents(id).length,
    }));
    return { root: baseRoot(), worlds };
}

/** GET /diary：非法 agent 或无日记 → 404；有正文 → 200 {date,text}。 */
export function buildDiaryResponse({ date, agent, validId, readDiary, world }) {
    const text = validId(agent) ? readDiary(world, agent, date) : undefined;
    if (text === undefined)
        return { status: 404, body: { error: 'no diary' } };
    return { status: 200, body: { date, text } };
}

/** POST /posts：agent 校验、1–4000 字校验、追加说说并回最新列表（副作用注入）。 */
export function applyPostCreate({ agent, body, validId, appendPost, readPosts, world }) {
    if (!validId(agent))
        return { status: 400, body: { error: 'agent required' } };
    const text = String(body.text ?? '').trim();
    if (!text || text.length > 4000)
        return { status: 400, body: { error: 'text must be 1..4000' } };
    appendPost(world, agent, text, typeof body.source === 'string' ? body.source : 'guest');
    return { status: 201, body: { ok: true, posts: readPosts(world, agent) } };
}

/** DELETE /posts/<index>：agent/index 校验并删除，失败 404，成功回最新列表。 */
export function applyPostDelete({ agent, index, validId, deletePost, readPosts, world }) {
    if (!validId(agent) || !Number.isInteger(index) || !deletePost(world, agent, index))
        return { status: 404, body: { error: 'no such post' } };
    return { status: 200, body: { ok: true, posts: readPosts(world, agent) } };
}

/** GET /schedule：节奏配置 + 今日花费/各时段运行结果 + 下次运行时间（依赖注入）。 */
export function buildScheduleResponse({ loadSchedule, localDay, slotRuns, readSpend, nextClockAt }) {
    const schedule = loadSchedule();
    const day = localDay();
    const runs = slotRuns();
    const spend = readSpend();
    return {
        enabled: schedule.enabled,
        times: schedule.times,
        dailyBudget: schedule.dailyBudget ?? null,
        today: day,
        spend: spend.day === day ? spend.yuan : 0,
        runs: Object.fromEntries(schedule.times.map((time) => [time, runs[`${day}@${time}`] ?? []])),
        nextRunAt: schedule.times.map((time) => nextClockAt(time)).sort()[0],
    };
}

/** GET /economy：世界校验 + 经济迁移/解析 + 货架/预览/城主钱包聚合（全部注入）。 */
export function buildEconomyResponse({
    requestedWorld, baseRoot, validId, layoutWorldDir, migrateEconomyShape, resolveEconomy, readJsonSafe,
    layoutWorldFile, economyPreview, ensureCity, reconcileCity,
}) {
    const root = baseRoot();
    if (!root)
        return { status: 409, body: { error: 'CONFIG_REQUIRED' } };
    const targetWorld = String(requestedWorld ?? '').trim();
    if (!validId(targetWorld))
        return { status: 400, body: { error: 'world required' } };
    const dir = layoutWorldDir(root, targetWorld);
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
    return {
        status: 200,
        body: {
            ...economy,
            shops: { rice, stamp },
            preview: economyPreview(economy, { beatsPerDay }),
            beatsPerDay,
            rice,
            stamp,
            city: ensureCity(dir),
            reconcile: reconcileCity(dir),
        },
    };
}

/** GET /album：scope 只认 agent/world；agent 范围必须有合法 agent；照片列表由 photoList 注入。 */
export function buildAlbumResponse({ scopeParam, agent, validId, world, photoList }) {
    const scope = scopeParam === 'agent' ? 'agent' : 'world';
    if (scope === 'agent' && !validId(agent))
        return { status: 400, body: { error: 'agent required' } };
    return { status: 200, body: { scope, photos: photoList(world, scope, agent) } };
}

/** GET /chronicle：按 day 选日（非法/缺失取最近一天），返回天数、正文、条目锚点摘要与 lastDay。 */
export function buildChronicleResponse({
    world, wantedDay, dayPattern, chronicleDays, readChronicle, parseEntries, readState, baseRoot,
}) {
    const days = chronicleDays(world);
    const day = wantedDay && dayPattern.test(wantedDay) ? wantedDay : (days[0] ?? null);
    const text = day ? (readChronicle(world, day) ?? '') : '';
    return {
        status: 200,
        body: {
            days,
            day,
            text,
            entries: day ? parseEntries(text).map((entry) => ({
                anchor: entry.anchor, summary: entry.summary,
            })) : [],
            lastDay: readState(baseRoot(), world).lastDay ?? null,
        },
    };
}

/** POST /chronicle：只读拒绝（写入只走观察者）。 */
export function buildChroniclePostResponse() {
    return { status: 403, body: { error: 'READ_ONLY', message: '编年史只能读；写入由观察者负责' } };
}

/** GET /chronicle/ref：按 ref 回读证据；坏 ref 400，其余失败 409，成功 200 原样结果。 */
export function buildChronicleRefResponse({ ref, baseRoot, world, readByRef }) {
    const result = readByRef({ root: baseRoot(), world, ref });
    if (!result.ok)
        return { status: result.error === 'BAD_REF' ? 400 : 409, body: result };
    return { status: 200, body: result };
}

/** GET /settings/memory：生效的记忆六项设置 + 说明。 */
export function buildMemorySettingsResponse({ loadSettings, memoryConfig }) {
    const settings = loadSettings();
    return {
        status: 200,
        body: {
            ...memoryConfig(settings),
            note: '改完下一次注入生效（已经贴过的记忆块不会撤回）。',
        },
    };
}

/** GET /map：缺/非法 world 回 400（不碰 layoutWorldDir），否则回 map.json 原对象或 null。 */
export function buildMapGetResponse({ world, validId, readJsonSafe, worldPath }) {
    if (!validId(world))
        return { status: 400, body: { error: 'world required' } };
    return { status: 200, body: { map: readJsonSafe(worldPath(world, 'map.json')) ?? null } };
}

/**
 * POST /map：world/body/places/roads 校验 + 自动补路 + 写 map.json。
 * 注入 validId/autoRoads/writeFileSync/worldPath；返回 {status, body}，与抽取前一致。
 */
export function applyMapPost({ world, body, validId, autoRoads, writeFileSync, worldPath }) {
    if (!validId(world))
        return { status: 400, body: { error: 'world required' } };
    const places = Array.isArray(body?.places) ? body.places : null;
    const roads = Array.isArray(body?.roads) ? body.roads : null;
    if (!places || !roads)
        return { status: 400, body: { error: 'BAD_MAP', message: 'places 和 roads 都必须是数组' } };
    const ids = new Set();
    for (const place of places) {
        if (!validId(place?.id) || typeof place?.name !== 'string' || !place.name.trim())
            return { status: 400, body: { error: 'BAD_PLACE', message: '地点要有 id（小写字母/数字/-/_）和名字' } };
        if (ids.has(place.id))
            return { status: 400, body: { error: 'DUP_PLACE', message: `地点 id 重复：${place.id}` } };
        ids.add(place.id);
    }
    const seen = new Set();
    for (const road of roads) {
        const from = String(road?.from ?? '');
        const to = String(road?.to ?? '');
        const ap = Number(road?.ap);
        if (!ids.has(from) || !ids.has(to) || from === to || !Number.isInteger(ap) || ap < 1 || ap > 9)
            return { status: 400, body: { error: 'BAD_ROAD', message: `道路不合法：${from} → ${to}` } };
        const key = [from, to].sort().join('|');
        if (seen.has(key))
            return { status: 400, body: { error: 'DUP_ROAD', message: `道路重复：${from} ↔ ${to}` } };
        seen.add(key);
    }
    const auto = autoRoads(places, roads);
    writeFileSync(worldPath(world, 'map.json'), JSON.stringify({ start: body.start ?? places[0]?.id, places, roads: auto.roads }, null, 2) + '\n', 'utf8');
    return { status: 200, body: { ok: true, places: places.length, roads: auto.roads.length, roadsAdded: auto.added.length } };
}

/** GET /roster：日校验并组装 buildRosterView 参数（根、日、世界列表、旧槽位、计划拍点）。 */
export function buildRosterRouteResponse({
    wantedDay, wantedWorld, localDay, baseRoot, buildRosterView, listWorlds, loadLegacySlots, loadSchedule, plannedBeats,
}) {
    if (!baseRoot())
        return { status: 409, body: { error: 'CONFIG_REQUIRED' } };
    const day = wantedDay || localDay();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day))
        return { status: 400, body: { error: 'BAD_DAY', message: 'day 要写成 YYYY-MM-DD' } };
    return {
        status: 200,
        body: buildRosterView({
            root: baseRoot(),
            day,
            worlds: wantedWorld ? [wantedWorld] : listWorlds(),
            legacy: loadLegacySlots(baseRoot()),
            plannedBeats: plannedBeats(loadSchedule().times),
        }),
    };
}

/** POST /settings/memory：白名单键补丁 + 深合并一层写入 memory（不清掉未提交键），失败 400 BAD_MEMORY。 */
export function applyMemorySettingsPost({ body, readJson, settingsFile, saveSettings, loadSettings, memoryConfig }) {
    const patch = {};
    for (const key of ['enabled', 'turns', 'windowHours', 'injectOn', 'keepDays', 'scope', 'coldHours']) {
        if (body[key] !== undefined)
            patch[key] = body[key];
    }
    try {
        const raw = readJson(settingsFile()) ?? {};
        const currentMemory = raw.memory && typeof raw.memory === 'object' ? raw.memory : {};
        saveSettings({ memory: { ...currentMemory, ...patch } });
    }
    catch (error) {
        return { status: 400, body: { error: 'BAD_MEMORY', message: String(error?.message ?? error) } };
    }
    return { status: 200, body: { ok: true, ...memoryConfig(loadSettings()) } };
}

/** POST /session-health：只改自动续接两字段（T69）；值不合法 400，不写盘。 */
export function applySessionHealthPost({ body, saveSettings, loadSettings }) {
    const patch = {};
    if (body && body.autoReconnect !== undefined) {
        if (typeof body.autoReconnect !== 'boolean')
            return { status: 400, body: { error: 'BAD_AUTO_RECONNECT', message: 'autoReconnect 要 true/false' } };
        patch.autoReconnect = body.autoReconnect;
    }
    if (body && body.reconnectLimit !== undefined) {
        const limit = Number(body.reconnectLimit);
        if (!Number.isInteger(limit) || limit < 0 || limit > 50)
            return { status: 400, body: { error: 'BAD_RECONNECT_LIMIT', message: 'reconnectLimit 要是 0–50 的整数' } };
        patch.reconnectLimit = limit;
    }
    // T70：可配置的主人身份段。只收这五个字段；与现有值合并后归一，未传的字段保持不变。
    if (body && body.owner !== undefined) {
        const raw = body.owner;
        const bad = (message) => ({ status: 400, body: { error: 'BAD_OWNER', message } });
        if (!raw || typeof raw !== 'object' || Array.isArray(raw))
            return bad('owner 要是一个对象');
        if (raw.enabled !== undefined && typeof raw.enabled !== 'boolean')
            return bad('owner.enabled 要 true/false');
        for (const key of ['name', 'relation', 'note'])
            if (raw[key] !== undefined && typeof raw[key] !== 'string')
                return bad(`owner.${key} 要是字符串`);
        if (raw.aliases !== undefined && (!Array.isArray(raw.aliases) || raw.aliases.some((a) => typeof a !== 'string')))
            return bad('owner.aliases 要是字符串数组');
        const before = loadSettings();
        const current = before && before.owner && typeof before.owner === 'object' ? before.owner : {};
        patch.owner = normalizeOwner({ ...current, ...raw });
    }
    if (!Object.keys(patch).length)
        return { status: 400, body: { error: 'EMPTY_PATCH', message: '没有要保存的字段' } };
    try {
        saveSettings(patch);
    }
    catch (error) {
        return { status: 400, body: { error: 'BAD_SETTINGS', message: String(error?.message ?? error) } };
    }
    const settings = loadSettings();
    return {
        status: 200,
        body: {
            ok: true,
            autoReconnect: settings.autoReconnect,
            reconnectLimit: settings.reconnectLimit,
            ...(settings.owner ? { owner: normalizeOwner(settings.owner) } : {}),
        },
    };
}

/** GET /watch：观察者元信息、单独花费账（stepCost 折钱）与编年史天数。 */
export function buildWatchResponse({
    baseRoot, layoutWatchDir, layoutDataDir, join, readJsonSafe, stepCost, resolveModelSelection, chronicleDays, world,
    today = new Intl.DateTimeFormat('sv-SE').format(new Date()),
}) {
    const root = baseRoot();
    if (!root)
        return { status: 409, body: { error: 'CONFIG_REQUIRED' } };
    const home = layoutWatchDir(root);
    const meta = readJsonSafe(join(home, 'agent.json')) ?? {};
    const watchSpend = readJsonSafe(join(layoutDataDir(root), 'watch-spend.json')) ?? null;
    // watch-spend 只保留当日汇总；跨天后旧文件不能继续冒充「今天」。测试/旧数据
    // 没有 day 字段时按兼容口径保留（老单测用最小对象）。
    const currentSpend = watchSpend && (!watchSpend.day || watchSpend.day === today);
    /**
     * 折算口径：**明细按每次自己的时刻与模型算，明细之外的总量按查询时刻算**。
     *
     * 为什么必须这样：观察者的调用可能跨峰谷（一天里 09:00–12:00 是峰），也可能
     * 建会话后改过默认模型；用查询时刻一刀切，结果会和逐次账单对不上。逐次明细
     * 由 `agent/watch.js` 在收到 usage 事件时写入，字段是 `calls_detail[]`。
     *
     * **必须补差额**：`calls_detail` 是这次升级后才有的，之前的调用只进了汇总。
     * 只按明细求和会把老调用整个漏掉（2026-12-17 实测：7 次调用只算了 2 次）。
     * 所以「总量 − 明细合计」的余数照旧按查询时刻折一次，负数按 0 处理（明细
     * 可能因保留上限被截断，截断后总量反而更大，差额同样是真实发生的用量）。
     */
    const fallbackModel = resolveModelSelection(undefined).selection?.model;
    const details = currentSpend && Array.isArray(watchSpend.calls_detail)
        ? watchSpend.calls_detail.filter((item) => item && typeof item === 'object')
        : [];
    const detailSum = details.reduce((acc, item) => ({
        inputTokens: acc.inputTokens + (Number(item.inputTokens) || 0),
        outputTokens: acc.outputTokens + (Number(item.outputTokens) || 0),
        cacheReadTokens: acc.cacheReadTokens + (Number(item.cacheReadTokens) || 0),
    }), { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 });
    const rest = {
        inputTokens: Math.max(0, (Number(watchSpend?.inputTokens) || 0) - detailSum.inputTokens),
        outputTokens: Math.max(0, (Number(watchSpend?.outputTokens) || 0) - detailSum.outputTokens),
        cacheReadTokens: Math.max(0, (Number(watchSpend?.cacheReadTokens) || 0) - detailSum.cacheReadTokens),
    };
    const hasRest = rest.inputTokens > 0 || rest.outputTokens > 0 || rest.cacheReadTokens > 0;
    const yuan = currentSpend
        ? (details.reduce((sum, item) => {
            const at = new Date(item.at ?? Date.now());
            const when = Number.isNaN(at.getTime()) ? new Date() : at;
            return sum + stepCost({
                inputTokens: item.inputTokens,
                outputTokens: item.outputTokens,
                cacheReadTokens: item.cacheReadTokens,
            }, item.model ?? fallbackModel, when);
        }, 0)
        + (hasRest ? stepCost(rest, fallbackModel) : 0))
        : 0;
    return {
        status: 200,
        body: {
            ok: true,
            exists: Boolean(meta.sessionId),
            sessionId: meta.sessionId ?? null,
            home,
            spend: currentSpend ? { ...watchSpend, yuan: Math.round(yuan * 1e6) / 1e6 } : null,
            chronicleDays: chronicleDays(world).length,
        },
    };
}

/** GET /browse：根目录选择、解析、目录列表（默认隐藏点目录）、盘符与父目录。 */
export function buildBrowseResponse({
    requestedPath, loadRootConfig, homedir, homeDir, includeHidden, resolve, readdirSync, existsSync, dirname, platform = process.platform,
}) {
    const config = loadRootConfig();
    const raw = requestedPath || config?.root || homedir() || homeDir();
    let target;
    try {
        target = resolve(raw);
    }
    catch {
        return { status: 400, body: { error: 'BAD_PATH' } };
    }
    let entries = [];
    try {
        entries = readdirSync(target, { withFileTypes: true })
            .filter((e) => e.isDirectory() && (includeHidden || !e.name.startsWith('.')))
            .map((e) => e.name)
            .sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1));
    }
    catch {
        return { status: 400, body: { error: 'UNREADABLE', message: `读不了这个目录：${target}` } };
    }
    const drives = platform === 'win32'
        ? 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').filter((d) => existsSync(`${d}:\\`)).map((d) => `${d}:\\`)
        : ['/'];
    return {
        status: 200,
        body: {
            path: target,
            parent: dirname(target) === target ? null : dirname(target),
            entries,
            drives,
            home: homeDir(),
        },
    };
}

/** POST /schedule：enabled/times 校验进 patch 保存；dailyBudget 直接改 settings.json（null/'' 删除）。 */
export function applySchedulePost({ body, timePattern, readJsonSafe, settingsFile, writeFileSync, saveSchedule }) {
    const patch = {};
    if (body.enabled !== undefined) {
        if (typeof body.enabled !== 'boolean')
            return { status: 400, body: { error: 'BAD_SCHEDULE', message: 'enabled 必须是布尔值' } };
        patch.enabled = body.enabled;
    }
    if (body.times !== undefined) {
        if (!Array.isArray(body.times) || !body.times.length || body.times.length > 6
            || body.times.some((t) => typeof t !== 'string' || !timePattern.test(t)))
            return { status: 400, body: { error: 'BAD_SCHEDULE', message: 'times 是 1–6 个 HH:MM' } };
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
    return { status: 200, body: { ok: true } };
}

/** POST /agent-say：校验 world/agent/text，跑一个 waitMs:0 的用户回合；ok→200否则409。 */
export async function handleAgentSay({ baseRoot, body, validId, runUserTurn, ctx }) {
    if (!baseRoot())
        return { status: 409, body: { error: 'CONFIG_REQUIRED' } };
    const targetWorld = String(body.world ?? 'default').trim();
    const targetAgent = String(body.agent ?? '').trim();
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!validId(targetWorld) || !validId(targetAgent) || !text)
        return { status: 400, body: { error: 'BAD_INPUT', message: '要 world、agent 和 text' } };
    const result = await runUserTurn(ctx, targetWorld, targetAgent, text.slice(0, 2000), { waitMs: 0 });
    return { status: result.ok ? 200 : 409, body: result };
}

/** POST /schedule/run：手动城主小钟；agent 必填；配额/无此人映射 409，其余 200。 */
export async function handleScheduleRun({ body, validId, runSlot, ctx }) {
    const target = String(body?.agent ?? '').trim();
    if (!validId(target))
        return { status: 400, body: { error: 'AGENT_REQUIRED', message: '城主小钟要指定 agent（单人手动一轮）' } };
    const result = await runSlot(ctx, 'manual', { kind: 'manual', agent: target, quota: body.quota });
    const failed = (result.results ?? []).find((item) => item.error === 'MANUAL_QUOTA' || item.error === 'NO_SUCH_AGENT');
    return { status: failed ? 409 : 200, body: result };
}

/** POST /watch：建观察者会话；已有 sessionId 复用返回 created:false；失败记故障。 */
export async function handleWatchPost({
    baseRoot, layoutWatchDir, join, readJsonSafe, mkdirSync, createAgentSession, recordFault, writeFileAtomic, ctx, now = Date.now(),
}) {
    const root = baseRoot();
    if (!root)
        return { status: 409, body: { error: 'CONFIG_REQUIRED' } };
    const home = layoutWatchDir(root);
    const metaFile = join(home, 'agent.json');
    const meta = readJsonSafe(metaFile) ?? {};
    if (meta.sessionId)
        return { status: 200, body: { ok: true, created: false, sessionId: meta.sessionId, home } };
    mkdirSync(home, { recursive: true });
    let created;
    try {
        created = await createAgentSession(ctx, home, '观察者', 'watch');
    }
    catch (error) {
        const reason = String(error?.message ?? error);
        recordFault(root, { key: 'watch:session', text: reason });
        return { status: 500, body: { error: 'WATCH_SESSION_FAILED', message: reason } };
    }
    writeFileAtomic(metaFile, JSON.stringify({
        ...meta,
        name: '观察者',
        presetId: 'watch',
        workspaceId: created.workspaceId,
        sessionId: created.sessionId,
        createdAt: new Date(now).toISOString(),
    }, null, 2) + '\n');
    return {
        status: 201,
        body: {
            ok: true,
            created: true,
            sessionId: created.sessionId ?? null,
            workspaceId: created.workspaceId ?? null,
            home,
        },
    };
}

/** GET /file：隐藏路径/不存在/读失败/空缺省文件/正常读取（依赖注入，路径策略保持原实现）。 */
export function buildFileGetResponse({
    world, scope, agent, relPath, scopeRoot, isHiddenPath, safeJoin, resolve, existsSync, isNewLorePath, readText,
}) {
    const root = scopeRoot(world, scope, agent);
    if (isHiddenPath(relPath))
        return { status: 404, body: { error: 'no such file' } };
    const target = root ? safeJoin(resolve(root), relPath) : undefined;
    if (target && !existsSync(target) && (relPath === 'who.md'
        || (scope === 'agent' && relPath === 'prompt.md')
        || (scope === 'world' && (relPath === 'world.md' || isNewLorePath(relPath)))))
        return { status: 200, body: { path: relPath, text: '', missing: true } };
    if (!target || !existsSync(target))
        return { status: 404, body: { error: 'no such file' } };
    const text = readText(target);
    if (text === undefined)
        return { status: 500, body: { error: 'read failed' } };
    return { status: 200, body: { path: relPath, text } };
}

/** PUT /file：只允许可编辑/可新建的 .md；校验、建父目录、写正文并回字节数。 */
export function applyFilePut({
    world, scope, agent, relPath, body, scopeRoot, isHiddenPath, safeJoin, resolve, existsSync, isNewLorePath, mkdirSync, dirname, writeText,
}) {
    const root = scopeRoot(world, scope, agent);
    const target = root ? safeJoin(resolve(root), relPath) : undefined;
    const editable = typeof relPath === 'string'
        && relPath.endsWith('.md')
        && !isHiddenPath(relPath)
        && !relPath.startsWith('diary/')
        && !relPath.startsWith('space/');
    const creatable = relPath === 'who.md'
        || (scope === 'agent' && relPath === 'prompt.md')
        || (scope === 'world' && (relPath === 'world.md' || isNewLorePath(relPath)));
    if (!target || !editable || (!existsSync(target) && !creatable))
        return { status: 404, body: { error: 'not editable' } };
    if (!existsSync(target))
        mkdirSync(dirname(target), { recursive: true });
    if (typeof body?.text !== 'string')
        return { status: 400, body: { error: 'text required' } };
    if (!writeText(target, body.text))
        return { status: 500, body: { error: 'write failed' } };
    return { status: 200, body: { ok: true, path: relPath, bytes: Buffer.byteLength(body.text) } };
}

/**
 * POST /clock：节奏/额度/提示词/令牌上限的校验与保存，额度变化必须审计。
 * 依赖全部注入，行为与 index 内联实现一致（返回 {status, body}）。
 */
export function applyClockPost({
    body, timePattern, loadSettings, saveSettings, auditGenesis, budgetAudit, readJsonSafe, settingsFile, writeFileAtomic, ctx, worldQuery,
}) {
    const patch = {};
    if (body.enabled !== undefined) {
        if (typeof body.enabled !== 'boolean')
            return { status: 400, body: { error: 'BAD_CLOCK', message: 'enabled 必须是布尔值' } };
        patch.clock = { ...loadSettings().clock, enabled: body.enabled };
    }
    if (body.time !== undefined) {
        const time = String(body.time ?? '').trim();
        if (!timePattern.test(time))
            return { status: 400, body: { error: 'BAD_CLOCK', message: '时间要写成 HH:MM（00:00–23:59）' } };
        patch.clock = { ...(patch.clock || loadSettings().clock), time };
    }
    if (body.prompt !== undefined) {
        const prompt = String(body.prompt ?? '').trim();
        if (!prompt)
            return { status: 400, body: { error: 'BAD_CLOCK', message: '记什么不能为空' } };
        patch.clock = { ...(patch.clock || loadSettings().clock), prompt };
    }
    if (body.dailyBudget !== undefined) {
        if (body.dailyBudget === null || body.dailyBudget === '') {
            patch.dailyBudget = undefined;
        }
        else {
            const budget = Number(body.dailyBudget);
            if (!Number.isFinite(budget) || budget < 0)
                return { status: 400, body: { error: 'BAD_BUDGET', message: '额度要是正数，留空表示不限' } };
            patch.dailyBudget = budget;
        }
    }
    const before = loadSettings();
    saveSettings(patch);
    if (body.dailyBudget !== undefined)
        auditGenesis(ctx, budgetAudit({
            world: worldQuery || null,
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
            world: worldQuery || null,
            field: body.tokenWorldLimit !== undefined ? 'tokenWorldLimit' : 'tokenAgentLimit',
            before: before.tokenWorldLimit ?? before.tokenAgentLimit,
            after: body.tokenWorldLimit ?? body.tokenAgentLimit,
            reason: typeof body.reason === 'string' ? body.reason : undefined,
        }));
    }
    return { status: 200, body: { ok: true } };
}

/** DELETE /agent：id/confirm 校验、删除数据与外围残留、审计 agent.delete。 */
export async function applyAgentDelete({ world, agent, confirm, validId, removeAgentData, auditGenesis, ctx, primaryAgent }) {
    if (!validId(world) || !validId(agent))
        return { status: 400, body: { error: 'world and agent required' } };
    if (String(confirm ?? '') !== agent)
        return { status: 400, body: { error: 'CONFIRM_REQUIRED', message: '删除需要在 confirm 里再写一次角色 id' } };
    if (primaryAgent && primaryAgent === agent)
        return { status: 409, body: { error: 'PRIMARY_AGENT', message: '这是本世界的对外主 agent：先在世界设置里换一个主 agent，再删除。' } };
    const removed = await removeAgentData(world, agent, ctx);
    if (!removed)
        return { status: 404, body: { error: 'NOT_FOUND' } };
    auditGenesis(ctx, { action: 'agent.delete', world, agent });
    const cleanup = removed && typeof removed === 'object' ? removed : {};
    return {
        status: 200,
        body: {
            ok: true,
            agent,
            ...(cleanup.cleaned ? { cleaned: cleanup.cleaned } : {}),
            ...(Array.isArray(cleanup.skipped) && cleanup.skipped.length ? { skipped: cleanup.skipped } : {}),
        },
    };
}

/** GET /agent：角色详情聚合（meta/session/文件/说说/日记/相册）。 */
export async function buildAgentDetailResponse({
    world, agent, validId, agentDir, readJson, join, sessionStatus, ctx, photoList, listAgentFiles, readPosts, listDiary,
}) {
    if (!validId(agent))
        return { status: 400, body: { error: 'agent required' } };
    const home = agentDir(world, agent);
    const meta = readJson(join(home, 'agent.json')) ?? { id: agent, name: agent };
    const session = await sessionStatus(ctx, home, meta);
    const album = photoList(world, 'agent', agent);
    return {
        status: 200,
        body: {
            id: agent,
            meta,
            session,
            files: listAgentFiles(world, agent),
            posts: readPosts(world, agent),
            diary: listDiary(world, agent),
            photos: album.length,
            album,
        },
    };
}

/** /persona GET/POST：校验 world/agent，GET 回六层字段+文本，POST 保存并在改名字时同步 who.md。 */
export function handlePersona({
    method, body, world, agent, validId, agentDir, existsSync, layoutHomeFile, baseRoot, readJson,
    readPersonaFields, PERSONA_LAYERS, renderPersonaFields, savePersonaFields, writeFileSync,
}) {
    const targetWorld = String((body && body.world) ?? world ?? '');
    const targetAgent = String((body && body.agent) ?? agent ?? '');
    if (!validId(targetWorld) || !validId(targetAgent))
        return { status: 400, body: { error: 'world and agent required' } };
    const home = agentDir(targetWorld, targetAgent);
    if (!existsSync(home))
        return { status: 404, body: { error: 'NOT_FOUND' } };
    const meta = readJson(layoutHomeFile(baseRoot(), targetWorld, targetAgent, 'agent.json')) ?? { id: targetAgent, name: targetAgent };
    if (method === 'GET') {
        const fields = readPersonaFields(targetWorld, targetAgent, meta);
        return { status: 200, body: { fields, layers: PERSONA_LAYERS, text: renderPersonaFields(fields) } };
    }
    const saved = savePersonaFields(targetWorld, targetAgent, meta, body.fields || body);
    if (body.fields && body.fields.名字)
        writeFileSync(layoutHomeFile(baseRoot(), targetWorld, targetAgent, 'who.md'), `# ${body.fields.名字}\n\n${body.fields.她是谁 || ''}\n`, 'utf8');
    return { status: 200, body: { ok: true, ...saved } };
}

/** GET /clock：时钟设置、今日花费、token 用量/上限、有效模型与 kinds 聚合。 */
export function buildClockGetResponse({
    loadSettings, localDay, readSpend, readUsage, nextClockAt, unknownPricedModels, tokenGate, resolveModelSelection,
    readUsageHistory,
}) {
    const settings = loadSettings();
    const day = localDay();
    const spend = readSpend();
    const usage = readUsage();
    const body = {
        enabled: settings.clock.enabled,
        time: settings.clock.time,
        prompt: settings.clock.prompt,
        dailyBudget: settings.dailyBudget ?? null,
        today: day,
        spend: Math.round((spend.day === day ? spend.yuan : 0) * 1e6) / 1e6,
        lastClockDay: settings.lastClockDay ?? null,
        budgetRemindedDay: settings.budgetRemindedDay ?? null,
        nextRunAt: nextClockAt(settings.clock.time),
        unpricedModels: [...unknownPricedModels],
        tokens: {
            used: usage.world?.total ?? 0,
            worldLimit: settings.tokenWorldLimit ?? null,
            agentLimit: settings.tokenAgentLimit ?? null,
            over: !tokenGate({ worldTotal: usage.world?.total, worldLimit: settings.tokenWorldLimit }).run,
            residents: Object.fromEntries(
                Object.entries(usage.residents ?? {}).map(([id, stat]) => [id, stat.total ?? 0]),
            ),
        },
        models: (() => {
            const resolved = resolveModelSelection(undefined);
            return { effective: resolved.selection ?? null, source: resolved.source };
        })(),
        kinds: usage.kinds ?? {},
    };
    // T75：最近 7 天趋势（每天 total，缺的天补 0）。只在调用方注入时带，旧调用方形状不变。
    if (typeof readUsageHistory === 'function')
        body.history = readUsageHistory();
    return { status: 200, body };
}

/** GET /prompt/turn：解析 world/agent/slot 并构造预览回合，返回 turnPrompt 文本。 */
export function buildPromptTurnResponse({
    requestedWorld, requestedAgent, requestedSlot, world, listWorlds, validId, listAgents, timePattern,
    readJsonSafe, worldPath, localDay, turnPrompt, now = Date.now(),
}) {
    const wantWorld = requestedWorld || world || (listWorlds()[0] ?? '');
    if (!validId(wantWorld))
        return { status: 400, body: { error: 'BAD_WORLD' } };
    const wantAgent = requestedAgent || listAgents(wantWorld)[0]?.id;
    if (!validId(wantAgent))
        return { status: 400, body: { error: 'agent required' } };
    const slot = timePattern.test(requestedSlot ?? '') ? requestedSlot : '08:00';
    const presence = readJsonSafe(worldPath(wantWorld, 'presence.json')) ?? {};
    const map = readJsonSafe(worldPath(wantWorld, 'map.json')) ?? { start: 'home' };
    const day = localDay();
    const preview = {
        id: wantAgent,
        day,
        kind: 'slot',
        slot,
        slotKey: `${day}@${slot}`,
        slotIndex: 1,
        ap: 10,
        place: presence[wantAgent]?.place ?? map.start,
        openedAt: new Date(now).toISOString(),
    };
    return {
        status: 200,
        body: {
            world: wantWorld,
            agent: wantAgent,
            slot,
            preview: true,
            text: turnPrompt(wantWorld, wantAgent, slot, preview),
        },
    };
}

/** POST /chronicle/run：手动触发编年史；坏 world 400，运行异常记故障并 500。 */
export async function handleChronicleRun({ body, world, validId, runChronicle, ctx, recordFault, baseRoot }) {
    const targetWorld = String(body?.world ?? world ?? '').trim();
    if (!validId(targetWorld))
        return { status: 400, body: { error: 'BAD_WORLD' } };
    try {
        const result = await runChronicle(ctx, targetWorld, {
            day: body?.day ? String(body.day) : undefined,
            force: body?.force === true,
        });
        return { status: 200, body: result };
    }
    catch (error) {
        recordFault(baseRoot(), { key: 'chronicle:write', text: String(error?.message ?? error) });
        return { status: 500, body: { error: 'CHRONICLE_FAILED', message: String(error?.message ?? error) } };
    }
}

/** POST /chronicle/promote：校验 day/topic/anchor，把条目幂等升格进 shared/lore 并审计。 */
export function applyChroniclePromote({
    body, world, validId, dayPattern, isValidTopic, readChronicle, extractEntry, lorePath, promotionBlock,
    layoutSharedFile, baseRoot, readTextSafe, alreadyPromoted, mkdirSync, dirname, writeFileAtomic, auditGenesis, ctx,
}) {
    const day = String(body?.day ?? '').trim();
    const anchor = String(body?.anchor ?? '').trim();
    const topic = String(body?.topic ?? '').trim();
    const targetWorld = String(body?.world ?? world ?? '').trim();
    if (!validId(targetWorld))
        return { status: 400, body: { error: 'BAD_WORLD' } };
    if (!dayPattern.test(day))
        return { status: 400, body: { error: 'BAD_DAY' } };
    if (!isValidTopic(topic))
        return { status: 400, body: { error: 'BAD_TOPIC', message: 'topic 只能用小写字母、数字、连字符，1–32 位' } };
    const markdown = readChronicle(targetWorld, day) ?? '';
    const entry = extractEntry(markdown, anchor);
    if (!entry)
        return { status: 404, body: { error: 'NO_SUCH_ANCHOR', message: '这一天里没有这个锚点' } };
    const rel = lorePath(topic);
    const block = promotionBlock({ day, anchor, topic, entry });
    const loreFile = layoutSharedFile(baseRoot(), targetWorld, rel);
    const existing = readTextSafe(loreFile) ?? '';
    if (alreadyPromoted(existing, block.marker))
        return { status: 200, body: { ok: true, already: true, path: rel } };
    mkdirSync(dirname(loreFile), { recursive: true });
    writeFileAtomic(loreFile, `${existing}${block.text}`);
    auditGenesis(ctx, { action: 'chronicle.promote', world: targetWorld, day, anchor, topic });
    return { status: 201, body: { ok: true, path: rel, topic } };
}

/** POST /watch/wake：叫醒观察者；无会话 409；失败记 watch:wake 故障并回 502（请求本身成功）。 */
export async function handleWatchWake({ body, baseRoot, layoutWatchDir, join, readJsonSafe, localDay, wakeAgent, ctx, recordFault }) {
    const root = baseRoot();
    if (!root)
        return { status: 409, body: { error: 'CONFIG_REQUIRED' } };
    const home = layoutWatchDir(root);
    const meta = readJsonSafe(join(home, 'agent.json')) ?? {};
    if (!meta.sessionId)
        return { status: 409, body: { error: 'NO_WATCH_SESSION', message: '先 POST /watch 建一个' } };
    const prompt = String(body?.prompt ?? '').trim()
        || `请用 world_overview 看一眼今天的世界，再用一句话说今天发生了什么。今天是 ${localDay()}。`;
    const wake = await wakeAgent(ctx, meta.sessionId, prompt, 0);
    if (!wake?.ok)
        recordFault(root, { key: 'watch:wake', text: String(wake?.error ?? 'wake-failed') });
    return {
        status: wake?.ok ? 200 : 502,
        body: { ok: Boolean(wake?.ok), error: wake?.ok ? undefined : (wake?.error ?? 'wake-failed'), sessionId: meta.sessionId },
    };
}

/** POST /agent-wake：校验 agent/会话后叫醒；请求成功即200，唤醒结果在 body 的 ok/woke/error。 */
export async function handleAgentWake({ body, baseRoot, validId, agentDir, layoutHomeFile, readJson, sessionStatus, ctx, wakeAgent, WAKE_TEXT, isManual }) {
    if (!baseRoot())
        return { status: 409, body: { error: 'CONFIG_REQUIRED' } };
    const targetWorld = String(body.world ?? 'default').trim();
    const targetAgent = String(body.agent ?? '').trim();
    if (!validId(targetWorld) || !validId(targetAgent))
        return { status: 400, body: { error: 'BAD_ID' } };
    const home = agentDir(targetWorld, targetAgent);
    const meta = readJson(layoutHomeFile(baseRoot(), targetWorld, targetAgent, 'agent.json'));
    const status = await sessionStatus(ctx, home, meta ?? {});
    if (!status.valid)
        return { status: 409, body: { error: 'NO_SESSION', message: '没有可用的会话：' + (status.reason || 'missing') } };
    const wake = await wakeAgent(ctx, status.id, WAKE_TEXT, 8000, isManual ? 'manual' : 'slot');
    return { status: 200, body: { ok: wake.ok, sessionId: status.id, woke: wake.ok, error: wake.error } };
}

/** POST /agent-stop：校验 world/agent/会话后取消当前 agent；无会话/无 agent 409，异常 500。 */
export async function handleAgentStop({
    stopBody, world, agent, validId, agentDir, layoutHomeFile, baseRoot, readJson, sessionStatus, ctx, trackState,
}) {
    const targetWorld = String(stopBody?.world ?? world ?? '');
    const targetAgent = String(stopBody?.agent ?? agent ?? '');
    if (!validId(targetWorld) || !validId(targetAgent))
        return { status: 400, body: { error: 'world and agent required' } };
    const home = agentDir(targetWorld, targetAgent);
    const meta = readJson(layoutHomeFile(baseRoot(), targetWorld, targetAgent, 'agent.json')) ?? { id: targetAgent };
    const status = await sessionStatus(ctx, home, meta);
    if (!status.valid || !status.id)
        return { status: 409, body: { error: 'NO_SESSION' } };
    try {
        const sessions = ctx.get('sessionController');
        const found = await sessions.resolveAgent(status.id);
        const target = found && !found.error ? found.agent : undefined;
        if (!target || typeof target.cancel !== 'function')
            return { status: 409, body: { error: 'NO_AGENT' } };
        target.cancel({ kind: 'user' });
        trackState(status.id, 'idle');
        return { status: 200, body: { ok: true, sessionId: status.id } };
    }
    catch (error) {
        return { status: 500, body: { error: String(error && error.message || error) } };
    }
}

/** /service-start|/service-stop：只认 detectServices 的 id；worldOps 互斥，finally 释放；结果 ok→200否则500。 */
export async function handleServiceToggle({ path, body, world, baseRoot, validId, detectServices, worldOps, startService, stopService }) {
    if (!baseRoot())
        return { status: 409, body: { error: 'CONFIG_REQUIRED', message: '请先指定世界根目录' } };
    const targetWorld = String(body.world ?? world ?? '').trim();
    const id = String(body.id ?? '').trim();
    if (!validId(targetWorld) || !validId(id))
        return { status: 400, body: { error: 'BAD_ID' } };
    const service = detectServices(targetWorld).find((item) => item.id === id);
    if (!service)
        return { status: 404, body: { error: 'NO_SERVICE', message: '没有这个服务' } };
    if (worldOps.has(targetWorld))
        return { status: 409, body: { error: 'BUSY', message: '这个世界正在启停，稍等一下' } };
    worldOps.add(targetWorld);
    try {
        const result = path === '/service-start'
            ? await startService(targetWorld, service)
            : await stopService(targetWorld, service);
        return { status: result.ok ? 200 : 500, body: result };
    }
    finally {
        worldOps.delete(targetWorld);
    }
}

/**
 * GET /prompt：身份变量诊断/幂等挂载实时 agent 并可选组装系统提示词。
 * 全部副作用依赖注入；返回 {status, body}。
 */
export async function buildPromptResponse({
    world, agent, validId, agentDir, existsSync, layoutHomeFile, baseRoot, join, readJson, renderIdentity, readTextSafe,
    identityErrors, ctx, installIdentitySection, renderPromptText, IDENTITY_VARIABLE,
}) {
    if (!validId(agent))
        return { status: 400, body: { error: 'agent required' } };
    const home = agentDir(world, agent);
    if (!existsSync(layoutHomeFile(baseRoot(), world, agent, 'agent.json')))
        return { status: 404, body: { error: 'NOT_FOUND' } };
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
    return {
        status: 200,
        body: {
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
        },
    };
}

/** POST /world-stop：先停服务（busy→409），再尽力取消每个角色回合，最后标记 stopped。 */
export async function handleWorldStop({
    stopBody, world, validId, stopServicesLocked, ctx, listAgents, agentDir, readJson, layoutHomeFile, baseRoot, sessionStatus, trackState, setWorldState,
}) {
    const targetWorld = String(stopBody?.world ?? world ?? '');
    if (!validId(targetWorld))
        return { status: 400, body: { error: 'world required' } };
    const stopped = await stopServicesLocked(targetWorld);
    if (stopped.busy)
        return { status: 409, body: { error: 'BUSY', message: '这个世界正在启停，稍等一下' } };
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
    return { status: 200, body: { ok: true, state: 'stopped', services: stopped.results, results } };
}

/**
 * POST /world-start：先启服务（busy→409）；默认只启动不唤醒，body.wake===true 时才为每个角色
 * 解析/创建工作区会话并唤醒，最后标记 running。
 */
export async function handleWorldStart({
    body, world, validId, startServicesLocked, ctx, listAgents, agentDir, readJson, layoutHomeFile, baseRoot,
    layoutWorkspaceDir, sessionStatus, createAgentSession, writeFileSync, wakeAgent, WAKE_START_TEXT, setWorldState,
}) {
    const targetWorld = String(body?.world ?? world ?? '');
    if (!validId(targetWorld))
        return { status: 400, body: { error: 'world required' } };
    const started = await startServicesLocked(targetWorld);
    if (started.busy)
        return { status: 409, body: { error: 'BUSY', message: '这个世界正在启停，稍等一下' } };
    const shouldWake = body?.wake === true;
    const results = [];
    const registry = ctx.get('workspaceRegistry');
    for (const item of (shouldWake ? listAgents(targetWorld) : [])) {
        const home = agentDir(targetWorld, item.id);
        const meta = readJson(layoutHomeFile(baseRoot(), targetWorld, item.id, 'agent.json')) ?? { id: item.id, name: item.name };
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
    return { status: 200, body: { ok: true, state: 'running', services: started.results, wake: shouldWake, results } };
}

/** POST /economy：迁移+数字校验+引擎 updateEconomy/updateShops，最后回生效经济与预览。 */
export function applyEconomyPost({
    body, world, baseRoot, validId, layoutWorldDir, migrateEconomyShape, updateEconomy, updateShops, resolveEconomy, readJsonSafe, layoutWorldFile, economyPreview,
}) {
    const root = baseRoot();
    if (!root)
        return { status: 409, body: { error: 'CONFIG_REQUIRED' } };
    const targetWorld = String(body?.world ?? world ?? '').trim();
    if (!validId(targetWorld))
        return { status: 400, body: { error: 'world required' } };
    const dir = layoutWorldDir(root, targetWorld);
    try {
        migrateEconomyShape(dir);
    }
    catch { /* 迁移失败就在后面按默认值写，至少不会崩 */ }
    const ECONOMY_KEYS = ['allowance', 'ricePrice', 'stampPrice', 'rentPerDay', 'mealsPerTurn', 'ap', 'riceStock', 'stampStock'];
    const patch = {};
    for (const key of ECONOMY_KEYS) {
        const value = body[key];
        if (value === undefined || value === null || value === '')
            continue;
        const n = Number(value);
        if (!Number.isFinite(n))
            return { status: 400, body: { error: 'BAD_ECONOMY', message: `${key} 必须是数字` } };
        patch[key] = n;
    }
    try {
        updateEconomy(dir, patch);
        const stockPatch = {};
        if (body.stockRice !== undefined && body.stockRice !== null && body.stockRice !== '')
            stockPatch.rice = { stock: Number(body.stockRice) };
        if (body.stockStamp !== undefined && body.stockStamp !== null && body.stockStamp !== '')
            stockPatch.stamp = { stock: Number(body.stockStamp) };
        if (Object.keys(stockPatch).length)
            updateShops(dir, stockPatch);
    }
    catch (error) {
        return { status: 400, body: { error: 'BAD_ECONOMY', message: String(error?.message ?? error) } };
    }
    const economy = resolveEconomy(dir);
    const beatTimes = readJsonSafe(layoutWorldFile(root, targetWorld, 'settings.json'))?.beatTimes;
    const beatsPerDay = Array.isArray(beatTimes) && beatTimes.length ? beatTimes.length : 3;
    return { status: 200, body: { ok: true, ...economy, preview: economyPreview(economy, { beatsPerDay }) } };
}

/** POST /agent-session：已有有效会话只唤醒复用；否则新建会话、按需唤醒、写回 agent.json。 */
export async function handleAgentSession({
    body, baseRoot, validId, agentDir, existsSync, layoutHomeFile, readJson, sessionStatus, ctx, wakeAgent, WAKE_TEXT,
    layoutWorkspaceDir, world, agent, createAgentSession, writeFileSync, now = Date.now(),
}) {
    if (!baseRoot())
        return { status: 409, body: { error: 'CONFIG_REQUIRED' } };
    const targetWorld = String(body.world ?? 'default').trim();
    const targetAgent = String(body.agent ?? '').trim();
    if (!validId(targetWorld) || !validId(targetAgent))
        return { status: 400, body: { error: 'BAD_ID' } };
    const home = agentDir(targetWorld, targetAgent);
    const metaFile = layoutHomeFile(baseRoot(), targetWorld, targetAgent, 'agent.json');
    if (!existsSync(metaFile))
        return { status: 404, body: { error: 'NOT_FOUND', message: '没有这个角色' } };
    const meta = readJson(metaFile) ?? { id: targetAgent, name: targetAgent };
    const existing = await sessionStatus(ctx, home, meta);
    if (existing.valid && existing.id) {
        const wake = await wakeAgent(ctx, existing.id, WAKE_TEXT);
        return {
            status: 200,
            body: {
                ok: wake.ok,
                agent: targetAgent,
                workspace: layoutWorkspaceDir(baseRoot(), world, agent),
                workspaceId: meta.workspaceId,
                sessionId: existing.id,
                reused: true,
                woke: wake.ok,
                wakeEvents: wake.events,
                error: wake.ok ? undefined : wake.error,
            },
        };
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
            wokeAt: woke ? new Date(now).toISOString() : meta.wokeAt,
            wakeError,
            wakeEvents,
        }, null, 2) + '\n');
    }
    catch (error) {
        failure = String(error?.message || error);
    }
    return {
        status: sessionId ? 201 : 500,
        body: {
            ok: Boolean(sessionId),
            agent: targetAgent,
            workspace: layoutWorkspaceDir(baseRoot(), world, agent),
            workspaceId,
            sessionId,
            woke,
            wakeEvents,
            error: failure,
        },
    };
}

/**
 * POST /agents：建角色数据→建 DSH 会话（失败记 agent:session 故障）→可选唤醒并写回 meta→审计→201。
 * 行为保持一致；now 可注入用于 wokeAt。
 */
/**
 * 创建角色时顺手写人设（新建角色/新建世界带首角色都走这里）。
 * fields 与 /persona 的 fields 同形（PERSONA_LAYERS 的 key），prompt 写 prompt.md。
 * 返回 false 表示这次没带人设（旧行为不变）；写盘抛错由调用方按创建失败处理。
 */
function applyCreationPersona({ fields, prompt, home, world, id, name, savePersonaFields, readJson, join, writeFileSync }) {
    const hasFields = fields && typeof fields === 'object' && !Array.isArray(fields);
    const promptText = typeof prompt === 'string' ? prompt : '';
    if (!hasFields && !promptText.trim())
        return false;
    if (hasFields) {
        const meta = readJson(join(home, 'agent.json')) ?? { id, name };
        const merged = { ...fields, 名字: String(fields.名字 ?? '').trim() || meta.name || name || id };
        if (typeof savePersonaFields === 'function')
            savePersonaFields(world, id, meta, merged);
        writeFileSync(join(home, 'who.md'), `# ${merged.名字}\n\n${merged.她是谁 || ''}\n`, 'utf8');
    }
    if (promptText.trim())
        writeFileSync(join(home, 'prompt.md'), promptText.endsWith('\n') ? promptText : promptText + '\n', 'utf8');
    return true;
}

export async function handleAgentCreate({
    body, baseRoot, validId, createAgentLayout, readJson, join, createAgentSession, ctx, recordFault, wakeAgent, WAKE_TEXT,
    writeFileSync, auditGenesis, savePersonaFields, now = Date.now(),
}) {
    const id = String(body?.id ?? '').trim();
    const name = String(body?.name ?? '').trim();
    const targetWorld = String(body?.world ?? 'default').trim();
    const wantedModel = body?.model && typeof body.model.provider === 'string' && typeof body.model.model === 'string'
        ? { provider: body.model.provider, model: body.model.model, ...(body.model.reasoningEffort ? { reasoningEffort: String(body.model.reasoningEffort) } : {}) }
        : undefined;
    const fields = body?.fields && typeof body.fields === 'object' && !Array.isArray(body.fields) ? body.fields : undefined;
    const prompt = typeof body?.prompt === 'string' ? body.prompt : '';
    if (!validId(id) || !validId(targetWorld))
        return { status: 400, body: { error: 'BAD_ID', message: 'id 只能用小写字母、数字、-、_' } };
    let created;
    try {
        created = createAgentLayout(targetWorld, id, name, wantedModel);
        // 人设先落盘，再建会话/唤醒：否则第一次开口用的是占位人设。
        applyCreationPersona({ fields, prompt, home: created.home, world: targetWorld, id: created.id, name: created.name, savePersonaFields, readJson, join, writeFileSync });
    }
    catch (error) {
        return { status: 500, body: { error: 'CREATE_FAILED', message: String(error?.message || error) } };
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
        writeFileSync(metaFile, JSON.stringify({ ...meta, workspaceId, sessionId, woke, wokeAt: woke ? new Date(now).toISOString() : undefined, wakeError, wakeEvents }, null, 2) + '\n');
    }
    auditGenesis(ctx, { action: 'agent.create', world: targetWorld, agent: created.id, name: created.name });
    return {
        status: 201,
        body: {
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
        },
    };
}

/**
 * POST /worlds：建世界目录/meta→ensureCityLord→ensureWorldRules→可选首个角色（默认主 agent、
 * 建会话/唤醒写回，失败保留 sessionError）→创世审计→201。now 可注入。
 */
export async function handleWorldCreate({
    body, baseRoot, validId, worldDir, existsSync, layoutWorldMetaFile, join, mkdirSync, writeFileSync,
    ensureCityLord, ensureWorldRules, createAgentLayout, worldPath, readJsonSafe, writeFileAtomic, ctx,
    createAgentSession, wakeAgent, WAKE_TEXT, readJson, auditGenesis, savePersonaFields, now = Date.now(),
}) {
    if (!baseRoot())
        return { status: 409, body: { error: 'CONFIG_REQUIRED', message: '请先指定世界根目录' } };
    const id = String(body?.id ?? '').trim();
    const name = String(body?.name ?? '').trim();
    const agentId = String(body?.agentId ?? '').trim();
    const agentName = String(body?.agentName ?? '').trim();
    if (!validId(id))
        return { status: 400, body: { error: 'BAD_ID', message: '世界 id 只能用小写字母、数字、-、_' } };
    if (agentId && !validId(agentId))
        return { status: 400, body: { error: 'BAD_ID', message: '角色 id 不合法' } };
    const dir = worldDir(id);
    if (existsSync(layoutWorldMetaFile(baseRoot(), id)))
        return { status: 409, body: { error: 'ALREADY_EXISTS', message: '这个世界已经存在' } };
    for (const sub of ['shared/lore', 'shared/album', 'homes'])
        mkdirSync(join(dir, sub), { recursive: true });
    writeFileSync(layoutWorldMetaFile(baseRoot(), id), JSON.stringify({ schemaVersion: 2, id, name: name || id, createdAt: new Date(now).toISOString() }, null, 2) + '\n');
    ensureCityLord(id);
    ensureWorldRules(id);
    let createdAgent;
    if (agentId) {
        try {
            createdAgent = createAgentLayout(id, agentId, agentName || agentId);
            // 和 POST /agents 一样：带人设就在建会话/唤醒之前先写盘。
            applyCreationPersona({
                fields: body?.fields && typeof body.fields === 'object' && !Array.isArray(body.fields) ? body.fields : undefined,
                prompt: typeof body?.prompt === 'string' ? body.prompt : '',
                home: createdAgent.home, world: id, id: createdAgent.id, name: createdAgent.name,
                savePersonaFields, readJson, join, writeFileSync,
            });
        }
        catch (error) {
            return { status: 500, body: { error: 'AGENT_FAILED', message: String(error.message || error) } };
        }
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
                wokeAt: woke ? new Date(now).toISOString() : undefined,
                wakeError: wake.ok ? undefined : wake.error,
            }, null, 2) + '\n');
            createdAgent = { ...createdAgent, workspaceId: first.workspaceId, sessionId: first.sessionId, woke, wakeError: wake.ok ? undefined : wake.error };
        }
        catch (error) {
            createdAgent = { ...createdAgent, sessionError: String(error && error.message || error) };
        }
    }
    auditGenesis(ctx, { action: 'world.create', world: id, name: name || id });
    if (createdAgent)
        auditGenesis(ctx, { action: 'agent.create', world: id, agent: createdAgent.id, name: createdAgent.name });
    return {
        status: 201,
        body: {
            ok: true,
            world: { id, name: name || id },
            agent: createdAgent ? {
                id: createdAgent.id, name: createdAgent.name, token: createdAgent.token,
                home: createdAgent.home, workspace: createdAgent.workspace,
                workspaceId: createdAgent.workspaceId, sessionId: createdAgent.sessionId, woke: createdAgent.woke,
                wakeError: createdAgent.wakeError, sessionError: createdAgent.sessionError,
            } : undefined,
        },
    };
}

/** GET /photo：二进制/图片由 servePhoto 直接写响应；抽出仅为记录调用并便于单测路由参数。 */
export function invokePhotoGet({ req, res, world, scope, agent, filePath, servePhoto }) {
    servePhoto(req, res, world, scope, agent, filePath);
}

// ---------- T74：按人零花 ----------

/** 角色当前的零花视图：own=单独设置（没设是 null），effective=生效值，worldDefault=世界默认。 */
export function allowanceView(meta, economy) {
    const worldDefault = Number(economy?.allowance) || 0;
    const raw = meta && meta.allowance;
    const own = raw !== undefined && raw !== null && raw !== '' && Number.isFinite(Number(raw)) ? Number(raw) : null;
    return { own, effective: own ?? worldDefault, worldDefault };
}

/** GET /agent-allowance?world=&agent=：返回 allowanceView，界面不用自己算默认回落。 */
export function buildAgentAllowanceResponse({ world, agent, validId, agentDir, existsSync, layoutHomeFile, baseRoot, readJson, resolveEconomy, worldDir }) {
    if (!validId(world) || !validId(agent))
        return { status: 400, body: { error: 'world and agent required' } };
    const metaFile = layoutHomeFile(baseRoot(), world, agent, 'agent.json');
    if (!existsSync(metaFile))
        return { status: 404, body: { error: 'NOT_FOUND' } };
    const meta = readJson(metaFile) ?? {};
    const economy = resolveEconomy(worldDir(world));
    return { status: 200, body: { ok: true, world, agent, allowance: allowanceView(meta, economy) } };
}

/**
 * POST /agent-allowance（T74）：`allowance` 设/清（null → 改回跟世界默认），`grant` 一次性发放。
 * 先全部校验再写盘；金额范围 0–10000（allowance）或 >0–10000（grant），保留两位小数。
 */
export function applyAgentAllowancePost({
    world, agent, body, validId, agentDir, existsSync, layoutHomeFile, baseRoot, readJson, writeFileSync,
    resolveEconomy, worldDir, grantAllowance, auditGenesis, ctx,
}) {
    if (!validId(world) || !validId(agent))
        return { status: 400, body: { error: 'world and agent required' } };
    const metaFile = layoutHomeFile(baseRoot(), world, agent, 'agent.json');
    if (!existsSync(metaFile))
        return { status: 404, body: { error: 'NOT_FOUND' } };
    const meta = readJson(metaFile) ?? {};
    const hasSet = body && body.allowance !== undefined;
    const hasGrant = body && body.grant !== undefined;
    if (!hasSet && !hasGrant)
        return { status: 400, body: { error: 'EMPTY_PATCH', message: '要给 allowance 或 grant' } };
    let nextAllowance;
    if (hasSet) {
        if (body.allowance === null || body.allowance === '') {
            nextAllowance = null;
        }
        else {
            if (typeof body.allowance !== 'number' && typeof body.allowance !== 'string')
                return { status: 400, body: { error: 'BAD_ALLOWANCE', message: 'allowance 要是 0–10000 的数字（或 null 改回默认）' } };
            const n = Number(body.allowance);
            if (!Number.isFinite(n) || n < 0 || n > 10000)
                return { status: 400, body: { error: 'BAD_ALLOWANCE', message: 'allowance 要是 0–10000 的数字（或 null 改回默认）' } };
            nextAllowance = Math.round(n * 100) / 100;
        }
    }
    let grantAmount;
    if (hasGrant) {
        if (typeof body.grant !== 'number' && typeof body.grant !== 'string')
            return { status: 400, body: { error: 'BAD_GRANT', message: 'grant 要是 0–10000 之间的正数' } };
        const n = Number(body.grant);
        if (!Number.isFinite(n) || n <= 0 || n > 10000)
            return { status: 400, body: { error: 'BAD_GRANT', message: 'grant 要是 0–10000 之间的正数' } };
        grantAmount = Math.round(n * 100) / 100;
        if (grantAmount <= 0)
            return { status: 400, body: { error: 'BAD_GRANT', message: 'grant 至少要 0.01' } };
    }
    if (hasSet) {
        if (nextAllowance === null)
            delete meta.allowance;
        else
            meta.allowance = nextAllowance;
        writeFileSync(metaFile, JSON.stringify(meta, null, 2) + '\n');
        try { auditGenesis?.(ctx, { action: 'agent.allowance.set', world, agent, allowance: nextAllowance }); }
        catch { /* 审计失败不影响已保存 */ }
    }
    let grant;
    if (hasGrant) {
        const result = grantAllowance({
            worldDir: worldDir(world), homeOf: (id) => agentDir(world, id), agent, amount: grantAmount,
            note: typeof body.note === 'string' ? body.note : undefined,
        });
        if (!result || !result.ok)
            return { status: 400, body: { error: 'BAD_GRANT', message: '发放失败' } };
        grant = { amount: result.amount, money: result.money };
        try { auditGenesis?.(ctx, { action: 'agent.allowance.grant', world, agent, amount: result.amount }); }
        catch { /* 审计失败不影响已发放 */ }
    }
    const economy = resolveEconomy(worldDir(world));
    return {
        status: 200,
        body: {
            ok: true, world, agent,
            allowance: allowanceView(meta, economy),
            ...(grant ? { grant } : {}),
        },
    };
}
