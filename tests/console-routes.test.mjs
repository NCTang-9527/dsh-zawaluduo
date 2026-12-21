/**
 * T57 控制台 handler 抽取起步：直接单测已抽到 plugin/routes.mjs 的纯 payload 构建器。
 * 覆盖 /health、GET /models、GET /config 三路；依赖全部注入，不需要 DSH。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import {
    applyAgentDelete, applyAgentAllowancePost, buildAgentAllowanceResponse, allowanceView, applyAgentModel, applyBrowseMkdir, applyChroniclePromote, applyClockPost, applyConfigModel, applyEconomyPost, applyFilePut, applyMapPost, applyMemorySettingsPost, applySessionHealthPost, applyPostCreate, applyPostDelete, applyPrimaryAgentPost, applyWorldFieldsPost, applyRootConfig, applySchedulePost, buildAgentDetailResponse, buildAgentStatusResponse, buildAgentWorldResponse, buildAlbumResponse, buildAuditResponse, buildBrowseResponse, buildCheckpointResponse, buildChroniclePostResponse, buildChronicleRefResponse, buildChronicleResponse, buildClockGetResponse, buildConfigPayload, buildDiaryResponse, buildEconomyResponse, buildFileGetResponse, buildHealthPayload, buildMapGetResponse, buildMemorySettingsResponse, buildModelsPayload, buildPromptResponse, buildPromptTurnResponse, buildRosterRouteResponse, buildScheduleResponse, buildServicesResponse, buildSessionHealthResponse, buildTimeResponse, buildWatchResponse, buildWorldResponse, buildWorldsResponse, handleAgentCreate, handleAgentSay, handleAgentSession, handleAgentStop, handleAgentWake, handleChronicleRun, handleClockRun, handlePersona, handleScheduleRun, handleServiceToggle, handleWatchPost, handleWatchWake, handleWorldCreate, handleWorldStart, handleWorldStop, invokePhotoGet,
} from '../plugin/routes.mjs';

const NOW = Date.parse('2026-12-15T12:00:00Z');

function healthDeps({ root = '', isolation = undefined, faults = [], after = undefined, now = NOW } = {}) {
    let calls = 0;
    let reconciles = 0;
    const deps = {
        baseRoot: () => root,
        readJson: (file) => (file === join('/fake/data', 'tool-isolation.json') ? isolation : undefined),
        layoutDataDir: () => '/fake/data',
        healthFaults: () => {
            calls += 1;
            return { faults: calls > 1 && after !== undefined ? after : faults, checkedAt: new Date(now).toISOString() };
        },
        reconcileAllCities: () => { reconciles += 1; },
        now,
    };
    return { deps, stats: () => ({ calls, reconciles }) };
}

test('T57 /health payload：无根目录 → ok:true、faults:[]、toolIsolation unknown', () => {
    const { deps, stats } = healthDeps();
    const payload = buildHealthPayload(deps);
    assert.deepEqual(payload, { ok: true, checkedAt: '2026-12-15T12:00:00.000Z', toolIsolation: 'unknown', faults: [] });
    assert.deepEqual(stats(), { calls: 0, reconciles: 0 });
});

test('T57 /health payload：有根目录读隔离模式与健康故障，faults 为空才 ok:true', () => {
    const { deps } = healthDeps({ root: '/world-root', isolation: { mode: 'guard' }, faults: [] });
    const payload = buildHealthPayload(deps);
    assert.equal(payload.ok, true);
    assert.equal(payload.toolIsolation, 'guard');
    assert.deepEqual(payload.faults, []);
    assert.equal(payload.checkedAt, '2026-12-15T12:00:00.000Z');
});

test('T57 /health payload：有故障 → ok:false，故障列表原样保留，不误触发对账', () => {
    const faults = [{ key: 'wake:timeout', text: '唤醒超时' }];
    const { deps, stats } = healthDeps({ root: '/world-root', faults });
    const payload = buildHealthPayload(deps);
    assert.equal(payload.ok, false);
    assert.deepEqual(payload.faults, faults);
    assert.equal(stats().reconciles, 0);
});

test('T57 /health payload：city:reconcile 故障 → 就地复核一次并重读，修好则 ok:true', () => {
    const before = [{ key: 'city:reconcile', text: '账不平' }];
    const { deps, stats } = healthDeps({ root: '/world-root', faults: before, after: [] });
    const payload = buildHealthPayload(deps);
    assert.equal(payload.ok, true);
    assert.deepEqual(payload.faults, []);
    assert.deepEqual(stats(), { calls: 2, reconciles: 1 });
});

test('T57 GET /models payload：汇总多 provider，某 provider 取列表失败只跳过它', async () => {
    const llm = {
        listProviders: () => [{ id: 'p1' }, { id: 'p2' }],
        listModels: async (id) => {
            if (id === 'p1')
                return [{ id: 'm1', name: '模型一' }, { id: 'm2' }];
            throw new Error('provider down');
        },
    };
    const payload = await buildModelsPayload({ llm, loadRootConfig: () => ({ model: 'p1/m1' }) });
    assert.deepEqual(payload, {
        models: [{ provider: 'p1', model: 'm1', name: '模型一' }, { provider: 'p1', model: 'm2', name: 'm2' }],
        current: 'p1/m1',
    });
});

test('T57 GET /models payload：没有 llm / 没有配置 → 空目录 current:null，不抛', async () => {
    assert.deepEqual(await buildModelsPayload({ llm: undefined, loadRootConfig: () => null }), { models: [], current: null });
    assert.deepEqual(await buildModelsPayload({ llm: { listProviders: () => { throw new Error('no llm'); } }, loadRootConfig: () => null }), { models: [], current: null });
});

test('T57 GET /config payload：未配置 → configured:false、root:null、白名单空、给建议目录', () => {
    const payload = buildConfigPayload({ config: null, homeDir: () => '/home/alice' });
    assert.deepEqual(payload, { configured: false, root: null, allowedRoots: [], suggestion: join('/home/alice', 'zawaluduo') });
});

test('T57 GET /config payload：已配置只回 root/allowedRoots，不泄露其他字段', () => {
    const payload = buildConfigPayload({
        config: { root: '/worlds', allowedRoots: ['/worlds', '/backup'], secret: 'MUST_NOT_LEAK', model: 'x' },
        homeDir: () => '/home/alice',
    });
    assert.deepEqual(payload, {
        configured: true,
        root: '/worlds',
        allowedRoots: ['/worlds', '/backup'],
        suggestion: join('/home/alice', 'zawaluduo'),
    });
    assert.ok(!JSON.stringify(payload).includes('MUST_NOT_LEAK'));
});

function timeDeps(overrides = {}) {
    const calls = { blocks: [], seen: [] };
    const deps = {
        params: new URLSearchParams(),
        baseRoot: () => '/root',
        listWorlds: () => ['w1', 'w2'],
        validId: (value) => /^[\w.-]+$/.test(value),
        listAgents: (world) => world === 'w1'
            ? [{ id: 'alice', name: '阿狸' }, { id: 'bob', name: '阿布' }]
            : [],
        timeBlockFor: (world, agent, now, options) => {
            calls.blocks.push({ world, agent, now, options });
            return { kind: 'day', gapMs: 1234, text: `${agent} 的时段` };
        },
        readSeen: (world, agent) => {
            calls.seen.push({ world, agent });
            return agent === 'alice' ? '2026-12-15T08:00:00Z' : null;
        },
        now: new Date('2026-12-15T12:00:00Z'),
        ...overrides,
    };
    return { deps, calls };
}

test('T57 GET /time 响应：无根目录 → 409 CONFIG_REQUIRED，不列任何人', () => {
    const { deps, calls } = timeDeps({ baseRoot: () => '' });
    assert.deepEqual(buildTimeResponse(deps), { status: 409, body: { error: 'CONFIG_REQUIRED' } });
    assert.equal(calls.blocks.length, 0);
});

test('T57 GET /time 响应：world 非法 → 400 BAD_WORLD', () => {
    const { deps } = timeDeps({ params: new URLSearchParams('world=../bad') });
    assert.deepEqual(buildTimeResponse(deps), { status: 400, body: { error: 'BAD_WORLD' } });
});

test('T57 GET /time 响应：不传 world 用第一个世界；agent 过滤；now 固定可断言', () => {
    const { deps, calls } = timeDeps({ params: new URLSearchParams('agent=alice') });
    const result = buildTimeResponse(deps);
    assert.equal(result.status, 200);
    assert.equal(result.body.world, 'w1');
    assert.equal(result.body.now, '2026-12-15T12:00:00.000Z');
    assert.deepEqual(result.body.agents, [{
        agent: 'alice', name: '阿狸', kind: 'day', gapMs: 1234,
        lastSeenAt: '2026-12-15T08:00:00Z', text: 'alice 的时段',
    }]);
    assert.deepEqual(calls.blocks, [{ world: 'w1', agent: 'alice', now: deps.now, options: { dryRun: true } }]);
});

test('T57 GET /time 响应：不传 agent 列全员，未见过的 lastSeenAt 为 null', () => {
    const { deps } = timeDeps();
    const result = buildTimeResponse(deps);
    assert.equal(result.body.agents.length, 2);
    assert.equal(result.body.agents[0].lastSeenAt, '2026-12-15T08:00:00Z');
    assert.equal(result.body.agents[1].lastSeenAt, null);
    assert.equal(result.body.agents[1].text, 'bob 的时段');
});

test('T57 POST /config/model：无配置 → 409 CONFIG_REQUIRED，不保存', () => {
    let saved = 0;
    const result = applyConfigModel({ config: null, body: { provider: 'p', model: 'm' }, saveRootConfig: () => { saved += 1; } });
    assert.deepEqual(result, { status: 409, body: { error: 'CONFIG_REQUIRED' } });
    assert.equal(saved, 0);
});

test('T57 POST /config/model：缺 provider 或 model → 400 BAD_MODEL，不保存', () => {
    for (const body of [{}, { provider: 'p' }, { model: 'm' }, { provider: '  ', model: 'm' }]) {
        let saved = 0;
        const result = applyConfigModel({ config: { root: '/r' }, body, saveRootConfig: () => { saved += 1; } });
        assert.deepEqual(result, { status: 400, body: { error: 'BAD_MODEL' } });
        assert.equal(saved, 0);
    }
});

test('T57 POST /config/model：trim 后保存，保留其他配置；带 reasoningEffort 时写进模型但响应只回 provider/model', () => {
    const saved = [];
    const result = applyConfigModel({
        config: { root: '/r', allowedRoots: ['/r'], model: 'old' },
        body: { provider: ' p1 ', model: ' m1 ', reasoningEffort: 'high' },
        saveRootConfig: (next) => saved.push(next),
    });
    assert.deepEqual(result, { status: 200, body: { ok: true, model: { provider: 'p1', model: 'm1' } } });
    assert.equal(saved.length, 1);
    assert.deepEqual(saved[0], {
        root: '/r', allowedRoots: ['/r'], model: { provider: 'p1', model: 'm1', reasoningEffort: 'high' },
    });
});

test('T57 POST /config/model：不带 reasoningEffort 时不凭空写入该字段', () => {
    const saved = [];
    applyConfigModel({
        config: { root: '/r', model: { provider: 'old', model: 'old', reasoningEffort: 'low' } },
        body: { provider: 'p2', model: 'm2' },
        saveRootConfig: (next) => saved.push(next),
    });
    assert.deepEqual(saved[0].model, { provider: 'p2', model: 'm2' });
});

function rootDeps(overrides = {}) {
    const state = { made: [], saved: [] };
    return {
        state,
        deps: {
            body: { root: '/new-root' },
            resolve: (raw) => `RESOLVED:${raw}`,
            mkdirSync: (dir) => state.made.push(dir),
            loadRootConfig: () => ({ root: '/old-root', allowedRoots: ['/old-root', '/backup'], model: { provider: 'old', model: 'm' } }),
            saveRootConfig: (next) => state.saved.push(next),
            ...overrides,
        },
    };
}

test('T57 POST /config：相对路径/空 root → 400 BAD_ROOT，不建目录不保存', () => {
    for (const root of ['', '   ', 'relative/path', './x']) {
        const { deps, state } = rootDeps({ body: { root } });
        assert.deepEqual(applyRootConfig(deps), { status: 400, body: { error: 'BAD_ROOT', message: '请填一个绝对路径' } });
        assert.equal(state.made.length, 0);
        assert.equal(state.saved.length, 0);
    }
});

test('T57 POST /config：mkdir 失败 → 400 ROOT_UNWRITABLE，不保存', () => {
    const { deps, state } = rootDeps({ mkdirSync: () => { throw new Error('EACCES'); } });
    assert.deepEqual(applyRootConfig(deps), { status: 400, body: { error: 'ROOT_UNWRITABLE', message: '这个路径建不了目录' } });
    assert.equal(state.saved.length, 0);
});

test('T57 POST /config：合法 root 保存并保留 allowedRoots；无新 model 时沿用 previous.model', () => {
    const { deps, state } = rootDeps();
    const result = applyRootConfig(deps);
    assert.deepEqual(result, {
        status: 200,
        body: { ok: true, root: 'RESOLVED:/new-root', model: { provider: 'old', model: 'm' } },
    });
    assert.deepEqual(state.made, ['RESOLVED:/new-root']);
    assert.deepEqual(state.saved, [{
        root: 'RESOLVED:/new-root', allowedRoots: ['/old-root', '/backup'], model: { provider: 'old', model: 'm' },
    }]);
});

test('T57 POST /config：新 model 形状合法才覆盖，可带 reasoningEffort；非法形状回退 previous', () => {
    const valid = rootDeps({ body: { root: 'D:\\Worlds\\x', model: { provider: 'p', model: 'm', reasoningEffort: 'high' } } });
    const result = applyRootConfig(valid.deps);
    assert.deepEqual(result.body.model, { provider: 'p', model: 'm', reasoningEffort: 'high' });
    assert.deepEqual(valid.state.saved[0].model, { provider: 'p', model: 'm', reasoningEffort: 'high' });
    assert.deepEqual(valid.state.saved[0].allowedRoots, ['/old-root', '/backup']);
    const invalid = rootDeps({ body: { root: '/new-root', model: { provider: 'p' } } });
    assert.deepEqual(applyRootConfig(invalid.deps).body.model, { provider: 'old', model: 'm' });
});

function browseDeps(overrides = {}) {
    const made = [];
    return {
        made,
        deps: {
            body: { path: '/base', name: '新目录' },
            join: (...parts) => parts.join('/'),
            resolve: (p) => p,
            mkdirSync: (dir, opts) => made.push({ dir, opts }),
            ...overrides,
        },
    };
}

test('T57 POST /browse/mkdir：空/相对段/点/非法字符的文件夹名 → 400 BAD_NAME，不建目录', () => {
    for (const name of ['', '.', '..', 'a/b', 'a:b', 'a*b', 'a?b', 'a<b', 'a|b', '"x']) {
        const { deps, made } = browseDeps({ body: { path: '/base', name } });
        assert.deepEqual(applyBrowseMkdir(deps), { status: 400, body: { error: 'BAD_NAME', message: '文件夹名不合法' } });
        assert.equal(made.length, 0, `name=${JSON.stringify(name)} 不应建目录`);
    }
    const { deps, made } = browseDeps({ body: { path: '', name: 'ok' } });
    assert.equal(applyBrowseMkdir(deps).status, 400);
    assert.equal(made.length, 0);
});

test('T57 POST /browse/mkdir：mkdir 失败 → 400 MKDIR_FAILED', () => {
    const { deps } = browseDeps({ mkdirSync: () => { throw new Error('EACCES'); } });
    assert.deepEqual(applyBrowseMkdir(deps), { status: 400, body: { error: 'MKDIR_FAILED', message: '建不了这个文件夹' } });
});

test('T57 POST /browse/mkdir：合法名递归建目录并回 201+路径', () => {
    const { deps, made } = browseDeps({ body: { path: ' /base ', name: ' 新目录 ' } });
    assert.deepEqual(applyBrowseMkdir(deps), { status: 201, body: { ok: true, path: '/base/新目录' } });
    assert.deepEqual(made, [{ dir: '/base/新目录', opts: { recursive: true } }]);
});

function agentWorldDeps(overrides = {}) {
    const files = {
        '/root/w1/turn-alice.json': { ap: 7, openedAt: 't0', closedAt: null, place: 'dock' },
        '/root/w1/presence.json': { alice: { place: 'shop' } },
        '/root/w1/map.json': { places: [{ id: 'shop', name: '粮店' }, { id: 'dock', name: '码头' }] },
        '/homes/w1/alice/status.json': { rice: 3, money: 20, stamps: 2 },
    };
    return {
        deps: {
            params: new URLSearchParams('world=w1&agent=alice'),
            validId: (v) => /^[\w.-]+$/.test(v),
            agentDir: (world, id) => `/homes/${world}/${id}`,
            readJsonSafe: (file) => files[file],
            layoutTurnFile: (root, world, id) => `${root}/${world}/turn-${id}.json`,
            baseRoot: () => '/root',
            worldPath: (world, name) => `/root/${world}/${name}`,
            join: (...parts) => parts.join('/'),
            ...overrides,
        },
    };
}

test('T57 GET /agent-world：缺/非法 agent → 400 agent required', () => {
    const { deps } = agentWorldDeps({ params: new URLSearchParams('world=w1') });
    assert.deepEqual(buildAgentWorldResponse(deps), { status: 400, body: { error: 'agent required' } });
});

test('T57 GET /agent-world：presence 优先于 turn.place，聚合 AP/开关/米钱邮票', () => {
    const { deps } = agentWorldDeps();
    assert.deepEqual(buildAgentWorldResponse(deps), {
        status: 200,
        body: { agent: 'alice', place: { id: 'shop', name: '粮店' }, ap: 7, turnOpen: true, rice: 3, money: 20, stamps: 2 },
    });
});

test('T57 GET /agent-world：无 presence 回退 turn.place；未知地点/缺状态字段为 null', () => {
    const { deps } = agentWorldDeps({
        params: new URLSearchParams('world=w1&agent=alice'),
        readJsonSafe: (file) => (file.endsWith('presence.json') ? {} : file.endsWith('status.json') ? {} : file.endsWith('map.json') ? { places: [{ id: 'dock', name: '码头' }] } : file.endsWith('turn-alice.json') ? { ap: 'bad', openedAt: 't0', closedAt: 't1', place: 'dock' } : undefined),
    });
    assert.deepEqual(buildAgentWorldResponse(deps), {
        status: 200,
        body: { agent: 'alice', place: { id: 'dock', name: '码头' }, ap: null, turnOpen: false, rice: null, money: null, stamps: null },
    });
});

test('T57 GET /agent-status：非法 agent → 400 agent required', async () => {
    const result = await buildAgentStatusResponse({
        world: 'w1', agent: '../bad', validId: (v) => /^[\w.-]+$/.test(v), agentDir: () => '', readJson: () => undefined,
        join: (...p) => p.join('/'), sessionStatus: async () => ({}), ctx: {},
    });
    assert.deepEqual(result, { status: 400, body: { error: 'agent required' } });
});

test('T57 GET /agent-status：有 agent.json 用元信息，缺失回退 {id,name=id}，session 异步结果原样返回', async () => {
    const seen = [];
    const base = {
        world: 'w1', agent: 'alice', validId: () => true, agentDir: () => '/homes/w1/alice',
        join: (...p) => p.join('/'), sessionStatus: async (ctx, home, meta) => { seen.push({ ctx, home, meta }); return { state: 'idle' }; }, ctx: { marker: 1 },
    };
    const withMeta = await buildAgentStatusResponse({ ...base, readJson: () => ({ id: 'alice', name: '阿狸' }) });
    assert.deepEqual(withMeta, { status: 200, body: { id: 'alice', meta: { id: 'alice', name: '阿狸' }, session: { state: 'idle' } } });
    const noMeta = await buildAgentStatusResponse({ ...base, readJson: () => undefined });
    assert.deepEqual(noMeta.body.meta, { id: 'alice', name: 'alice' });
    assert.deepEqual(seen[0], { ctx: { marker: 1 }, home: '/homes/w1/alice', meta: { id: 'alice', name: '阿狸' } });
});

function agentModelDeps(overrides = {}) {
    const writes = [];
    return {
        writes,
        deps: {
            body: { world: 'w1', agent: 'alice', provider: 'p', model: 'm', reasoningEffort: 'high' },
            baseRoot: () => '/root', validId: (v) => /^[\w.-]+$/.test(v), agentDir: () => '/homes/w1/alice',
            layoutHomeFile: () => '/root/w1/homes/alice/agent.json', existsSync: () => true,
            readJson: () => ({ id: 'alice', name: '阿狸', model: 'old' }),
            writeFileSync: (file, text) => writes.push({ file, text }),
            sessionStatus: async () => ({ valid: true, id: 's1' }),
            ctx: { get: (name) => (name === 'sessionController' ? { selectModel: async () => {} } : undefined) },
            ...overrides,
        },
    };
}

test('T57 POST /agent-model：无根409 / 非法模型400 / agent.json 不存在404，均不写盘', async () => {
    for (const [override, status, error] of [
        [{ baseRoot: () => '' }, 409, 'CONFIG_REQUIRED'],
        [{ body: { world: 'w1', agent: 'alice', provider: 'p' } }, 400, 'BAD_MODEL'],
        [{ existsSync: () => false }, 404, 'NOT_FOUND'],
    ]) {
        const { deps, writes } = agentModelDeps(override);
        const result = await applyAgentModel(deps);
        assert.equal(result.status, status);
        assert.equal(result.body.error, error);
        assert.equal(writes.length, 0);
    }
});

test('T57 POST /agent-model：写入 meta.model（保留其他字段），会话有效则切换并 applied:true', async () => {
    const switched = [];
    const { deps, writes } = agentModelDeps({ ctx: { get: () => ({ selectModel: async (arg) => switched.push(arg) }) } });
    const result = await applyAgentModel(deps);
    assert.deepEqual(result, { status: 200, body: { ok: true, model: { provider: 'p', model: 'm', reasoningEffort: 'high' }, applied: true } });
    assert.equal(writes.length, 1);
    assert.equal(writes[0].file, '/root/w1/homes/alice/agent.json');
    assert.deepEqual(JSON.parse(writes[0].text), { id: 'alice', name: '阿狸', model: { provider: 'p', model: 'm', reasoningEffort: 'high' } });
    assert.deepEqual(switched, [{ sessionId: 's1', provider: 'p', model: 'm', reasoningEffort: 'high' }]);
});

test('T57 POST /agent-model：会话无效或 selectModel 抛错 → 配置仍已写，applied:false 不抛', async () => {
    const invalid = agentModelDeps({ sessionStatus: async () => ({ valid: false }) });
    const r1 = await applyAgentModel(invalid.deps);
    assert.equal(r1.status, 200);
    assert.equal(r1.body.applied, false);
    assert.equal(invalid.writes.length, 1);
    const throwing = agentModelDeps({ ctx: { get: () => ({ selectModel: async () => { throw new Error('no session'); } }) } });
    const r2 = await applyAgentModel(throwing.deps);
    assert.equal(r2.body.applied, false);
    assert.equal(throwing.writes.length, 1);
});

test('T57 GET /world：聚合元信息/成员/lore/worldDoc/places（T73 起不再有 roomDocs），places 来自只读投影', () => {
    const projected = [];
    const body = buildWorldResponse({
        world: 'w1',
        listAgents: () => [{ id: 'alice', name: '阿狸' }],
        worldFileList: () => ({ lore: ['a.md'] }),
        placesForOverview: (map) => { projected.push(map); return [{ id: 'shop', name: '粮店', kind: 'shop' }]; },
        readJsonSafe: () => ({ places: [{ id: 'shop', name: '粮店', kind: 'shop', secret: 1 }] }),
        worldPath: (world, name) => `/${world}/${name}`,
        worldMeta: () => ({ id: 'w1', name: '测试世界', state: 'running' }),
        worldDocInfo: () => ({ title: '设定', words: 10 }),
        primaryAgent: 'alice',
    });
    assert.deepEqual(body, {
        id: 'w1', name: '测试世界', state: 'running',
        primaryAgent: 'alice',
        agents: [{ id: 'alice', name: '阿狸' }],
        lore: ['a.md'], worldDoc: { title: '设定', words: 10 },
        places: [{ id: 'shop', name: '粮店', kind: 'shop' }],
    });
    assert.deepEqual(projected, [{ places: [{ id: 'shop', name: '粮店', kind: 'shop', secret: 1 }] }]);
    assert.ok(!JSON.stringify(body).includes('secret'));
});

test('T57 GET /world：map.json 缺失时 placesForOverview(undefined) 仍返回空数组，不抛', () => {
    const body = buildWorldResponse({
        world: 'w1', listAgents: () => [], worldFileList: () => ({ lore: [] }),
        placesForOverview: (map) => (map?.places ?? []), readJsonSafe: () => undefined,
        worldPath: () => '', worldMeta: () => ({ id: 'w1' }), worldDocInfo: () => ({ title: '', words: 0 }),
    });
    assert.deepEqual(body.places, []);
});

test('T6.11 POST /world：只接受存在的角色；写入 settings.primaryAgent 并审计；同值不重复写', () => {
    const writes = [];
    const audits = [];
    const base = {
        world: 'w1', body: { primaryAgent: 'bob' },
        listAgents: () => [{ id: 'alice' }, { id: 'bob' }],
        readJsonSafe: () => ({ beatTimes: ['08:00'], primaryAgent: 'alice', economy: { allowance: 50 } }),
        worldPath: (world, name) => `/${world}/${name}`,
        writeFileAtomic: (file, text) => writes.push({ file, text }),
        auditGenesis: (ctx, entry) => audits.push({ ctx, entry }), ctx: { marker: 1 },
    };
    const ok = applyPrimaryAgentPost(base);
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.body, { ok: true, primaryAgent: 'bob', changed: true, previous: 'alice' });
    assert.equal(writes.length, 1);
    assert.equal(writes[0].file, '/w1/settings.json');
    assert.equal(JSON.parse(writes[0].text).primaryAgent, 'bob');
    assert.equal(JSON.parse(writes[0].text).beatTimes[0], '08:00', '保留其他设置');
    assert.deepEqual(audits, [{ ctx: { marker: 1 }, entry: { action: 'world.primary.set', world: 'w1', agent: 'bob', previous: 'alice' } }]);

    const bad = applyPrimaryAgentPost({ ...base, body: { primaryAgent: 'nobody' } });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error, 'UNKNOWN_AGENT');
    const same = applyPrimaryAgentPost({ ...base, body: { primaryAgent: 'alice' } });
    assert.deepEqual(same.body, { ok: true, primaryAgent: 'alice', changed: false, previous: 'alice' });
    assert.equal(writes.length, 1);
    assert.equal(audits.length, 1);
});

test('T57 GET /services：异步 serviceStates 原样包进 services，world 正确传入', async () => {
    const seen = [];
    const result = await buildServicesResponse({
        world: 'w1',
        serviceStates: async (world) => { seen.push(world); return [{ id: 'gateway', status: 'running' }]; },
    });
    assert.deepEqual(result, { status: 200, body: { services: [{ id: 'gateway', status: 'running' }] } });
    assert.deepEqual(seen, ['w1']);
});

test('T57 POST /clock/run：成功前先记审计（world 空归一 null），force:true，回200', async () => {
    const audits = [];
    const calls = [];
    const result = await handleClockRun({
        world: '', auditGenesis: (ctx, entry) => audits.push({ ctx, entry }), ctx: { marker: 1 },
        runClock: async (ctx, options) => { calls.push({ ctx, options }); return { ok: true, results: [] }; },
    });
    assert.deepEqual(audits, [{ ctx: { marker: 1 }, entry: { action: 'clock.run', world: null } }]);
    assert.deepEqual(calls, [{ ctx: { marker: 1 }, options: { force: true } }]);
    assert.deepEqual(result, { status: 200, body: { ok: true, results: [] } });
});

test('T57 POST /clock/run：runClock 返回 ok:false → 409，body 原样；world 传入审计', async () => {
    const audits = [];
    const result = await handleClockRun({
        world: 'w1', auditGenesis: (ctx, entry) => audits.push(entry), ctx: {},
        runClock: async () => ({ ok: false, error: 'BUDGET' }),
    });
    assert.deepEqual(audits, [{ action: 'clock.run', world: 'w1' }]);
    assert.deepEqual(result, { status: 409, body: { ok: false, error: 'BUDGET' } });
});

function sessionHealthDeps(overrides = {}) {
    return {
        requestedWorld: '', world: '', baseRoot: () => '/root', listWorlds: () => ['w1'], validId: (v) => /^[\w.-]+$/.test(v),
        loadSettings: () => ({ autoReconnect: true, reconnectLimit: 3 }),
        sessionHealthReport: async (ctx, world) => [{ agent: 'alice', world, state: 'ok' }], ctx: { marker: 1 }, ...overrides,
    };
}

test('T57 GET /session-health：无根409 / world非法400', async () => {
    assert.deepEqual(await buildSessionHealthResponse(sessionHealthDeps({ baseRoot: () => '' })), { status: 409, body: { error: 'CONFIG_REQUIRED' } });
    assert.deepEqual(await buildSessionHealthResponse(sessionHealthDeps({ requestedWorld: '../bad' })), { status: 400, body: { error: 'BAD_WORLD' } });
});

test('T57 GET /session-health：query 优先，否则全局 world，再否则首个世界；报告异步原样', async () => {
    const r1 = await buildSessionHealthResponse(sessionHealthDeps({ requestedWorld: 'w2' }));
    assert.deepEqual(r1, { status: 200, body: { world: 'w2', autoReconnect: true, reconnectLimit: 3, agents: [{ agent: 'alice', world: 'w2', state: 'ok' }] } });
    const r2 = await buildSessionHealthResponse(sessionHealthDeps({ requestedWorld: null, world: 'w3' }));
    assert.equal(r2.body.world, 'w3');
    const r3 = await buildSessionHealthResponse(sessionHealthDeps({ requestedWorld: null, world: '' }));
    assert.equal(r3.body.world, 'w1');
});

function auditDeps(overrides = {}) {
    return {
        wanted: '', baseRoot: () => '/root', auditDays: () => ['2026-12-14', '2026-12-15'], localDay: () => '2026-12-16',
        readAudit: (root, day) => [{ action: 'world.create', day }, { action: 'read_file', day }, null, { action: 'agent.create', day }],
        needsAudit: (action) => action === 'world.create' || action === 'agent.create', ...overrides,
    };
}

test('T57 GET /audit：无根409 / day 非法400', () => {
    assert.deepEqual(buildAuditResponse(auditDeps({ baseRoot: () => '' })), { status: 409, body: { error: 'CONFIG_REQUIRED' } });
    assert.deepEqual(buildAuditResponse(auditDeps({ wanted: '2026/12/15' })), { status: 400, body: { error: 'BAD_DAY', message: 'day 要写成 YYYY-MM-DD' } });
});

test('T57 GET /audit：day 优先→最近一天→今天；total 计全部非空行，genesis 只留创世动作', () => {
    const r = buildAuditResponse(auditDeps());
    assert.equal(r.status, 200);
    assert.equal(r.body.day, '2026-12-14');
    assert.equal(r.body.total, 4);
    assert.deepEqual(r.body.genesis.map((x) => x.action), ['world.create', 'agent.create']);
    const fallback = buildAuditResponse(auditDeps({ auditDays: () => [] }));
    assert.equal(fallback.body.day, '2026-12-16');
    const explicit = buildAuditResponse(auditDeps({ wanted: '2026-12-15' }));
    assert.equal(explicit.body.day, '2026-12-15');
    assert.equal(explicit.body.genesis[0].day, '2026-12-15');
});

function checkpointDeps(overrides = {}) {
    return {
        wantedWorld: '', wantedDay: '', baseRoot: () => '/root', listWorlds: () => ['w1'], validId: (v) => /^[\w.-]+$/.test(v),
        worldDir: (w) => `/worlds/${w}`, checkpointDays: () => ['2026-12-15', '2026-12-14'], dayPattern: /^\d{4}-\d{2}-\d{2}$/,
        readDayCheckpoint: (world, day) => ({ world, day, facts: ['a'] }), ...overrides,
    };
}

test('T57 GET /checkpoint：无根409 / world非法400 / day非法400', () => {
    assert.deepEqual(buildCheckpointResponse(checkpointDeps({ baseRoot: () => '' })), { status: 409, body: { error: 'CONFIG_REQUIRED' } });
    assert.deepEqual(buildCheckpointResponse(checkpointDeps({ wantedWorld: '../bad' })), { status: 400, body: { error: 'BAD_WORLD' } });
    assert.deepEqual(buildCheckpointResponse(checkpointDeps({ wantedDay: '2026/12/15' })), { status: 400, body: { error: 'BAD_DAY', message: 'day 要写成 YYYY-MM-DD' } });
});

test('T57 GET /checkpoint：默认首个世界/最近一天，读取结果原样；无天时 checkpoint:null 不读', () => {
    const r = buildCheckpointResponse(checkpointDeps());
    assert.deepEqual(r, { status: 200, body: { world: 'w1', days: ['2026-12-15', '2026-12-14'], day: '2026-12-15', checkpoint: { world: 'w1', day: '2026-12-15', facts: ['a'] } } });
    let reads = 0;
    const empty = buildCheckpointResponse(checkpointDeps({ checkpointDays: () => [], readDayCheckpoint: () => { reads += 1; } }));
    assert.deepEqual(empty.body, { world: 'w1', days: [], day: null, checkpoint: null });
    assert.equal(reads, 0);
    const explicit = buildCheckpointResponse(checkpointDeps({ wantedWorld: 'w2', wantedDay: '2026-12-14' }));
    assert.equal(explicit.body.world, 'w2');
    assert.equal(explicit.body.day, '2026-12-14');
});

test('T57 GET /worlds：根目录 + 每世界元信息与成员数（数组长度，不是名单）', () => {
    const body = buildWorldsResponse({
        baseRoot: () => '/root',
        listWorlds: () => ['w1', 'w2'],
        worldMeta: (id) => ({ id, name: `世界${id}`, state: 'stopped' }),
        listAgents: (id) => (id === 'w1' ? [{ id: 'alice' }, { id: 'bob' }] : []),
    });
    assert.deepEqual(body, {
        root: '/root',
        worlds: [
            { id: 'w1', name: '世界w1', state: 'stopped', agents: 2 },
            { id: 'w2', name: '世界w2', state: 'stopped', agents: 0 },
        ],
    });
});

test('T57 GET /diary：非法 agent 不读日记 → 404；无正文 → 404 no diary', () => {
    let reads = 0;
    const deps = { date: '2026-12-15', world: 'w1', validId: (v) => /^[\w.-]+$/.test(v), readDiary: () => { reads += 1; return '正文'; } };
    assert.deepEqual(buildDiaryResponse({ ...deps, agent: '../bad' }), { status: 404, body: { error: 'no diary' } });
    assert.equal(reads, 0);
    assert.deepEqual(buildDiaryResponse({ ...deps, agent: 'alice', readDiary: () => undefined }), { status: 404, body: { error: 'no diary' } });
});

test('T57 GET /diary：合法 agent 读到正文 → 200 {date,text}', () => {
    const seen = [];
    const result = buildDiaryResponse({
        date: '2026-12-15', agent: 'alice', world: 'w1', validId: () => true,
        readDiary: (...args) => { seen.push(args); return '# 日记\n今天很安静。'; },
    });
    assert.deepEqual(result, { status: 200, body: { date: '2026-12-15', text: '# 日记\n今天很安静。' } });
    assert.deepEqual(seen, [['w1', 'alice', '2026-12-15']]);
});

function postDeps(overrides = {}) {
    const appended = [];
    return {
        appended,
        deps: {
            agent: 'alice', body: { text: ' 你好 ', source: 'console' }, validId: (v) => /^[\w.-]+$/.test(v), world: 'w1',
            appendPost: (...args) => appended.push(args), readPosts: () => [{ index: 0, text: '你好' }], ...overrides,
        },
    };
}

test('T57 POST /posts：非法 agent / 空文本 / 超4000 → 400，不追加', () => {
    for (const [override, error] of [
        [{ agent: '../bad' }, 'agent required'],
        [{ body: { text: '   ' } }, 'text must be 1..4000'],
        [{ body: { text: 'x'.repeat(4001) } }, 'text must be 1..4000'],
    ]) {
        const { deps, appended } = postDeps(override);
        const result = applyPostCreate(deps);
        assert.equal(result.status, 400);
        assert.equal(result.body.error, error);
        assert.equal(appended.length, 0);
    }
});

test('T57 POST /posts：trim 正文、默认 source guest、显式 source 透传；201 回最新列表', () => {
    const { deps, appended } = postDeps();
    const result = applyPostCreate(deps);
    assert.deepEqual(result, { status: 201, body: { ok: true, posts: [{ index: 0, text: '你好' }] } });
    assert.deepEqual(appended, [['w1', 'alice', '你好', 'console']]);
    const guest = postDeps({ body: { text: '嗨' } });
    applyPostCreate(guest.deps);
    assert.deepEqual(guest.appended, [['w1', 'alice', '嗨', 'guest']]);
});

test('T57 DELETE /posts/<index>：非法 agent / 非整数 index / 删除失败 → 404 no such post，不读列表', () => {
    let reads = 0;
    const base = { validId: (v) => /^[\w.-]+$/.test(v), world: 'w1', deletePost: () => true, readPosts: () => { reads += 1; return []; } };
    for (const args of [{ agent: '../bad', index: 0 }, { agent: 'alice', index: 1.5 }, { agent: 'alice', index: -1, deletePost: () => false }]) {
        const result = applyPostDelete({ ...base, ...args });
        assert.deepEqual(result, { status: 404, body: { error: 'no such post' } });
    }
    assert.equal(reads, 0);
});

test('T57 DELETE /posts/<index>：删除成功 → 200 + 最新列表，参数原样传给 deletePost', () => {
    const calls = [];
    const result = applyPostDelete({
        agent: 'alice', index: 2, validId: () => true, world: 'w1',
        deletePost: (...args) => { calls.push(args); return true; },
        readPosts: (world, agent) => [{ index: 0, text: `${world}/${agent}` }],
    });
    assert.deepEqual(calls, [['w1', 'alice', 2]]);
    assert.deepEqual(result, { status: 200, body: { ok: true, posts: [{ index: 0, text: 'w1/alice' }] } });
});

function scheduleDeps(overrides = {}) {
    return {
        loadSchedule: () => ({ enabled: true, times: ['08:00', '20:00'], dailyBudget: 2 }),
        localDay: () => '2026-12-15',
        slotRuns: () => ({ '2026-12-15@08:00': [{ ok: true }] }),
        readSpend: () => ({ day: '2026-12-15', yuan: 0.5 }),
        nextClockAt: (time) => (time === '08:00' ? '2026-12-16T08:00:00' : '2026-12-15T20:00:00'), ...overrides,
    };
}

test('T57 GET /schedule：配置/今日花费/各时段运行结果/最早下次时间', () => {
    const body = buildScheduleResponse(scheduleDeps());
    assert.deepEqual(body, {
        enabled: true, times: ['08:00', '20:00'], dailyBudget: 2, today: '2026-12-15', spend: 0.5,
        runs: { '08:00': [{ ok: true }], '20:00': [] },
        nextRunAt: '2026-12-15T20:00:00',
    });
});

test('T57 GET /schedule：花费非今日归零；dailyBudget 缺省 null；无时段 nextRunAt undefined', () => {
    const body = buildScheduleResponse(scheduleDeps({
        loadSchedule: () => ({ enabled: false, times: [] }),
        readSpend: () => ({ day: '2026-12-14', yuan: 9 }),
    }));
    assert.equal(body.spend, 0);
    assert.equal(body.dailyBudget, null);
    assert.deepEqual(body.runs, {});
    assert.equal(body.nextRunAt, undefined);
});

function economyDeps(overrides = {}) {
    const seen = { migrated: [], preview: [], city: [] };
    return {
        seen,
        deps: {
            requestedWorld: ' w1 ', baseRoot: () => '/root', validId: (v) => /^[\w.-]+$/.test(v),
            layoutWorldDir: (root, world) => `${root}/worlds/${world}`, migrateEconomyShape: (dir) => seen.migrated.push(dir),
            resolveEconomy: (dir) => ({ rice: 10, stamp: 5, allowance: 20, dir }),
            readJsonSafe: (file) => (file.endsWith('shops.json') ? { 'rice-shop': { items: { rice: 12, stamp: 6 } } } : { beatTimes: ['08:00', '14:00', '20:00', '22:00'] }),
            layoutWorldFile: (root, world, name) => `${root}/${world}/${name}`,
            economyPreview: (economy, opts) => { seen.preview.push(opts); return { preview: economy.rice }; },
            ensureCity: (dir) => { seen.city.push(dir); return { wallet: 9 }; }, reconcileCity: () => ({ ok: true }), ...overrides,
        },
    };
}

test('T57 GET /economy：无根409 / world非法400，不迁移不解析', () => {
    for (const [override, status, error] of [[{ baseRoot: () => '' }, 409, 'CONFIG_REQUIRED'], [{ requestedWorld: '' }, 400, 'world required']]) {
        const { deps, seen } = economyDeps(override);
        const result = buildEconomyResponse(deps);
        assert.equal(result.status, status);
        assert.equal(result.body.error, error);
        assert.equal(seen.migrated.length, 0);
    }
});

test('T57 GET /economy：trim world、迁移/解析/预览/城主钱包聚合；beatTimes 决定 beatsPerDay', () => {
    const { deps, seen } = economyDeps();
    const result = buildEconomyResponse(deps);
    assert.equal(result.status, 200);
    assert.equal(result.body.dir, '/root/worlds/w1');
    assert.equal(result.body.beatsPerDay, 4);
    assert.deepEqual(result.body.shops, { rice: 12, stamp: 6 });
    assert.equal(result.body.rice, 12);
    assert.equal(result.body.stamp, 6);
    assert.deepEqual(result.body.preview, { preview: 10 });
    assert.deepEqual(result.body.city, { wallet: 9 });
    assert.deepEqual(result.body.reconcile, { ok: true });
    assert.deepEqual(seen.migrated, ['/root/worlds/w1']);
    assert.deepEqual(seen.preview, [{ beatsPerDay: 4 }]);
});

test('T57 GET /album：scope 默认 world；agent 范围要求合法 agent，否则 400；照片列表原样', () => {
    const calls = [];
    const photoList = (...args) => { calls.push(args); return ['a.png']; };
    assert.deepEqual(buildAlbumResponse({ scopeParam: null, agent: '', validId: () => true, world: 'w1', photoList }), { status: 200, body: { scope: 'world', photos: ['a.png'] } });
    assert.deepEqual(calls[0], ['w1', 'world', '']);
    assert.deepEqual(buildAlbumResponse({ scopeParam: 'agent', agent: '../bad', validId: (v) => /^[\w.-]+$/.test(v), world: 'w1', photoList }), { status: 400, body: { error: 'agent required' } });
    assert.equal(calls.length, 1);
    assert.deepEqual(buildAlbumResponse({ scopeParam: 'agent', agent: 'alice', validId: () => true, world: 'w1', photoList }).body.scope, 'agent');
});

test('T57 GET /chronicle：选日合法→用 query，否则最近一天，无天返回空；entries 只回 anchor/summary；lastDay 透传', () => {
    const base = {
        world: 'w1', dayPattern: /^\d{4}-\d{2}-\d{2}$/, chronicleDays: () => ['2026-12-15', '2026-12-14'],
        readChronicle: (world, day) => day === '2026-12-15' ? '- [a] 摘要一 | 2026-12-15@08:00 | c1' : '',
        parseEntries: (text) => text ? [{ anchor: 'c1', summary: '摘要一', secret: 'x' }] : [],
        readState: () => ({ lastDay: '2026-12-15' }), baseRoot: () => '/root',
    };
    const r = buildChronicleResponse({ ...base, wantedDay: null });
    assert.equal(r.status, 200);
    assert.equal(r.body.day, '2026-12-15');
    assert.equal(r.body.text, '- [a] 摘要一 | 2026-12-15@08:00 | c1');
    assert.deepEqual(r.body.entries, [{ anchor: 'c1', summary: '摘要一' }]);
    assert.equal(r.body.lastDay, '2026-12-15');
    assert.ok(!JSON.stringify(r.body).includes('"secret"'));
    const explicit = buildChronicleResponse({ ...base, wantedDay: '2026-12-14' });
    assert.equal(explicit.body.day, '2026-12-14');
    assert.equal(explicit.body.text, '');
    const badDay = buildChronicleResponse({ ...base, wantedDay: 'bad' });
    assert.equal(badDay.body.day, '2026-12-15', '非法 day 被忽略，回退最近一天');
    const none = buildChronicleResponse({ ...base, chronicleDays: () => [], wantedDay: null });
    assert.equal(none.body.day, null);
    assert.deepEqual(none.body.entries, []);
});

test('T57 POST /chronicle：恒 403 READ_ONLY；GET /chronicle/ref：BAD_REF400、other409、ok200', () => {
    assert.deepEqual(buildChroniclePostResponse(), { status: 403, body: { error: 'READ_ONLY', message: '编年史只能读；写入由观察者负责' } });
    const base = { ref: 'bad', baseRoot: () => '/root', world: 'w1' };
    assert.deepEqual(buildChronicleRefResponse({ ...base, readByRef: () => ({ ok: false, error: 'BAD_REF' }) }).status, 400);
    assert.equal(buildChronicleRefResponse({ ...base, readByRef: () => ({ ok: false, error: 'sourceChanged' }) }).status, 409);
    const ok = buildChronicleRefResponse({ ...base, readByRef: () => ({ ok: true, ref: 'bad', text: '原文', at: 't' }) });
    assert.deepEqual(ok, { status: 200, body: { ok: true, ref: 'bad', text: '原文', at: 't' } });
});

test('T57 GET /settings/memory：返回生效设置 + 下次生效说明，settings 原样传 memoryConfig', () => {
    const seen = [];
    const result = buildMemorySettingsResponse({ loadSettings: () => ({ s: 1 }), memoryConfig: (s) => { seen.push(s); return { recentTurns: 5 }; } });
    assert.equal(result.status, 200);
    assert.equal(result.body.recentTurns, 5);
    assert.match(result.body.note, /下一次注入生效/);
    assert.deepEqual(seen, [{ s: 1 }]);
});

test('T57 GET /map：world 非法→400，不读盘；合法 world→map.json 原对象或 null', () => {
    let reads = 0;
    const base = { validId: (v) => /^[\w.-]+$/.test(v), readJsonSafe: () => { reads += 1; return { places: [], secret: 1 }; }, worldPath: (w, n) => `/${w}/${n}` };
    assert.deepEqual(buildMapGetResponse({ ...base, world: '' }), { status: 400, body: { error: 'world required' } });
    assert.equal(reads, 0);
    const ok = buildMapGetResponse({ ...base, world: 'w1' });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.body, { map: { places: [], secret: 1 } });
    assert.deepEqual(buildMapGetResponse({ ...base, world: 'w1', readJsonSafe: () => undefined }).body, { map: null });
});

test('T57 GET /photo：透传 req/res/world/scope/agent/path 给 servePhoto，不自行 sendJson', () => {
    const calls = [];
    const req = { marker: 'req' }, res = { marker: 'res' };
    invokePhotoGet({ req, res, world: 'w1', scope: 'world', agent: 'alice', filePath: 'room/a.png', servePhoto: (...args) => calls.push(args) });
    assert.deepEqual(calls, [[req, res, 'w1', 'world', 'alice', 'room/a.png']]);
});

function mapPostDeps(overrides = {}) {
    const writes = [];
    return {
        writes,
        deps: {
            world: 'w1', body: { places: [{ id: 'home', name: '家', x: 0, y: 0 }, { id: 'shop', name: '店', x: 1, y: 0 }], roads: [] },
            validId: (v) => /^[\w.-]+$/.test(v), autoRoads: (places, roads) => ({ roads: [...roads, { from: 'home', to: 'shop', ap: 1 }, { from: 'shop', to: 'home', ap: 1 }], added: [{ from: 'home', to: 'shop', ap: 1 }] }),
            writeFileSync: (file, text, enc) => writes.push({ file, text, enc }), worldPath: (world, name) => `/${world}/${name}`, ...overrides,
        },
    };
}

test('T57 POST /map：world非法 / 缺数组 / 地点非法 / 重复地点 都回 400 且不写盘', async () => {
    const cases = [
        [{ world: '' }, 'world required'],
        [{ body: { places: null, roads: [] } }, 'BAD_MAP'],
        [{ body: { places: [{ id: 'BAD ID', name: 'x' }], roads: [] } }, 'BAD_PLACE'],
        [{ body: { places: [{ id: 'a', name: 'x' }, { id: 'a', name: 'y' }], roads: [] } }, 'DUP_PLACE'],
    ];
    for (const [override, error] of cases) {
        const { deps, writes } = mapPostDeps(override);
        const result = applyMapPost(deps);
        assert.equal(result.status, 400);
        assert.equal(result.body.error, error);
        assert.equal(writes.length, 0);
    }
});

test('T57 POST /map：道路未知点/自环/ap非法 → BAD_ROAD；重复无向路 → DUP_ROAD，不写盘', () => {
    const places = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
    for (const road of [{ from: 'a', to: 'x', ap: 1 }, { from: 'a', to: 'a', ap: 1 }, { from: 'a', to: 'b', ap: 0 }, { from: 'a', to: 'b', ap: 10 }, { from: 'a', to: 'b', ap: 1.5 }]) {
        const { deps, writes } = mapPostDeps({ body: { places, roads: [road] } });
        const result = applyMapPost(deps);
        assert.equal(result.status, 400);
        assert.equal(result.body.error, 'BAD_ROAD');
        assert.equal(writes.length, 0);
    }
    const dup = mapPostDeps({ body: { places, roads: [{ from: 'a', to: 'b', ap: 1 }, { from: 'b', to: 'a', ap: 2 }] } });
    assert.equal(applyMapPost(dup.deps).body.error, 'DUP_ROAD');
    assert.equal(dup.writes.length, 0);
});

test('T57 POST /map：合法保存写 map.json，start 默认首地点，自动补路数量回报', () => {
    const { deps, writes } = mapPostDeps();
    const result = applyMapPost(deps);
    assert.deepEqual(result, { status: 200, body: { ok: true, places: 2, roads: 2, roadsAdded: 1 } });
    assert.equal(writes.length, 1);
    assert.equal(writes[0].file, '/w1/map.json');
    assert.equal(writes[0].enc, 'utf8');
    assert.deepEqual(JSON.parse(writes[0].text), {
        start: 'home',
        places: [{ id: 'home', name: '家', x: 0, y: 0 }, { id: 'shop', name: '店', x: 1, y: 0 }],
        roads: [{ from: 'home', to: 'shop', ap: 1 }, { from: 'shop', to: 'home', ap: 1 }],
    });
});

test('T57 POST /map：显式 start 保留；空地点数组可保存（start undefined 被 JSON 丢弃）', () => {
    const { deps, writes } = mapPostDeps({ body: { places: [], roads: [], start: 'dock' } });
    const result = applyMapPost(deps);
    assert.equal(result.status, 200);
    assert.equal(result.body.places, 0);
    assert.equal(JSON.parse(writes[0].text).start, 'dock');
    const empty = mapPostDeps({ body: { places: [], roads: [] } });
    applyMapPost(empty.deps);
    assert.ok(!('start' in JSON.parse(empty.writes[0].text)));
});

test('T57 GET /roster：无根409、非法day400；默认day/全部世界，传world则仅该世界，参数传给 buildRosterView', () => {
    const seen = [];
    const base = {
        wantedDay: '', wantedWorld: '', localDay: () => '2026-12-16', baseRoot: () => '/root',
        buildRosterView: (args) => { seen.push(args); return { ok: true }; },
        listWorlds: () => ['w1', 'w2'], loadLegacySlots: () => ['legacy'], loadSchedule: () => ({ times: ['08:00', '20:00'] }), plannedBeats: (times) => times.map((t) => `beat-${t}`),
    };
    assert.equal(buildRosterRouteResponse({ ...base, baseRoot: () => '' }).status, 409);
    assert.equal(buildRosterRouteResponse({ ...base, wantedDay: '2026/12/16' }).status, 400);
    const r = buildRosterRouteResponse(base);
    assert.equal(r.status, 200);
    assert.deepEqual(seen[0], { root: '/root', day: '2026-12-16', worlds: ['w1', 'w2'], legacy: ['legacy'], plannedBeats: ['beat-08:00', 'beat-20:00'] });
    buildRosterRouteResponse({ ...base, wantedWorld: 'w2', wantedDay: '2026-12-15' });
    assert.deepEqual(seen[1], { root: '/root', day: '2026-12-15', worlds: ['w2'], legacy: ['legacy'], plannedBeats: ['beat-08:00', 'beat-20:00'] });
});

test('T57 POST /settings/memory：白名单键取 patch；深合并保留旧键；成功回 ok + memoryConfig', () => {
    const saved = [];
    const result = applyMemorySettingsPost({
        body: { turns: 6, keepDays: 12, secret: 'x', scope: undefined },
        readJson: () => ({ memory: { injectOn: ['wake'], keepDays: 9 }, other: 1 }),
        settingsFile: () => '/settings.json', saveSettings: (next) => saved.push(next),
        loadSettings: () => ({ marker: 1 }), memoryConfig: (s) => ({ turns: 6, keepDays: 12, marker: s.marker }),
    });
    assert.deepEqual(saved, [{ memory: { injectOn: ['wake'], keepDays: 12, turns: 6 } }]);
    assert.deepEqual(result, { status: 200, body: { ok: true, turns: 6, keepDays: 12, marker: 1 } });
});

test('T57 POST /settings/memory：saveSettings 抛错 → 400 BAD_MEMORY 带 message', () => {
    const result = applyMemorySettingsPost({
        body: { turns: 'bad' }, readJson: () => ({}), settingsFile: () => '/s.json',
        saveSettings: () => { throw new Error('turns 必须是非负整数'); }, loadSettings: () => ({}), memoryConfig: () => ({}),
    });
    assert.equal(result.status, 400);
    assert.equal(result.body.error, 'BAD_MEMORY');
    assert.match(result.body.message, /turns/);
});

test('T69 POST /session-health：布尔 + 0–50 整数校验；成功写盘并回生效值', () => {
    const saved = [];
    const ok = applySessionHealthPost({
        body: { autoReconnect: true, reconnectLimit: 3 },
        saveSettings: (patch) => saved.push(patch),
        loadSettings: () => ({ autoReconnect: true, reconnectLimit: 3 }),
    });
    assert.deepEqual(saved, [{ autoReconnect: true, reconnectLimit: 3 }]);
    assert.deepEqual(ok, { status: 200, body: { ok: true, autoReconnect: true, reconnectLimit: 3 } });
    assert.equal(applySessionHealthPost({ body: { autoReconnect: 'yes' }, saveSettings: () => {}, loadSettings: () => ({}) }).body.error, 'BAD_AUTO_RECONNECT');
    assert.equal(applySessionHealthPost({ body: { reconnectLimit: -1 }, saveSettings: () => {}, loadSettings: () => ({}) }).body.error, 'BAD_RECONNECT_LIMIT');
    assert.equal(applySessionHealthPost({ body: { reconnectLimit: 51 }, saveSettings: () => {}, loadSettings: () => ({}) }).body.error, 'BAD_RECONNECT_LIMIT');
    assert.equal(applySessionHealthPost({ body: {}, saveSettings: () => {}, loadSettings: () => ({}) }).body.error, 'EMPTY_PATCH');
});

test('T70 POST /session-health：owner 字段校验、合并保存、回生效值；GET 带回 owner', async () => {
    let stored = {};
    const saveSettings = (patch) => { stored = { ...stored, ...patch }; };
    const loadSettings = () => ({ autoReconnect: false, reconnectLimit: 2, ...stored });
    const r1 = applySessionHealthPost({ body: { owner: { enabled: true, name: '主人', aliases: ['城主'] } }, saveSettings, loadSettings });
    assert.equal(r1.status, 200);
    assert.equal(r1.body.owner.enabled, true);
    assert.deepEqual(r1.body.owner.aliases, ['城主']);
    assert.equal(r1.body.owner.relation, '');
    // 第二次只改 relation，其它字段保留
    const r2 = applySessionHealthPost({ body: { owner: { relation: '她唯一能说上话的人。' } }, saveSettings, loadSettings });
    assert.equal(r2.body.owner.enabled, true);
    assert.deepEqual(r2.body.owner.aliases, ['城主']);
    assert.equal(r2.body.owner.relation, '她唯一能说上话的人。');
    // 非法输入不写盘
    const before = JSON.stringify(stored);
    for (const owner of [null, [], 'x', { enabled: 'yes' }, { name: 3 }, { aliases: '城主' }, { aliases: [1] }]) {
        const bad = applySessionHealthPost({ body: { owner }, saveSettings, loadSettings });
        assert.equal(bad.status, 400);
        assert.equal(bad.body.error, 'BAD_OWNER');
    }
    assert.equal(JSON.stringify(stored), before);
    // GET /session-health 带 owner
    const got = await buildSessionHealthResponse({
        requestedWorld: '', world: 'w1', baseRoot: () => '/root', listWorlds: () => ['w1'], validId: () => true,
        loadSettings, sessionHealthReport: async () => [], ctx: {},
    });
    assert.equal(got.status, 200);
    assert.equal(got.body.owner.relation, '她唯一能说上话的人。');
    // 旧 loadSettings 没有 owner 时响应形状不变
    const legacy = await buildSessionHealthResponse({
        requestedWorld: '', world: 'w1', baseRoot: () => '/root', listWorlds: () => ['w1'], validId: () => true,
        loadSettings: () => ({ autoReconnect: true, reconnectLimit: 3 }), sessionHealthReport: async () => [], ctx: {},
    });
    assert.equal('owner' in legacy.body, false);
});

test('T57 GET /watch：无根409；无会话/无花费 → exists:false spend:null；有花费时 stepCost 折钱并保留原字段', () => {
    const base = {
        baseRoot: () => '/root', layoutWatchDir: () => '/root/watch', layoutDataDir: () => '/root/data', join: (...p) => p.join('/'),
        readJsonSafe: () => undefined, stepCost: () => 0.1234567, resolveModelSelection: () => ({ selection: { model: 'm' } }),
        chronicleDays: () => ['a', 'b'], world: 'w1',
    };
    assert.equal(buildWatchResponse({ ...base, baseRoot: () => '' }).status, 409);
    const empty = buildWatchResponse(base);
    assert.deepEqual(empty, { status: 200, body: { ok: true, exists: false, sessionId: null, home: '/root/watch', spend: null, chronicleDays: 2 } });
    const withSpend = buildWatchResponse({
        ...base,
        readJsonSafe: (file) => (file.endsWith('agent.json') ? { sessionId: 's1' } : { inputTokens: 10, outputTokens: 2, cacheReadTokens: 0 }),
    });
    assert.equal(withSpend.body.exists, true);
    assert.equal(withSpend.body.sessionId, 's1');
    assert.deepEqual(withSpend.body.spend, { inputTokens: 10, outputTokens: 2, cacheReadTokens: 0, yuan: 0.123457 });
    const stale = buildWatchResponse({
        ...base, today: '2026-12-18',
        readJsonSafe: (file) => (file.endsWith('agent.json') ? { sessionId: 's1' } : { day: '2026-12-17', inputTokens: 10, outputTokens: 2, cacheReadTokens: 0 }),
    });
    assert.equal(stale.body.spend, null, '跨天后旧 watch-spend 不能冒充今天');
    const fresh = buildWatchResponse({
        ...base, today: '2026-12-17',
        readJsonSafe: (file) => (file.endsWith('agent.json') ? { sessionId: 's1' } : { day: '2026-12-17', inputTokens: 10, outputTokens: 2, cacheReadTokens: 0 }),
    });
    assert.equal(fresh.body.spend.day, '2026-12-17');

    // 逐次明细：每次按自己的时刻与模型计价，而不是查询时刻
    const calls = [];
    const perCall = buildWatchResponse({
        ...base,
        today: '2026-12-17',
        stepCost: (usage, model, at) => { calls.push({ model, at: at instanceof Date ? at.toISOString() : at }); return 0.5; },
        readJsonSafe: (file) => (file.endsWith('agent.json') ? { sessionId: 's1' } : {
            day: '2026-12-17',
            inputTokens: 20, outputTokens: 4, cacheReadTokens: 0, calls: 2,
            calls_detail: [
                { at: '2026-12-17T01:00:00.000Z', model: 'm-flash', inputTokens: 10, outputTokens: 2, cacheReadTokens: 0 },
                { at: '2026-12-17T06:00:00.000Z', model: 'm-pro', inputTokens: 10, outputTokens: 2, cacheReadTokens: 0 },
            ],
        }),
    });
    assert.equal(perCall.body.spend.yuan, 1);
    assert.deepEqual(calls.map((c) => c.model), ['m-flash', 'm-pro'], '每次用自己的模型');
    assert.deepEqual(calls.map((c) => c.at), ['2026-12-17T01:00:00.000Z', '2026-12-17T06:00:00.000Z'], '每次用调用时刻，不用查询时刻');

    // 升级前的调用只有汇总、没有明细：差额必须补算，不能被漏掉
    const mixed = [];
    const withLegacy = buildWatchResponse({
        ...base,
        today: '2026-12-17',
        stepCost: (usage, model, at) => {
            mixed.push({ usage, at: at === undefined ? 'query-time' : (at instanceof Date ? at.toISOString() : at) });
            return (Number(usage.inputTokens) || 0) / 1000;
        },
        readJsonSafe: (file) => (file.endsWith('agent.json') ? { sessionId: 's1' } : {
            day: '2026-12-17',
            inputTokens: 100, outputTokens: 0, cacheReadTokens: 0, calls: 3,
            calls_detail: [{ at: '2026-12-17T01:00:00.000Z', model: 'm', inputTokens: 40, outputTokens: 0, cacheReadTokens: 0 }],
        }),
    });
    // 明细 40 按调用时刻 + 余数 60 按查询时刻 = 0.1
    assert.equal(withLegacy.body.spend.yuan, 0.1);
    assert.deepEqual(mixed.map((m) => m.usage.inputTokens), [40, 60], '明细与差额分别计价');
    assert.equal(mixed[1].at, 'query-time', '差额沿用查询时刻的旧口径');
});

function browseGetDeps(overrides = {}) {
    const readdirArgs = [];
    return {
        readdirArgs,
        deps: {
            requestedPath: '', loadRootConfig: () => ({ root: '/configured' }), homedir: () => '/home/u', homeDir: () => '/fallback',
            includeHidden: false, resolve: (p) => p, readdirSync: (dir, opts) => { readdirArgs.push({ dir, opts }); return [
                { name: 'b', isDirectory: () => true }, { name: 'A', isDirectory: () => true },
                { name: '.hidden', isDirectory: () => true }, { name: 'file.txt', isDirectory: () => false },
            ]; }, existsSync: (p) => p === 'C:\\' || p === 'D:\\', dirname: (p) => p === '/' ? '/' : '/parent', platform: 'win32', ...overrides,
        },
    };
}

test('T57 GET /browse：默认取配置根；只列目录并按不区分大小写排序；隐藏目录默认不列；Windows 盘符/父目录/home', () => {
    const { deps, readdirArgs } = browseGetDeps();
    const result = buildBrowseResponse(deps);
    assert.equal(result.status, 200);
    assert.equal(result.body.path, '/configured');
    assert.deepEqual(result.body.entries, ['A', 'b']);
    assert.equal(result.body.parent, '/parent');
    assert.deepEqual(result.body.drives, ['C:\\', 'D:\\']);
    assert.equal(result.body.home, '/fallback');
    assert.equal(readdirArgs[0].dir, '/configured');
    const hidden = buildBrowseResponse({ ...deps, includeHidden: true });
    assert.deepEqual(hidden.body.entries, ['.hidden', 'A', 'b']);
});

test('T57 GET /browse：resolve 抛错→400 BAD_PATH；读目录失败→400 UNREADABLE 含目标', () => {
    const bad = browseGetDeps({ resolve: () => { throw new Error('bad'); } });
    assert.deepEqual(buildBrowseResponse(bad.deps), { status: 400, body: { error: 'BAD_PATH' } });
    const unreadable = browseGetDeps({ readdirSync: () => { throw new Error('EACCES'); } });
    const r = buildBrowseResponse(unreadable.deps);
    assert.equal(r.status, 400);
    assert.equal(r.body.error, 'UNREADABLE');
    assert.match(r.body.message, /\/configured/);
});

function schedulePostDeps(overrides = {}) {
    const saved = [];
    const files = [];
    return {
        saved, files,
        deps: {
            body: { enabled: false, times: ['08:00', '20:00'], dailyBudget: 2 },
            timePattern: /^([01]\d|2[0-3]):[0-5]\d$/,
            readJsonSafe: () => ({ dailyBudget: 9, other: 'keep' }),
            settingsFile: () => '/settings.json', writeFileSync: (file, text, enc) => files.push({ file, text, enc }),
            saveSchedule: (patch) => saved.push(patch), ...overrides,
        },
    };
}

test('T57 POST /schedule：enabled 非布尔 / times 非1–6个HH:MM → 400 BAD_SCHEDULE，不保存', () => {
    for (const body of [{ enabled: 'yes' }, { times: [] }, { times: ['8:00'] }, { times: ['08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00'] }]) {
        const { deps, saved, files } = schedulePostDeps({ body });
        const result = applySchedulePost(deps);
        assert.equal(result.status, 400);
        assert.equal(result.body.error, 'BAD_SCHEDULE');
        assert.equal(saved.length + files.length, 0);
    }
});

test('T57 POST /schedule：合法 patch 保存 enabled/times；dailyBudget 数字写 settings 保留其他键', () => {
    const { deps, saved, files } = schedulePostDeps();
    assert.deepEqual(applySchedulePost(deps), { status: 200, body: { ok: true } });
    assert.deepEqual(saved, [{ enabled: false, times: ['08:00', '20:00'] }]);
    assert.equal(files.length, 1);
    assert.deepEqual(JSON.parse(files[0].text), { dailyBudget: 2, other: 'keep' });
});

test('T57 POST /schedule：dailyBudget null/空串删除键；只给 dailyBudget 时不调用 saveSchedule', () => {
    for (const value of [null, '']) {
        const { deps, saved, files } = schedulePostDeps({ body: { dailyBudget: value } });
        applySchedulePost(deps);
        assert.ok(!('dailyBudget' in JSON.parse(files[0].text)));
        assert.equal(saved.length, 0);
    }
});

test('T57 POST /agent-say：无根409；非法输入400；成功200/失败409，正文 trim+截2000并 waitMs:0', async () => {
    const calls = [];
    const base = { baseRoot: () => '/root', body: { world: 'w1', agent: 'alice', text: '  你好  ' }, validId: (v) => /^[\w.-]+$/.test(v), runUserTurn: async (...args) => { calls.push(args); return { ok: true, reply: '嗯' }; }, ctx: { m: 1 } };
    assert.equal((await handleAgentSay({ ...base, baseRoot: () => '' })).status, 409);
    assert.equal((await handleAgentSay({ ...base, body: { world: 'w1', agent: 'alice', text: '  ' } })).status, 400);
    assert.equal(calls.length, 0);
    const ok = await handleAgentSay(base);
    assert.deepEqual(ok, { status: 200, body: { ok: true, reply: '嗯' } });
    assert.deepEqual(calls[0], [{ m: 1 }, 'w1', 'alice', '你好', { waitMs: 0 }]);
    const long = await handleAgentSay({ ...base, body: { world: 'w1', agent: 'alice', text: 'x'.repeat(2500) }, runUserTurn: async (...args) => { calls.push(args); return { ok: true }; } });
    assert.equal(long.status, 200);
    assert.equal(calls[1][3].length, 2000);
    const fail = await handleAgentSay({ ...base, runUserTurn: async () => ({ ok: false, error: 'BUSY' }) });
    assert.deepEqual(fail, { status: 409, body: { ok: false, error: 'BUSY' } });
});

test('T57 POST /schedule/run：缺 agent→400 AGENT_REQUIRED；传 manual/kind/agent/quota；配额或无人→409，其余200', async () => {
    const calls = [];
    const base = { validId: (v) => /^[\w.-]+$/.test(v), runSlot: async (...args) => { calls.push(args); return { results: [{ agent: 'alice', ok: true }] }; }, ctx: { m: 1 } };
    const bad = await handleScheduleRun({ ...base, body: {} });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error, 'AGENT_REQUIRED');
    const ok = await handleScheduleRun({ ...base, body: { agent: 'alice', quota: 2 } });
    assert.equal(ok.status, 200);
    assert.deepEqual(calls[0], [{ m: 1 }, 'manual', { kind: 'manual', agent: 'alice', quota: 2 }]);
    const quota = await handleScheduleRun({ ...base, body: { agent: 'alice' }, runSlot: async () => ({ results: [{ agent: 'alice', error: 'MANUAL_QUOTA' }] }) });
    assert.equal(quota.status, 409);
    const noAgent = await handleScheduleRun({ ...base, body: { agent: 'alice' }, runSlot: async () => ({ results: [{ agent: 'alice', error: 'NO_SUCH_AGENT' }] }) });
    assert.equal(noAgent.status, 409);
});

function watchPostDeps(overrides = {}) {
    const state = { mkdirs: [], written: [], faults: [], sessions: [] };
    return {
        state,
        deps: {
            baseRoot: () => '/root', layoutWatchDir: () => '/root/watch', join: (...p) => p.join('/'),
            readJsonSafe: () => ({}), mkdirSync: (dir, opts) => state.mkdirs.push({ dir, opts }),
            createAgentSession: async (...args) => { state.sessions.push(args); return { sessionId: 's1', workspaceId: 'wk1' }; },
            recordFault: (root, fault) => state.faults.push({ root, fault }),
            writeFileAtomic: (file, text) => state.written.push({ file, text }), ctx: { marker: 1 }, now: Date.parse('2026-12-16T01:00:00Z'),
            ...overrides,
        },
    };
}

test('T57 POST /watch：无根409；已有 sessionId → 200 created:false 复用，不建目录不创建会话', async () => {
    const { deps, state } = watchPostDeps();
    assert.equal((await handleWatchPost({ ...deps, baseRoot: () => '' })).status, 409);
    const reused = await handleWatchPost({ ...deps, readJsonSafe: () => ({ sessionId: 'old', name: '观察者' }) });
    assert.deepEqual(reused, { status: 200, body: { ok: true, created: false, sessionId: 'old', home: '/root/watch' } });
    assert.equal(state.mkdirs.length + state.sessions.length + state.written.length, 0);
});

test('T57 POST /watch：新会话成功 → 201，写 agent.json 含 presetId/workspaceId/sessionId/createdAt；会话调用参数正确', async () => {
    const { deps, state } = watchPostDeps({ readJsonSafe: () => ({ old: 1 }) });
    const result = await handleWatchPost(deps);
    assert.deepEqual(result, { status: 201, body: { ok: true, created: true, sessionId: 's1', workspaceId: 'wk1', home: '/root/watch' } });
    assert.deepEqual(state.mkdirs, [{ dir: '/root/watch', opts: { recursive: true } }]);
    assert.deepEqual(state.sessions, [[{ marker: 1 }, '/root/watch', '观察者', 'watch']]);
    assert.equal(state.written.length, 1);
    assert.equal(state.written[0].file, '/root/watch/agent.json');
    assert.deepEqual(JSON.parse(state.written[0].text), {
        old: 1, name: '观察者', presetId: 'watch', workspaceId: 'wk1', sessionId: 's1', createdAt: '2026-12-16T01:00:00.000Z',
    });
});

test('T57 POST /watch：createAgentSession 抛错 → 500 WATCH_SESSION_FAILED，recordFault(watch:session)，不写 meta', async () => {
    const { deps, state } = watchPostDeps({ createAgentSession: async () => { throw new Error('boom'); } });
    const result = await handleWatchPost(deps);
    assert.deepEqual(result, { status: 500, body: { error: 'WATCH_SESSION_FAILED', message: 'boom' } });
    assert.deepEqual(state.faults, [{ root: '/root', fault: { key: 'watch:session', text: 'boom' } }]);
    assert.equal(state.written.length, 0);
});

function fileDeps(overrides = {}) {
    const state = { made: [], wrote: [] };
    return {
        state,
        deps: {
            world: 'w1', scope: 'agent', agent: 'alice', relPath: 'persona.md', body: { text: '# 阿狸\n' },
            scopeRoot: () => '/root/homes/alice', isHiddenPath: (p) => typeof p === 'string' && (p.includes('.dsh/') || p.includes('.gateway-token') || p.startsWith('memory/')),
            safeJoin: (base, rel) => `${base}/${rel}`, resolve: (p) => p, existsSync: () => true, isNewLorePath: (p) => p.startsWith('lore/'),
            readText: () => '# 阿狸\n', writeText: (target, text) => { state.wrote.push({ target, text }); return true; },
            mkdirSync: (dir, opts) => state.made.push({ dir, opts }), dirname: (p) => p.slice(0, p.lastIndexOf('/')), ...overrides,
        },
    };
}

test('T57 GET /file：隐藏路径 404；可新建但缺失回空文本 missing:true；其它缺失404；读取失败500；成功原样', () => {
    assert.equal(buildFileGetResponse(fileDeps({ relPath: '.dsh/x.md' }).deps).status, 404);
    const missing = buildFileGetResponse(fileDeps({ relPath: 'who.md', existsSync: () => false }).deps);
    assert.deepEqual(missing, { status: 200, body: { path: 'who.md', text: '', missing: true } });
    assert.equal(buildFileGetResponse(fileDeps({ relPath: 'other.md', existsSync: () => false }).deps).status, 404);
    assert.equal(buildFileGetResponse(fileDeps({ readText: () => undefined }).deps).status, 500);
    const ok = buildFileGetResponse(fileDeps().deps);
    assert.deepEqual(ok, { status: 200, body: { path: 'persona.md', text: '# 阿狸\n' } });
});

test('T57 GET /file：world 范围新建 lore/、agent 范围新建 prompt.md 放行；world.md 放行', () => {
    for (const [scope, relPath, isNew] of [['world', 'lore/新设定.md', true], ['world', 'world.md', false], ['agent', 'prompt.md', false]]) {
        const { deps } = fileDeps({ scope, relPath, existsSync: () => false, isNewLorePath: () => isNew });
        assert.equal(buildFileGetResponse(deps).status, 200, `${scope}:${relPath}`);
    }
});

test('T57 PUT /file：隐藏/diary/space/非md/非可新建缺失 → 404 not editable，不写盘', () => {
    const cases = [
        { relPath: '.dsh/x.md' }, { relPath: 'diary/2026-12-16.md' }, { relPath: 'space/a.md' },
        { relPath: 'persona.txt' }, { relPath: 'other.md', existsSync: () => false },
    ];
    for (const override of cases) {
        const { deps, state } = fileDeps(override);
        const result = applyFilePut(deps);
        assert.deepEqual(result, { status: 404, body: { error: 'not editable' } });
        assert.equal(state.made.length + state.wrote.length, 0);
    }
});

test('T57 PUT /file：可新建 who.md 会建父目录；text 非字符串400；writeText 失败500；成功回字节数', () => {
    const make = fileDeps({ relPath: 'who.md', existsSync: () => false });
    const ok = applyFilePut(make.deps);
    assert.deepEqual(ok, { status: 200, body: { ok: true, path: 'who.md', bytes: Buffer.byteLength('# 阿狸\n') } });
    assert.deepEqual(make.state.made, [{ dir: '/root/homes/alice', opts: { recursive: true } }]);
    assert.equal(make.state.wrote.length, 1);
    const missingText = applyFilePut(fileDeps({ body: {} }).deps);
    assert.deepEqual(missingText, { status: 400, body: { error: 'text required' } });
    const failed = applyFilePut(fileDeps({ writeText: () => false }).deps);
    assert.deepEqual(failed, { status: 500, body: { error: 'write failed' } });
});

function clockPostDeps(overrides = {}) {
    const state = { saved: [], audits: [], files: [] };
    const settings = { clock: { enabled: true, time: '00:30', prompt: '旧提示' }, dailyBudget: 5, tokenWorldLimit: 100, tokenAgentLimit: 20 };
    return {
        state,
        deps: {
            body: { enabled: false, time: ' 23:59 ', prompt: ' 记一笔 ', dailyBudget: 7, reason: '预算调整' },
            timePattern: /^([01]\d|2[0-3]):[0-5]\d$/, loadSettings: () => settings, saveSettings: (patch) => state.saved.push(patch),
            auditGenesis: (ctx, entry) => state.audits.push({ ctx, entry }), budgetAudit: (entry) => ({ audited: entry }),
            readJsonSafe: () => ({ tokens: { worldLimit: 100, agentLimit: 20 }, other: 'keep' }),
            settingsFile: () => '/settings.json', writeFileAtomic: (file, text) => state.files.push({ file, text }),
            ctx: { marker: 1 }, worldQuery: 'w1', ...overrides,
        },
    };
}

test('T57 POST /clock：非法 enabled/time/prompt/budget → 400 对应错误，不保存不审计', () => {
    for (const [body, code] of [[{ enabled: 'x' }, 'BAD_CLOCK'], [{ time: '24:00' }, 'BAD_CLOCK'], [{ prompt: '  ' }, 'BAD_CLOCK'], [{ dailyBudget: -1 }, 'BAD_BUDGET']]) {
        const { deps, state } = clockPostDeps({ body });
        const r = applyClockPost(deps);
        assert.equal(r.status, 400);
        assert.equal(r.body.error, code);
        assert.equal(state.saved.length + state.audits.length + state.files.length, 0);
    }
});

test('T57 POST /clock：enabled/time/prompt 合并进 patch.clock；dailyBudget 保存并审计 before/after/reason/world', () => {
    const { deps, state } = clockPostDeps();
    const r = applyClockPost(deps);
    assert.deepEqual(r, { status: 200, body: { ok: true } });
    assert.deepEqual(state.saved, [{ clock: { enabled: false, time: '23:59', prompt: '记一笔' }, dailyBudget: 7 }]);
    assert.equal(state.audits.length, 1);
    assert.deepEqual(state.audits[0], { ctx: { marker: 1 }, entry: { audited: { world: 'w1', field: 'dailyBudget', before: 5, after: 7, reason: '预算调整' } } });
});

test('T57 POST /clock：dailyBudget null 删除并审计 after undefined；不改其他时钟键', () => {
    const { deps, state } = clockPostDeps({ body: { dailyBudget: null } });
    applyClockPost(deps);
    assert.deepEqual(state.saved, [{ dailyBudget: undefined }]);
    assert.equal(state.audits[0].entry.audited.after, undefined);
});

test('T57 POST /clock：tokenWorldLimit/AgentLimit 写 settings.tokens（0→undefined），保留 other，并审计上限字段', () => {
    const { deps, state } = clockPostDeps({ body: { tokenWorldLimit: 0, tokenAgentLimit: 50, reason: 'tokens' } });
    applyClockPost(deps);
    assert.equal(state.saved.length, 1);
    assert.equal(state.files.length, 1);
    assert.deepEqual(JSON.parse(state.files[0].text), { tokens: { agentLimit: 50 }, other: 'keep' });
    assert.equal(state.audits.length, 1);
    assert.equal(state.audits[0].entry.audited.field, 'tokenWorldLimit');
    assert.equal(state.audits[0].entry.audited.after, 0);
});

test('T57 DELETE /agent：非法 id 400；confirm 不匹配 400；removeAgentData false 404；成功 200 并审计 agent.delete + 清理回执', async () => {
    const audits = [];
    const cleaned = { detached: ['s-1'], archived: ['s-1'], workspace: 'ws-1' };
    const base = {
        world: 'w1', agent: 'alice', confirm: 'alice', validId: (v) => /^[\w.-]+$/.test(v),
        removeAgentData: async () => ({ ok: true, cleaned, skipped: [] }),
        auditGenesis: (ctx, entry) => audits.push({ ctx, entry }), ctx: { m: 1 },
    };
    assert.equal((await applyAgentDelete({ ...base, agent: '../bad' })).status, 400);
    assert.equal((await applyAgentDelete({ ...base, confirm: 'bob' })).body.error, 'CONFIRM_REQUIRED');
    assert.equal((await applyAgentDelete({ ...base, removeAgentData: async () => false })).status, 404);
    assert.equal((await applyAgentDelete({ ...base, primaryAgent: 'alice' })).body.error, 'PRIMARY_AGENT');
    assert.equal(audits.length, 0);
    const ok = await applyAgentDelete(base);
    assert.deepEqual(ok, { status: 200, body: { ok: true, agent: 'alice', cleaned } });
    assert.deepEqual(audits, [{ ctx: { m: 1 }, entry: { action: 'agent.delete', world: 'w1', agent: 'alice' } }]);
});

test('T57 GET /agent：非法 agent 400；聚合 meta/session/files/posts/diary/album，photos 为相册长度', async () => {
    const seen = [];
    const base = {
        world: 'w1', agent: 'alice', validId: (v) => /^[\w.-]+$/.test(v), agentDir: () => '/homes/w1/alice',
        readJson: () => ({ id: 'alice', name: '阿狸' }), join: (...p) => p.join('/'), sessionStatus: async () => ({ valid: true }),
        ctx: { m: 1 }, photoList: (...args) => { seen.push(args); return ['a.png', 'b.png']; }, listAgentFiles: () => ['persona.md'],
        readPosts: () => [{ text: 'hi' }], listDiary: () => ['2026-12-16'],
    };
    assert.equal((await buildAgentDetailResponse({ ...base, agent: '../bad' })).status, 400);
    const r = await buildAgentDetailResponse(base);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, {
        id: 'alice', meta: { id: 'alice', name: '阿狸' }, session: { valid: true }, files: ['persona.md'],
        posts: [{ text: 'hi' }], diary: ['2026-12-16'], photos: 2, album: ['a.png', 'b.png'],
    });
    assert.deepEqual(seen, [['w1', 'agent', 'alice']]);
});

function personaDeps(overrides = {}) {
    const writes = [];
    const seen = [];
    return {
        writes, seen,
        deps: {
            method: 'GET', body: undefined, world: 'w1', agent: 'alice', validId: (v) => /^[\w.-]+$/.test(v),
            agentDir: () => '/homes/w1/alice', existsSync: () => true, layoutHomeFile: (root, world, agent, file) => `${root}/${world}/${agent}/${file}`,
            baseRoot: () => '/root', readJson: () => ({ id: 'alice', name: '阿狸' }), readPersonaFields: () => ({ 名字: '阿狸' }),
            PERSONA_LAYERS: ['名字', '她是谁'], renderPersonaFields: (fields) => `# ${fields.名字}`, savePersonaFields: (...args) => { seen.push(args); return { saved: true }; },
            writeFileSync: (file, text) => writes.push({ file, text }), ...overrides,
        },
    };
}

test('T57 GET /persona：非法 world/agent 400；home 不存在404；GET 回 fields/layers/text', () => {
    assert.equal(handlePersona(personaDeps({ overrides: {} }).deps).status, 200);
    assert.equal(handlePersona(personaDeps({ agent: '../bad' }).deps).status, 400);
    assert.equal(handlePersona(personaDeps({ existsSync: () => false }).deps).status, 404);
    const r = handlePersona(personaDeps().deps);
    assert.deepEqual(r, { status: 200, body: { fields: { 名字: '阿狸' }, layers: ['名字', '她是谁'], text: '# 阿狸' } });
});

test('T57 POST /persona：保存 fields；body.fields.名字 存在时同步 who.md，否则不写文件', () => {
    const withName = personaDeps({ method: 'POST', body: { fields: { 名字: '新名', 她是谁: '写作者' } } });
    const r = handlePersona(withName.deps);
    assert.deepEqual(r, { status: 200, body: { ok: true, saved: true } });
    assert.deepEqual(withName.seen[0][3], { 名字: '新名', 她是谁: '写作者' });
    assert.equal(withName.writes.length, 1);
    assert.equal(withName.writes[0].file, '/root/w1/alice/who.md');
    assert.equal(withName.writes[0].text, '# 新名\n\n写作者\n');
    const noName = personaDeps({ method: 'POST', body: { 她是谁: '只有说明' } });
    assert.equal(handlePersona(noName.deps).status, 200);
    assert.equal(noName.writes.length, 0);
    assert.deepEqual(noName.seen[0][3], { 她是谁: '只有说明' });
});

test('T57 GET /clock：聚合设置/今日花费/tokens/模型/种类；非今日花费归零、tokenGate false 时 over:true', () => {
    const body = buildClockGetResponse({
        loadSettings: () => ({ clock: { enabled: true, time: '00:30', prompt: '记一笔' }, dailyBudget: 4, lastClockDay: '2026-12-15', tokenWorldLimit: 100, tokenAgentLimit: 20 }),
        localDay: () => '2026-12-16', readSpend: () => ({ day: '2026-12-15', yuan: 9 }), readUsage: () => ({ world: { total: 120 }, residents: { alice: { total: 70 }, bob: {} }, kinds: { slot: 3 } }),
        nextClockAt: () => '2026-12-17T00:30:00', unknownPricedModels: new Set(['mystery']), tokenGate: () => ({ run: false }), resolveModelSelection: () => ({ selection: { provider: 'p', model: 'm' }, source: 'settings' }),
    }).body;
    assert.equal(body.spend, 0);
    assert.equal(body.today, '2026-12-16');
    assert.deepEqual(body.tokens, { used: 120, worldLimit: 100, agentLimit: 20, over: true, residents: { alice: 70, bob: 0 } });
    assert.deepEqual(body.unpricedModels, ['mystery']);
    assert.deepEqual(body.models, { effective: { provider: 'p', model: 'm' }, source: 'settings' });
    assert.deepEqual(body.kinds, { slot: 3 });
    assert.equal(body.nextRunAt, '2026-12-17T00:30:00');
    const sameDay = buildClockGetResponse({
        loadSettings: () => ({ clock: { enabled: false, time: '00:30', prompt: '' } }), localDay: () => '2026-12-16', readSpend: () => ({ day: '2026-12-16', yuan: 1.2345678 }), readUsage: () => ({}),
        nextClockAt: () => 'x', unknownPricedModels: [], tokenGate: () => ({ run: true }), resolveModelSelection: () => ({}),
    }).body;
    assert.equal(sameDay.spend, 1.234568);
    assert.deepEqual(sameDay.tokens, { used: 0, worldLimit: null, agentLimit: null, over: false, residents: {} });
});

function promptTurnDeps(overrides = {}) {
    const seen = [];
    return {
        seen,
        deps: {
            requestedWorld: '', requestedAgent: '', requestedSlot: '', world: 'w1', listWorlds: () => ['w1'], validId: (v) => typeof v === 'string' && /^[\w.-]+$/.test(v),
            listAgents: () => [{ id: 'alice' }, { id: 'bob' }], timePattern: /^([01]\d|2[0-3]):[0-5]\d$/,
            readJsonSafe: (file) => (file.endsWith('presence.json') ? { alice: { place: 'shop' } } : { start: 'home' }), worldPath: (w, n) => `/${w}/${n}`,
            localDay: () => '2026-12-16', turnPrompt: (...args) => { seen.push(args); return '提示文本'; }, now: Date.parse('2026-12-16T08:00:00Z'), ...overrides,
        },
    };
}

test('T57 GET /prompt/turn：world/agent 非法400；默认世界/首居民/slot=08:00；预览用 presence 位置，文本来自 turnPrompt', () => {
    assert.equal(buildPromptTurnResponse(promptTurnDeps({ requestedWorld: '../bad' }).deps).body.error, 'BAD_WORLD');
    assert.equal(buildPromptTurnResponse(promptTurnDeps({ listAgents: () => [] }).deps).body.error, 'agent required');
    const { deps, seen } = promptTurnDeps();
    const r = buildPromptTurnResponse(deps);
    assert.equal(r.status, 200);
    assert.equal(r.body.world, 'w1');
    assert.equal(r.body.agent, 'alice');
    assert.equal(r.body.slot, '08:00');
    assert.equal(r.body.text, '提示文本');
    assert.equal(seen[0][0], 'w1'); assert.equal(seen[0][1], 'alice'); assert.equal(seen[0][2], '08:00');
    assert.deepEqual(seen[0][3], { id: 'alice', day: '2026-12-16', kind: 'slot', slot: '08:00', slotKey: '2026-12-16@08:00', slotIndex: 1, ap: 10, place: 'shop', openedAt: '2026-12-16T08:00:00.000Z' });
});

test('T57 GET /prompt/turn：显式 agent/slot 生效；非法 slot 回退 08:00；无 presence 用 map.start', () => {
    const { deps, seen } = promptTurnDeps({ requestedWorld: 'w1', requestedAgent: 'bob', requestedSlot: '20:30', readJsonSafe: (file) => (file.endsWith('presence.json') ? {} : { start: 'dock' }) });
    const r = buildPromptTurnResponse(deps);
    assert.equal(r.body.agent, 'bob'); assert.equal(r.body.slot, '20:30'); assert.equal(r.body.text, '提示文本');
    assert.equal(seen[0][3].place, 'dock'); assert.equal(seen[0][3].slotKey, '2026-12-16@20:30');
    const bad = buildPromptTurnResponse(promptTurnDeps({ requestedSlot: '25:99' }).deps);
    assert.equal(bad.body.slot, '08:00');
});

test('T57 POST /chronicle/run：bad world400；成功传 day/force 并200；异常记故障并500 CHRONICLE_FAILED', async () => {
    const calls = [];
    const base = { body: { world: 'w1', day: 20261216, force: true }, world: '', validId: (v) => /^[\w.-]+$/.test(v), runChronicle: async (...args) => { calls.push(args); return { ok: true, days: 1 }; }, ctx: { m: 1 }, recordFault: () => {}, baseRoot: () => '/root' };
    assert.equal((await handleChronicleRun({ ...base, body: { world: '../bad' } })).status, 400);
    const ok = await handleChronicleRun(base);
    assert.deepEqual(ok, { status: 200, body: { ok: true, days: 1 } });
    assert.deepEqual(calls[0], [{ m: 1 }, 'w1', { day: '20261216', force: true }]);
    const faults = [];
    const fail = await handleChronicleRun({ ...base, runChronicle: async () => { throw new Error('disk full'); }, recordFault: (root, f) => faults.push({ root, f }) });
    assert.deepEqual(fail, { status: 500, body: { error: 'CHRONICLE_FAILED', message: 'disk full' } });
    assert.deepEqual(faults, [{ root: '/root', f: { key: 'chronicle:write', text: 'disk full' } }]);
});

function promoteDeps(overrides = {}) {
    const state = { mkdirs: [], writes: [], audits: [] };
    return {
        state,
        deps: {
            body: { world: 'w1', day: '2026-12-16', anchor: 'a1', topic: 'harbor' }, world: '',
            validId: (v) => /^[\w.-]+$/.test(v), dayPattern: /^\d{4}-\d{2}-\d{2}$/, isValidTopic: (t) => /^[a-z0-9-]{1,32}$/.test(t),
            readChronicle: () => '- [a1] 摘要', extractEntry: (md, anchor) => (anchor === 'a1' ? { text: '条目正文' } : null),
            lorePath: (topic) => `lore/${topic}.md`, promotionBlock: ({ entry }) => ({ marker: '<!--promoted-->', text: `\n${entry.text}\n` }),
            layoutSharedFile: (root, world, rel) => `${root}/${world}/shared/${rel}`, baseRoot: () => '/root',
            readTextSafe: () => '', alreadyPromoted: () => false, mkdirSync: (dir, opts) => state.mkdirs.push({ dir, opts }),
            dirname: (p) => p.slice(0, p.lastIndexOf('/')), writeFileAtomic: (file, text) => state.writes.push({ file, text }),
            auditGenesis: (ctx, entry) => state.audits.push({ ctx, entry }), ctx: { m: 1 }, ...overrides,
        },
    };
}

test('T57 POST /chronicle/promote：BAD_WORLD/BAD_DAY/BAD_TOPIC/NO_SUCH_ANCHOR 校验，失败不写盘', () => {
    for (const [override, status, error] of [
        [{ body: { world: '../bad', day: '2026-12-16', topic: 'harbor', anchor: 'a1' } }, 400, 'BAD_WORLD'],
        [{ body: { world: 'w1', day: 'bad', topic: 'harbor', anchor: 'a1' } }, 400, 'BAD_DAY'],
        [{ body: { world: 'w1', day: '2026-12-16', topic: 'BAD', anchor: 'a1' } }, 400, 'BAD_TOPIC'],
        [{ body: { world: 'w1', day: '2026-12-16', topic: 'harbor', anchor: 'none' } }, 404, 'NO_SUCH_ANCHOR'],
    ]) {
        const { deps, state } = promoteDeps(override);
        const r = applyChroniclePromote(deps);
        assert.equal(r.status, status);
        assert.equal(r.body.error, error);
        assert.equal(state.writes.length + state.mkdirs.length + state.audits.length, 0);
    }
});

test('T57 POST /chronicle/promote：首次写入 shared/lore 并审计 chronicle.promote；已升格幂等回200不写不审计', () => {
    const first = promoteDeps();
    const r = applyChroniclePromote(first.deps);
    assert.deepEqual(r, { status: 201, body: { ok: true, path: 'lore/harbor.md', topic: 'harbor' } });
    assert.deepEqual(first.state.mkdirs, [{ dir: '/root/w1/shared/lore', opts: { recursive: true } }]);
    assert.deepEqual(first.state.writes, [{ file: '/root/w1/shared/lore/harbor.md', text: '\n条目正文\n' }]);
    assert.deepEqual(first.state.audits, [{ ctx: { m: 1 }, entry: { action: 'chronicle.promote', world: 'w1', day: '2026-12-16', anchor: 'a1', topic: 'harbor' } }]);
    const again = promoteDeps({ alreadyPromoted: () => true });
    assert.deepEqual(applyChroniclePromote(again.deps), { status: 200, body: { ok: true, already: true, path: 'lore/harbor.md' } });
    assert.equal(again.state.writes.length + again.state.audits.length, 0);
});

function watchWakeDeps(overrides = {}) {
    const state = { faults: [], wakes: [] };
    return {
        state,
        deps: {
            body: {}, baseRoot: () => '/root', layoutWatchDir: () => '/root/watch', join: (...p) => p.join('/'),
            readJsonSafe: () => ({ sessionId: 'ws1' }), localDay: () => '2026-12-16',
            wakeAgent: async (...args) => { state.wakes.push(args); return { ok: true }; }, ctx: { m: 1 },
            recordFault: (root, f) => state.faults.push({ root, f }), ...overrides,
        },
    };
}

test('T57 POST /watch/wake：无根409、无会话409；默认提示词带当天；成功200 body ok/woke', async () => {
    const { deps, state } = watchWakeDeps();
    assert.equal((await handleWatchWake({ ...deps, baseRoot: () => '' })).status, 409);
    assert.equal((await handleWatchWake({ ...deps, readJsonSafe: () => ({}) })).body.error, 'NO_WATCH_SESSION');
    const r = await handleWatchWake(deps);
    assert.deepEqual(r, { status: 200, body: { ok: true, error: undefined, sessionId: 'ws1' } });
    assert.equal(state.wakes[0][0], deps.ctx); assert.equal(state.wakes[0][1], 'ws1'); assert.equal(state.wakes[0][3], 0);
    assert.match(state.wakes[0][2], /今天是 2026-12-16/);
    const custom = watchWakeDeps({ body: { prompt: '  看看今天  ' } });
    await handleWatchWake(custom.deps);
    assert.equal(custom.state.wakes[0][2], '看看今天');
});

test('T57 POST /watch/wake：wake 失败 → 502、ok:false 带 error，并 recordFault(watch:wake)', async () => {
    const { deps, state } = watchWakeDeps({ wakeAgent: async () => ({ ok: false, error: 'GATEWAY_DOWN' }) });
    const r = await handleWatchWake(deps);
    assert.deepEqual(r, { status: 502, body: { ok: false, error: 'GATEWAY_DOWN', sessionId: 'ws1' } });
    assert.deepEqual(state.faults, [{ root: '/root', f: { key: 'watch:wake', text: 'GATEWAY_DOWN' } }]);
});

test('T57 POST /agent-wake：无根409、BAD_ID400、无会话409带reason；成功200含 ok/woke/error/sessionId；isManual 决定 via', async () => {
    const wakes = [];
    const base = { body: { world: 'w1', agent: 'alice' }, baseRoot: () => '/root', validId: (v) => /^[\w.-]+$/.test(v), agentDir: () => '/homes/w1/alice', layoutHomeFile: () => '/agent.json', readJson: () => ({}), sessionStatus: async () => ({ valid: true, id: 's1' }), ctx: { m: 1 }, wakeAgent: async (...args) => { wakes.push(args); return { ok: false, error: 'BUSY' }; }, WAKE_TEXT: '醒醒', isManual: true };
    assert.equal((await handleAgentWake({ ...base, baseRoot: () => '' })).status, 409);
    assert.equal((await handleAgentWake({ ...base, body: { world: '', agent: 'alice' } })).body.error, 'BAD_ID');
    const noSess = await handleAgentWake({ ...base, sessionStatus: async () => ({ valid: false, reason: 'expired' }) });
    assert.deepEqual(noSess, { status: 409, body: { error: 'NO_SESSION', message: '没有可用的会话：expired' } });
    const r = await handleAgentWake(base);
    assert.deepEqual(r, { status: 200, body: { ok: false, sessionId: 's1', woke: false, error: 'BUSY' } });
    assert.equal(wakes[0][1], 's1'); assert.equal(wakes[0][2], '醒醒'); assert.equal(wakes[0][3], 8000); assert.equal(wakes[0][4], 'manual');
    await handleAgentWake({ ...base, isManual: false, wakeAgent: async (...args) => { wakes.push(args); return { ok: true }; } });
    assert.equal(wakes[1][4], 'slot');
});

function agentStopDeps(overrides = {}) {
    const state = { canceled: [], tracks: [] };
    return {
        state,
        deps: {
            stopBody: { world: 'w1', agent: 'alice' }, world: '', agent: '', validId: (v) => /^[\w.-]+$/.test(v),
            agentDir: () => '/homes/w1/alice', layoutHomeFile: () => '/root/w1/alice/agent.json', baseRoot: () => '/root', readJson: () => ({ id: 'alice' }),
            sessionStatus: async () => ({ valid: true, id: 's1' }), ctx: { get: () => ({ resolveAgent: async () => ({ agent: { cancel: (arg) => state.canceled.push(arg) } }) }) },
            trackState: (id, stateName) => state.tracks.push({ id, stateName }), ...overrides,
        },
    };
}

test('T57 POST /agent-stop：非法 world/agent 400；无会话409；resolveAgent 无 agent/无 cancel →409 NO_AGENT', async () => {
    assert.equal((await handleAgentStop(agentStopDeps({ stopBody: { world: '', agent: 'alice' } }).deps)).body.error, 'world and agent required');
    assert.equal((await handleAgentStop(agentStopDeps({ sessionStatus: async () => ({ valid: false }) }).deps)).body.error, 'NO_SESSION');
    const none = agentStopDeps({ ctx: { get: () => ({ resolveAgent: async () => ({ error: 'gone' }) }) } });
    assert.equal((await handleAgentStop(none.deps)).body.error, 'NO_AGENT');
    const noCancel = agentStopDeps({ ctx: { get: () => ({ resolveAgent: async () => ({ agent: {} }) }) } });
    assert.equal((await handleAgentStop(noCancel.deps)).status, 409);
    assert.equal(noCancel.state.canceled.length, 0);
});

test('T57 POST /agent-stop：成功 cancel({kind:user})、trackState idle、回200 sessionId；抛错回500 文本', async () => {
    const { deps, state } = agentStopDeps();
    const r = await handleAgentStop(deps);
    assert.deepEqual(r, { status: 200, body: { ok: true, sessionId: 's1' } });
    assert.deepEqual(state.canceled, [{ kind: 'user' }]);
    assert.deepEqual(state.tracks, [{ id: 's1', stateName: 'idle' }]);
    const fail = await handleAgentStop(agentStopDeps({ ctx: { get: () => ({ resolveAgent: async () => { throw new Error('boom'); } }) } }).deps);
    assert.deepEqual(fail, { status: 500, body: { error: 'boom' } });
});

function serviceDeps(overrides = {}) {
    const state = { ops: [], started: [], stopped: [] };
    const worldOps = overrides.worldOps ?? new Set();
    const ops = overrides.worldOps ?? worldOps;
    return {
        state, ops,
        deps: {
            path: '/service-start', body: { id: 'svc-1' }, world: 'w1', baseRoot: () => '/root', validId: (v) => /^[\w.-]+$/.test(v),
            detectServices: () => [{ id: 'svc-1', marker: 'a' }, { id: 'svc-2' }], worldOps,
            startService: async (...args) => { state.started.push(args); return { ok: true, status: 'started' }; },
            stopService: async (...args) => { state.stopped.push(args); return { ok: false, error: 'STOP_FAILED' }; }, ...overrides,
        },
    };
}

test('T57 POST /service-start|stop：无根409；BAD_ID400；无此服务404；worldOps 已占用→409 BUSY 不加入', async () => {
    assert.equal((await handleServiceToggle({ ...serviceDeps().deps, baseRoot: () => '' })).status, 409);
    assert.equal((await handleServiceToggle({ ...serviceDeps().deps, body: { id: '../bad' } })).body.error, 'BAD_ID');
    assert.equal((await handleServiceToggle({ ...serviceDeps().deps, body: { id: 'nope' } })).body.error, 'NO_SERVICE');
    const busyOps = new Set(['w1']);
    const d = serviceDeps({ worldOps: busyOps, body: { world: 'w1', id: 'svc-1' } });
    const r = await handleServiceToggle(d.deps);
    assert.equal(r.status, 409); assert.equal(r.body.error, 'BUSY');
    assert.equal(d.state.started.length, 0); assert.equal(busyOps.has('w1'), true);
});

test('T57 POST /service-start：传检测到的 service 对象；worldOps 加入后 finally 删除；ok true→200结果原样', async () => {
    const { deps, state, ops } = serviceDeps();
    const seenDuring = [];
    const originalStart = deps.startService;
    deps.startService = async (...args) => { seenDuring.push(ops.has('w1')); return originalStart(...args); };
    const r = await handleServiceToggle(deps);
    assert.deepEqual(r, { status: 200, body: { ok: true, status: 'started' } });
    assert.deepEqual(state.started[0], ['w1', { id: 'svc-1', marker: 'a' }]);
    assert.deepEqual(seenDuring, [true]);
    assert.equal(ops.has('w1'), false);
});

test('T57 POST /service-stop：调用 stopService 且结果 ok false→500仍释放锁；stop 抛错也释放', async () => {
    const { deps, state, ops } = serviceDeps({ path: '/service-stop' });
    const r = await handleServiceToggle(deps);
    assert.deepEqual(r, { status: 500, body: { ok: false, error: 'STOP_FAILED' } });
    assert.equal(state.stopped.length, 1); assert.equal(state.started.length, 0);
    assert.equal(state.stopped[0][0], 'w1'); assert.equal(ops.has('w1'), false);
    const throwing = serviceDeps({ path: '/service-stop', stopService: async () => { throw new Error('boom'); } });
    await assert.rejects(() => handleServiceToggle(throwing.deps), /boom/);
    assert.equal(throwing.ops.has('w1'), false);
});

function promptGetDeps(overrides = {}) {
    const m = new Map();
    const state = { installed: [], assembled: [] };
    return {
        m, state,
        deps: {
            world: 'w1', agent: 'alice', validId: (v) => typeof v === 'string' && /^[\w.-]+$/.test(v), agentDir: () => '/homes/w1/alice',
            existsSync: () => true, layoutHomeFile: (root, world, agent, file) => `${root}/${world}/${agent}/${file}`, baseRoot: () => '/root',
            join: (...p) => p.join('/'), readJson: () => ({ id: 'alice', name: '阿狸', sessionId: 's1' }),
            renderIdentity: () => '身份变量文本', readTextSafe: () => '# 阿狸\n\n正文', identityErrors: m,
            ctx: { get: () => ({ resolveAgent: async () => ({ agent: { id: 's1', ctx: { systemPrompt: { assemble: async (args) => { state.assembled.push(args); return { text: '组装' }; } } } } }) }) },
            installIdentitySection: (liveAgent, home) => { state.installed.push({ liveAgent, home }); return true; },
            renderPromptText: (assembly) => '# 阿狸\n\n系统提示', IDENTITY_VARIABLE: '{{identity}}', ...overrides,
        },
    };
}

test('T57 GET /prompt：非法 agent400；agent.json 缺失404', async () => {
    assert.equal((await buildPromptResponse(promptGetDeps({ agent: '../bad' }).deps)).status, 400);
    assert.equal((await buildPromptResponse(promptGetDeps({ existsSync: () => false }).deps)).status, 404);
});

test('T57 GET /prompt：无 liveAgent → injection attached:false error no-live-agent；仍200带身份诊断', async () => {
    const d = promptGetDeps({ readJson: () => ({ id: 'alice', name: '阿狸' }) });
    const r = await buildPromptResponse(d.deps);
    assert.equal(r.status, 200);
    assert.equal(r.body.sessionId, null);
    assert.equal(r.body.identity, '身份变量文本');
    assert.equal(r.body.identityLength, '身份变量文本'.length);
    assert.equal(r.body.expectedFirstLine, '阿狸');
    assert.equal(r.body.identityInPrompt, false);
    assert.deepEqual(r.body.injection, { attached: false, error: 'no-live-agent' });
    assert.equal(r.body.systemPrompt, null);
    assert.equal(r.body.systemPromptLength, null);
    assert.equal(d.m.size, 0);
});

test('T57 GET /prompt：liveAgent 挂载成功并组装系统提示；identity 首行在 prompt 中→identityInPrompt:true', async () => {
    const d = promptGetDeps();
    const r = await buildPromptResponse(d.deps);
    assert.equal(r.status, 200);
    assert.equal(r.body.identityInPrompt, true);
    assert.deepEqual(r.body.injection, { attached: true, error: null });
    assert.equal(r.body.systemPrompt, '# 阿狸\n\n系统提示');
    assert.equal(r.body.systemPromptLength, r.body.systemPrompt.length);
    assert.equal(r.body.assembleError, null);
    assert.equal(d.state.installed.length, 1);
    assert.equal(d.state.installed[0].home, '/homes/w1/alice');
    assert.equal(d.state.assembled.length, 1);
});

test('T57 GET /prompt：install 失败用 identityErrors(liveAgent.id)；assemble 抛错放 assembleError 仍200', async () => {
    const errors = new Map([['s1', 'bad-identity']]);
    const d = promptGetDeps({ identityErrors: errors, installIdentitySection: () => false });
    const r = await buildPromptResponse(d.deps);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.injection, { attached: false, error: 'bad-identity' });
    assert.equal(r.body.assembleError, null);
    const a = promptGetDeps({ identityErrors: new Map(), installIdentitySection: () => false, ctx: { get: () => ({ resolveAgent: async () => ({ agent: { id: 'live-1', ctx: { systemPrompt: { assemble: async () => { throw new Error('assemble-boom'); } } } } }) }) } });
    const rr = await buildPromptResponse(a.deps);
    assert.equal(rr.status, 200);
    assert.equal(rr.body.assembleError, 'assemble-boom');
    assert.equal(rr.body.identityInPrompt, false);
    assert.equal(rr.body.injection.error, 'install-failed');
});

function worldStopDeps(overrides = {}) {
    const state = { canceled: [], tracks: [], worldStates: [] };
    return {
        state,
        deps: {
            stopBody: { world: 'w1' }, world: '', validId: (v) => /^[\w.-]+$/.test(v),
            stopServicesLocked: async () => ({ busy: false, results: [{ id: 'svc1', stopped: true }] }),
            ctx: { get: () => ({ resolveAgent: async (sid) => ({ agent: { cancel: (arg) => state.canceled.push({ sid, arg }) } }) }) },
            listAgents: () => [{ id: 'alice' }], agentDir: (world, id) => `/homes/${world}/${id}`, readJson: (file) => ({ id: file.split('/').slice(-2)[0] }),
            layoutHomeFile: (root, world, agent, file) => `${root}/${world}/${agent}/${file}`, baseRoot: () => '/root',
            sessionStatus: async () => ({ valid: true, id: 's1' }), trackState: (id, s) => state.tracks.push({ id, s }),
            setWorldState: (world, s) => state.worldStates.push({ world, s }), ...overrides,
        },
    };
}

test('T57 POST /world-stop：world非法400；stopServices busy→409 BUSY，不列角色不标记状态', async () => {
    let listed = 0;
    assert.equal((await handleWorldStop(worldStopDeps({ stopBody: { world: '../bad' } }).deps)).body.error, 'world required');
    const { deps, state } = worldStopDeps({ stopServicesLocked: async () => ({ busy: true }), listAgents: () => { listed += 1; return []; } });
    const r = await handleWorldStop(deps);
    assert.equal(r.status, 409); assert.equal(r.body.error, 'BUSY');
    assert.equal(listed, 0); assert.equal(state.worldStates.length, 0);
});

test('T57 POST /world-stop：成功停每个角色：取消成功/无会话/无 agent/取消抛错分别记录，最终 stopped + services原样', async () => {
    const statusMap = { alice: { valid: true, id: 's1' }, bob: null, carol: { valid: true, id: 's2' }, dave: { valid: true, id: 's3' } };
    const canceled = [];
    const resolveMap = { s1: { agent: { cancel: (arg) => canceled.push({ sid: 's1', arg }) } }, s2: { error: 'gone' }, s3: 'throw' };
    const { deps, state } = worldStopDeps({
        listAgents: () => ['alice', 'bob', 'carol', 'dave'].map((id) => ({ id })),
        sessionStatus: async (ctx, home, meta) => { if (meta.id === 'bob') throw new Error('status-boom'); return statusMap[meta.id]; },
        ctx: { get: () => ({ resolveAgent: async (sid) => { if (resolveMap[sid] === 'throw') throw new Error('resolve-boom'); return resolveMap[sid]; } }) },
    });
    const r = await handleWorldStop(deps);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, {
        ok: true, state: 'stopped', services: [{ id: 'svc1', stopped: true }],
        results: [
            { agent: 'alice', stopped: true },
            { agent: 'bob', stopped: false, reason: 'no-session' },
            { agent: 'carol', stopped: false, reason: 'no-agent' },
            { agent: 'dave', stopped: false, reason: 'resolve-boom' },
        ],
    });
    assert.equal(canceled.length, 1);
    assert.deepEqual(canceled[0], { sid: 's1', arg: { kind: 'user' } });
    assert.deepEqual(state.tracks, [{ id: 's1', s: 'idle' }]);
    assert.deepEqual(state.worldStates, [{ world: 'w1', s: 'stopped' }]);
});

function worldStartDeps(overrides = {}) {
    const state = { wakes: [], writes: [], worldStates: [], listed: 0 };
    return {
        state,
        deps: {
            body: {}, world: 'w1', validId: (v) => /^[\w.-]+$/.test(v),
            startServicesLocked: async () => ({ busy: false, results: [{ id: 'svc1', started: true }] }),
            ctx: { get: () => ({ create: async () => ({ sessionIds: ['r1'] }) }) }, listAgents: () => { state.listed += 1; return [{ id: 'alice', name: '阿狸' }]; },
            agentDir: (w, id) => `/homes/${w}/${id}`, readJson: () => ({ id: 'alice', name: '阿狸' }),
            layoutHomeFile: (root, w, id, file) => `${root}/${w}/${id}/${file}`, baseRoot: () => '/root', layoutWorkspaceDir: (root, w, id) => `${root}/ws/${w}/${id}`,
            sessionStatus: async () => ({ valid: false, id: null }), createAgentSession: async () => ({ sessionId: 'new1', workspaceId: 'wk1' }),
            writeFileSync: (file, text) => state.writes.push({ file, text }),
            wakeAgent: async (ctx, id, text, ms) => { state.wakes.push({ id, text, ms }); return { ok: true }; },
            WAKE_START_TEXT: '开始吧', setWorldState: (w, s) => state.worldStates.push({ world: w, s }), ...overrides,
        },
    };
}

test('T57 POST /world-start：非法world400；services busy→409 BUSY 不列角色不标记状态', async () => {
    const bad = worldStartDeps({ body: { world: '../bad' } });
    assert.equal((await handleWorldStart(bad.deps)).body.error, 'world required');
    const busy = worldStartDeps({ startServicesLocked: async () => ({ busy: true }) });
    const r = await handleWorldStart(busy.deps);
    assert.equal(r.status, 409); assert.equal(r.body.error, 'BUSY');
    assert.equal(busy.state.listed + busy.state.worldStates.length + busy.state.wakes.length, 0);
});

test('T57 POST /world-start：默认 body 不唤醒（wake:false、results空、不列角色）但仍启服务并标 running', async () => {
    const { deps, state } = worldStartDeps();
    const r = await handleWorldStart(deps);
    assert.deepEqual(r, { status: 200, body: { ok: true, state: 'running', services: [{ id: 'svc1', started: true }], wake: false, results: [] } });
    assert.equal(state.listed, 0);
    assert.deepEqual(state.worldStates, [{ world: 'w1', s: 'running' }]);
    assert.equal(state.wakes.length, 0);
});

test('T57 POST /world-start：wake:true 时优先用工作区记录的字符串 sessionIds，逐个唤醒并统计 woke', async () => {
    const { deps, state } = worldStartDeps({
        body: { wake: true }, ctx: { get: () => ({ create: async (dir, name) => ({ dir, name, sessionIds: ['r1', 'r2', '', null] }) }) },
        wakeAgent: async (ctx, id, text, ms) => { state.wakes.push({ id, text, ms }); return { ok: id === 'r1', error: id === 'r1' ? undefined : 'BUSY' }; },
    });
    let statusCalled = 0;
    deps.sessionStatus = async () => { statusCalled += 1; return { valid: false }; };
    const r = await handleWorldStart(deps);
    assert.equal(r.status, 200);
    assert.equal(r.body.wake, true);
    assert.deepEqual(r.body.results, [{ agent: 'alice', sessions: 2, woke: 1, wakes: [{ sessionId: 'r1', woke: true, error: undefined }, { sessionId: 'r2', woke: false, error: 'BUSY' }] }]);
    assert.equal(statusCalled, 0);
    assert.deepEqual(state.wakes, [{ id: 'r1', text: '开始吧', ms: 0 }, { id: 'r2', text: '开始吧', ms: 0 }]);
});

test('T57 POST /world-start：无工作区记录时用现有 sessionStatus；都没有则 createAgentSession 并写 agent.json', async () => {
    const existing = worldStartDeps({ body: { wake: true }, ctx: { get: () => undefined }, sessionStatus: async () => ({ valid: true, id: 's-old' }), createAgentSession: async () => { throw new Error('不应调用'); } });
    const r = await handleWorldStart(existing.deps);
    assert.equal(r.body.results[0].sessions, 1);
    assert.deepEqual(existing.state.wakes.map((w) => w.id), ['s-old']);
    assert.equal(existing.state.writes.length, 0);
    const fresh = worldStartDeps({ body: { wake: true }, ctx: { get: () => undefined } });
    const f = await handleWorldStart(fresh.deps);
    assert.equal(f.body.results[0].sessions, 1);
    assert.deepEqual(f.body.results[0].wakes, [{ sessionId: 'new1', woke: true, error: undefined }]);
    assert.equal(fresh.state.writes.length, 1);
    assert.equal(fresh.state.writes[0].file, '/root/w1/alice/agent.json');
    assert.deepEqual(JSON.parse(fresh.state.writes[0].text), { id: 'alice', name: '阿狸', workspaceId: 'wk1', sessionId: 'new1' });
});

test('T57 POST /world-start：createAgentSession 抛错记入 results.error，不唤醒该角色，仍标 running', async () => {
    const { deps, state } = worldStartDeps({ body: { wake: true }, ctx: { get: () => undefined }, createAgentSession: async () => { throw new Error('create-boom'); } });
    const r = await handleWorldStart(deps);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.results, [{ agent: 'alice', sessions: 0, wakes: [], error: 'create-boom' }]);
    assert.equal(state.wakes.length, 0);
    assert.deepEqual(state.worldStates, [{ world: 'w1', s: 'running' }]);
});

function economyPostDeps(overrides = {}) {
    const state = { migrated: [], economy: [], shops: [], previews: [] };
    return {
        state,
        deps: {
            body: { world: ' w1 ', allowance: '10', ricePrice: 0, stampPrice: null, rentPerDay: '', ap: '3', riceStock: '20', stampStock: 5, stockRice: '50', stockStamp: 0, unknown: 'ignored' },
            world: '', baseRoot: () => '/root', validId: (v) => /^[\w.-]+$/.test(v), layoutWorldDir: (root, world) => `${root}/worlds/${world}`,
            migrateEconomyShape: (dir) => state.migrated.push(dir), updateEconomy: (dir, patch) => state.economy.push({ dir, patch }),
            updateShops: (dir, patch) => state.shops.push({ dir, patch }), resolveEconomy: (dir) => ({ allowance: 10, ricePrice: 0, dir }),
            readJsonSafe: (file) => (file.endsWith('settings.json') ? { beatTimes: ['08:00', '14:00', '20:00', '22:00'] } : {}),
            layoutWorldFile: (root, world, file) => `${root}/${world}/${file}`, economyPreview: (economy, opts) => { state.previews.push({ economy, opts }); return { sample: true }; }, ...overrides,
        },
    };
}

test('T57 POST /economy：无根409；world非法400；非数字经济键400 BAD_ECONOMY，不调用写引擎', () => {
    assert.equal(applyEconomyPost(economyPostDeps({ baseRoot: () => '' }).deps).status, 409);
    assert.equal(applyEconomyPost(economyPostDeps({ body: { world: '../bad' } }).deps).status, 400);
    const { deps, state } = economyPostDeps({ body: { world: 'w1', allowance: 'abc' } });
    const r = applyEconomyPost(deps);
    assert.equal(r.status, 400); assert.equal(r.body.error, 'BAD_ECONOMY'); assert.match(r.body.message, /allowance 必须是数字/);
    // 原实现先迁移再解析数字补丁；迁移可发生，但不得调用写引擎。
    assert.equal(state.migrated.length, 1);
    assert.equal(state.economy.length + state.shops.length, 0);
});

test('T57 POST /economy：空/缺省键跳过；数字字符串转数；updateEconomy/updateShops 库存补丁；回生效值+预览', () => {
    const { deps, state } = economyPostDeps();
    const r = applyEconomyPost(deps);
    assert.equal(r.status, 200);
    assert.deepEqual(state.migrated, ['/root/worlds/w1']);
    assert.deepEqual(state.economy, [{ dir: '/root/worlds/w1', patch: { allowance: 10, ricePrice: 0, ap: 3, riceStock: 20, stampStock: 5 } }]);
    assert.deepEqual(state.shops, [{ dir: '/root/worlds/w1', patch: { rice: { stock: 50 }, stamp: { stock: 0 } } }]);
    assert.deepEqual(state.previews[0].opts, { beatsPerDay: 4 });
    assert.deepEqual(r.body, { ok: true, allowance: 10, ricePrice: 0, dir: '/root/worlds/w1', preview: { sample: true } });
});

test('T57 POST /economy：无库存修改不调用 updateShops；beatTimes 缺失默认3拍', () => {
    const { deps, state } = economyPostDeps({ body: { world: 'w1', allowance: 7 }, readJsonSafe: () => ({}) });
    const r = applyEconomyPost(deps);
    assert.equal(r.status, 200);
    assert.deepEqual(state.economy[0].patch, { allowance: 7 });
    assert.equal(state.shops.length, 0);
    assert.deepEqual(state.previews[0].opts, { beatsPerDay: 3 });
});

test('T57 POST /economy：写引擎抛错→400 BAD_ECONOMY 带原因；updateShops 抛错也捕获', () => {
    const a = economyPostDeps({ updateEconomy: () => { throw new Error('allowance 超出范围'); } });
    const ra = applyEconomyPost(a.deps);
    assert.equal(ra.status, 400); assert.match(ra.body.message, /超出范围/);
    const b = economyPostDeps({ updateShops: () => { throw new Error('stock invalid'); } });
    const rb = applyEconomyPost(b.deps);
    assert.deepEqual(rb, { status: 400, body: { error: 'BAD_ECONOMY', message: 'stock invalid' } });
});

function agentSessionDeps(overrides = {}) {
    const state = { wakes: [], writes: [], created: [] };
    return {
        state,
        deps: {
            body: { world: 'w1', agent: 'alice' }, baseRoot: () => '/root', validId: (v) => /^[\w.-]+$/.test(v), agentDir: (w, id) => `/homes/${w}/${id}`,
            existsSync: () => true, layoutHomeFile: (root, w, id, file) => `${root}/${w}/${id}/${file}`, readJson: () => ({ id: 'alice', name: '阿狸' }),
            sessionStatus: async () => ({ valid: false, id: null }), ctx: { marker: 1 },
            wakeAgent: async (...args) => { state.wakes.push(args); return { ok: true, events: ['ev1'] }; }, WAKE_TEXT: '醒醒',
            layoutWorkspaceDir: (root, w, id) => `${root}/ws/${w}/${id}`, world: 'queryWorld', agent: 'queryAgent',
            createAgentSession: async (...args) => { state.created.push(args); return { sessionId: 'new1', workspaceId: 'wk1' }; },
            writeFileSync: (file, text) => state.writes.push({ file, text }), now: Date.parse('2026-12-16T02:00:00Z'), ...overrides,
        },
    };
}

test('T57 POST /agent-session：无根409、BAD_ID400、角色不存在404', async () => {
    assert.equal((await handleAgentSession(agentSessionDeps({ baseRoot: () => '' }).deps)).status, 409);
    assert.equal((await handleAgentSession(agentSessionDeps({ body: { world: 'w1', agent: '../bad' } }).deps)).body.error, 'BAD_ID');
    const missing = agentSessionDeps({ existsSync: () => false });
    assert.deepEqual(await handleAgentSession(missing.deps), { status: 404, body: { error: 'NOT_FOUND', message: '没有这个角色' } });
    assert.equal(missing.state.writes.length + missing.state.created.length, 0);
});

test('T57 POST /agent-session：已有会话只唤醒复用，回 reused:true/woke/events，不新建不写meta', async () => {
    const { deps, state } = agentSessionDeps({ readJson: () => ({ id: 'alice', name: '阿狸', workspaceId: 'wk-old' }), sessionStatus: async () => ({ valid: true, id: 's-old' }) });
    const r = await handleAgentSession(deps);
    assert.deepEqual(r, { status: 200, body: { ok: true, agent: 'alice', workspace: '/root/ws/queryWorld/queryAgent', workspaceId: 'wk-old', sessionId: 's-old', reused: true, woke: true, wakeEvents: ['ev1'], error: undefined } });
    assert.equal(state.created.length + state.writes.length, 0);
    assert.deepEqual(state.wakes[0], [{ marker: 1 }, 's-old', '醒醒']);
});

test('T57 POST /agent-session：新建会话→唤醒→写回 agent.json（workspaceId/sessionId/woke/wokeAt/wakeEvents）→201', async () => {
    const { deps, state } = agentSessionDeps();
    const r = await handleAgentSession(deps);
    assert.equal(r.status, 201);
    assert.deepEqual(r.body, { ok: true, agent: 'alice', workspace: '/root/ws/queryWorld/queryAgent', workspaceId: 'wk1', sessionId: 'new1', woke: true, wakeEvents: ['ev1'], error: undefined });
    assert.deepEqual(state.created[0], [{ marker: 1 }, '/homes/w1/alice', '阿狸', 'zawaluduo', undefined]);
    assert.deepEqual(state.wakes[0], [{ marker: 1 }, 'new1', '醒醒']);
    assert.equal(state.writes.length, 1);
    assert.equal(state.writes[0].file, '/root/w1/alice/agent.json');
    assert.deepEqual(JSON.parse(state.writes[0].text), { id: 'alice', name: '阿狸', workspaceId: 'wk1', sessionId: 'new1', woke: true, wokeAt: '2026-12-16T02:00:00.000Z', wakeEvents: ['ev1'] });
});

test('T57 POST /agent-session：创建抛错→500 error 文本不写盘；新建后唤醒失败仍201并保留 wakeError/events', async () => {
    const fail = agentSessionDeps({ createAgentSession: async () => { throw new Error('create-boom'); } });
    const f = await handleAgentSession(fail.deps);
    assert.equal(f.status, 500);
    assert.equal(f.body.ok, false);
    assert.equal(f.body.error, 'create-boom');
    assert.equal(fail.state.writes.length, 0);
    const { deps, state } = agentSessionDeps({ wakeAgent: async (...args) => { state.wakes.push(args); return { ok: false, error: 'BUSY', events: ['ev-fail'] }; } });
    const r = await handleAgentSession(deps);
    assert.equal(r.status, 201);
    assert.equal(r.body.ok, true); assert.equal(r.body.woke, false); assert.deepEqual(r.body.wakeEvents, ['ev-fail']);
    const meta = JSON.parse(state.writes[0].text);
    assert.equal(meta.wakeError, 'BUSY'); assert.equal(meta.woke, undefined); assert.equal(meta.wokeAt, undefined);
});

function agentCreateDeps(overrides = {}) {
    const state = { layouts: [], sessions: [], wakes: [], writes: [], audits: [], faults: [] };
    return {
        state,
        deps: {
            body: { world: 'w1', id: 'alice', name: ' 阿狸 ', model: { provider: 'p', model: 'm', reasoningEffort: 'high' } },
            baseRoot: () => '/root', validId: (v) => /^[\w.-]+$/.test(v),
            createAgentLayout: (...args) => { state.layouts.push(args); return { id: 'alice', name: '阿狸', home: '/root/w1/alice', workspace: '/root/ws/w1/alice', token: 'tok-1' }; },
            readJson: () => ({ id: 'alice', model: { provider: 'p', model: 'm' } }), join: (...p) => p.join('/'),
            createAgentSession: async (...args) => { state.sessions.push(args); return { sessionId: 's1', workspaceId: 'wk1' }; }, ctx: { marker: 1 },
            recordFault: (root, f) => state.faults.push({ root, f }),
            wakeAgent: async (...args) => { state.wakes.push(args); return { ok: true, events: ['ev1'] }; }, WAKE_TEXT: '醒醒',
            writeFileSync: (file, text) => state.writes.push({ file, text }),
            auditGenesis: (ctx, entry) => state.audits.push({ ctx, entry }), now: Date.parse('2026-12-16T03:00:00Z'), ...overrides,
        },
    };
}

test('T57 POST /agents：非法 id/world →400 BAD_ID，不建数据；createAgentLayout 抛错→500 CREATE_FAILED', async () => {
    for (const body of [{ world: 'w1', id: '../bad', name: 'x' }, { world: '../bad', id: 'alice', name: 'x' }]) {
        const { deps, state } = agentCreateDeps({ body });
        const r = await handleAgentCreate(deps);
        assert.equal(r.status, 400); assert.equal(r.body.error, 'BAD_ID'); assert.equal(state.layouts.length, 0);
    }
    const { deps, state } = agentCreateDeps({ createAgentLayout: () => { throw new Error('disk full'); } });
    const r = await handleAgentCreate(deps);
    assert.deepEqual(r, { status: 500, body: { error: 'CREATE_FAILED', message: 'disk full' } });
    assert.equal(state.audits.length, 0);
});

test('T57 POST /agents：成功建数据/会话/唤醒/写meta/审计；model 白名单只传 provider/model/reasoningEffort', async () => {
    const { deps, state } = agentCreateDeps();
    const r = await handleAgentCreate(deps);
    assert.equal(r.status, 201);
    assert.deepEqual(r.body, { ok: true, agent: { id: 'alice', name: '阿狸' }, token: 'tok-1', home: '/root/w1/alice', workspace: '/root/ws/w1/alice', workspaceId: 'wk1', sessionId: 's1', woke: true, wakeEvents: ['ev1'], wakeError: undefined, sessionError: undefined });
    assert.deepEqual(state.layouts[0], ['w1', 'alice', '阿狸', { provider: 'p', model: 'm', reasoningEffort: 'high' }]);
    assert.deepEqual(state.sessions[0], [{ marker: 1 }, '/root/w1/alice', '阿狸', 'zawaluduo', { provider: 'p', model: 'm' }]);
    assert.deepEqual(state.wakes[0], [{ marker: 1 }, 's1', '醒醒']);
    assert.equal(state.writes.length, 1);
    assert.equal(state.writes[0].file, '/root/w1/alice/agent.json');
    assert.deepEqual(JSON.parse(state.writes[0].text), { id: 'alice', model: { provider: 'p', model: 'm' }, workspaceId: 'wk1', sessionId: 's1', woke: true, wokeAt: '2026-12-16T03:00:00.000Z', wakeEvents: ['ev1'] });
    assert.deepEqual(state.audits, [{ ctx: { marker: 1 }, entry: { action: 'agent.create', world: 'w1', agent: 'alice', name: '阿狸' } }]);
    assert.equal(state.faults.length, 0);
});

test('T57 POST /agents：会话创建失败→仍201带 sessionError，记 agent:session 故障，不唤醒不写 meta 但审计', async () => {
    const { deps, state } = agentCreateDeps({ createAgentSession: async () => { throw new Error('session-boom'); } });
    const r = await handleAgentCreate(deps);
    assert.equal(r.status, 201);
    assert.equal(r.body.ok, true); assert.equal(r.body.sessionId, undefined); assert.equal(r.body.sessionError, 'session-boom'); assert.equal(r.body.woke, false);
    assert.deepEqual(state.faults, [{ root: '/root', f: { key: 'agent:session', text: 'w1/alice: session-boom' } }]);
    assert.equal(state.wakes.length + state.writes.length, 0);
    assert.equal(state.audits.length, 1);
});

test('T57 POST /agents：唤醒失败仍201；meta 保留 wakeError/events 且 woke:false 不写 wokeAt', async () => {
    const { deps, state } = agentCreateDeps({ wakeAgent: async (...args) => { state.wakes.push(args); return { ok: false, error: 'BUSY', events: ['ev-fail'] }; } });
    const r = await handleAgentCreate(deps);
    assert.equal(r.status, 201);
    assert.equal(r.body.woke, false); assert.equal(r.body.wakeError, 'BUSY'); assert.deepEqual(r.body.wakeEvents, ['ev-fail']);
    const meta = JSON.parse(state.writes[0].text);
    assert.equal(meta.woke, false); assert.equal(meta.wakeError, 'BUSY'); assert.deepEqual(meta.wakeEvents, ['ev-fail']); assert.ok(!('wokeAt' in meta));
});

test('新建角色带人设：fields/prompt 在会话与唤醒之前落盘；who.md 同步；名字缺省用显示名', async () => {
    const order = [];
    const personas = [];
    const { deps, state } = agentCreateDeps({
        body: { world: 'w1', id: 'alice', name: ' 阿狸 ', fields: { 她是谁: '写作者', 性格: '安静' }, prompt: '# 我眼里的世界\n\n有雪。' },
        savePersonaFields: (world, id, meta, fields) => { order.push('persona'); personas.push([world, id, fields]); },
        createAgentSession: async () => { order.push('session'); return { sessionId: 's1', workspaceId: 'wk1' }; },
        wakeAgent: async () => { order.push('wake'); return { ok: true, events: ['ev1'] }; },
    });
    const r = await handleAgentCreate(deps);
    assert.equal(r.status, 201);
    assert.deepEqual(personas, [['w1', 'alice', { 她是谁: '写作者', 性格: '安静', 名字: '阿狸' }]]);
    assert.deepEqual(order, ['persona', 'session', 'wake']);
    const who = state.writes.find((w) => w.file.endsWith('/who.md'));
    assert.equal(who.text, '# 阿狸\n\n写作者\n');
    const prompt = state.writes.find((w) => w.file.endsWith('/prompt.md'));
    assert.equal(prompt.text, '# 我眼里的世界\n\n有雪。\n');
});

test('新建角色不带人设：保持旧行为，不调 savePersonaFields、不写 who.md/prompt.md', async () => {
    let called = 0;
    const { deps, state } = agentCreateDeps({ savePersonaFields: () => { called += 1; } });
    const r = await handleAgentCreate(deps);
    assert.equal(r.status, 201);
    assert.equal(called, 0);
    assert.equal(state.writes.filter((w) => w.file.endsWith('/who.md') || w.file.endsWith('/prompt.md')).length, 0);
});

test('新建角色：fields 不是对象（数组/字符串）按未带人设处理，不会把脏值写进 persona', async () => {
    let called = 0;
    const { deps } = agentCreateDeps({ body: { world: 'w1', id: 'alice', name: '阿狸', fields: ['她是谁'] }, savePersonaFields: () => { called += 1; } });
    const r = await handleAgentCreate(deps);
    assert.equal(r.status, 201);
    assert.equal(called, 0);
});

function worldCreateDeps(overrides = {}) {
    const state = { mkdirs: [], writes: [], atomics: [], cities: [], rules: [], layouts: [], sessions: [], wakes: [], audits: [] };
    return {
        state,
        deps: {
            body: { id: 'newworld', name: '新世界' }, baseRoot: () => '/root', validId: (v) => /^[\w.-]+$/.test(v), worldDir: (id) => `/root/worlds/${id}`,
            existsSync: () => false, layoutWorldMetaFile: (root, id) => `${root}/worlds/${id}/world.json`, join: (...p) => p.join('/'),
            mkdirSync: (dir, opts) => state.mkdirs.push({ dir, opts }), writeFileSync: (file, text) => state.writes.push({ file, text }),
            ensureCityLord: (id) => state.cities.push(id), ensureWorldRules: (id) => state.rules.push(id),
            createAgentLayout: (...args) => { state.layouts.push(args); return { id: args[1], name: args[2], token: 'tok', home: `/root/worlds/${args[0]}/homes/${args[1]}`, workspace: `/root/ws/${args[0]}/${args[1]}` }; },
            worldPath: (id, file) => `/root/worlds/${id}/${file}`, readJsonSafe: () => ({}), writeFileAtomic: (file, text) => state.atomics.push({ file, text }),
            ctx: { marker: 1 }, createAgentSession: async (...args) => { state.sessions.push(args); return { sessionId: 's1', workspaceId: 'wk1' }; },
            wakeAgent: async (...args) => { state.wakes.push(args); return { ok: true, events: ['ev1'] }; }, WAKE_TEXT: '醒醒',
            readJson: () => ({ id: 'alice', name: '阿狸' }), auditGenesis: (ctx, entry) => state.audits.push({ ctx, entry }), now: Date.parse('2026-12-16T04:00:00Z'), ...overrides,
        },
    };
}

test('T57 POST /worlds：无根409；非法世界/角色id→400 BAD_ID；已存在409 ALREADY_EXISTS（都不建目录）', async () => {
    const root = worldCreateDeps({ baseRoot: () => '' });
    assert.equal((await handleWorldCreate(root.deps)).status, 409);
    for (const body of [{ id: '../bad' }, { id: 'ok', agentId: '../bad' }]) {
        const { deps, state } = worldCreateDeps({ body });
        const r = await handleWorldCreate(deps);
        assert.equal(r.status, 400); assert.equal(r.body.error, 'BAD_ID'); assert.equal(state.mkdirs.length, 0);
    }
    const exists = worldCreateDeps({ existsSync: () => true });
    const r = await handleWorldCreate(exists.deps);
    assert.equal(r.status, 409); assert.equal(r.body.error, 'ALREADY_EXISTS');
    assert.equal(exists.state.mkdirs.length + exists.state.writes.length + exists.state.audits.length, 0);
});

test('T57 POST /worlds：无 agentId →建4子目录+world.json+ensureCityLord/rules+仅 world.create 审计；201 agent undefined', async () => {
    const { deps, state } = worldCreateDeps();
    const r = await handleWorldCreate(deps);
    assert.equal(r.status, 201);
    assert.deepEqual(r.body.world, { id: 'newworld', name: '新世界' });
    assert.equal(r.body.agent, undefined);
        assert.deepEqual(state.mkdirs.map((m) => m.dir), ['/root/worlds/newworld/shared/lore', '/root/worlds/newworld/shared/album', '/root/worlds/newworld/homes']);
    assert.ok(state.mkdirs.every((m) => m.opts.recursive === true));
    assert.equal(state.writes.length, 1);
    assert.equal(state.writes[0].file, '/root/worlds/newworld/world.json');
    assert.deepEqual(JSON.parse(state.writes[0].text), { schemaVersion: 2, id: 'newworld', name: '新世界', createdAt: '2026-12-16T04:00:00.000Z' });
    assert.deepEqual(state.cities, ['newworld']); assert.deepEqual(state.rules, ['newworld']);
    assert.deepEqual(state.audits, [{ ctx: { marker: 1 }, entry: { action: 'world.create', world: 'newworld', name: '新世界' } }]);
    assert.equal(state.layouts.length + state.sessions.length + state.atomics.length, 0);
});

test('T57 POST /worlds：带首个角色→默认名、写 primaryAgent、建会话/唤醒/写meta、201带agent）+两条审计', async () => {
    const { deps, state } = worldCreateDeps({ body: { id: 'newworld', name: '', agentId: 'alice', agentName: '' } });
    const r = await handleWorldCreate(deps);
    assert.equal(r.status, 201);
    assert.deepEqual(r.body.world, { id: 'newworld', name: 'newworld' });
    assert.deepEqual(r.body.agent, { id: 'alice', name: 'alice', token: 'tok', home: '/root/worlds/newworld/homes/alice', workspace: '/root/ws/newworld/alice', workspaceId: 'wk1', sessionId: 's1', woke: true, wakeError: undefined, sessionError: undefined });
    assert.deepEqual(state.layouts, [['newworld', 'alice', 'alice']]);
    assert.equal(state.atomics.length, 1);
    assert.equal(state.atomics[0].file, '/root/worlds/newworld/settings.json');
    assert.deepEqual(JSON.parse(state.atomics[0].text), { primaryAgent: 'alice' });
    assert.deepEqual(state.sessions[0], [{ marker: 1 }, '/root/worlds/newworld/homes/alice', 'alice']);
    assert.deepEqual(state.wakes[0], [{ marker: 1 }, 's1', '醒醒']);
    const metaWrite = state.writes.find((w) => w.file.endsWith('/alice/agent.json'));
    assert.ok(metaWrite);
    assert.deepEqual(JSON.parse(metaWrite.text), { id: 'alice', name: '阿狸', workspaceId: 'wk1', sessionId: 's1', woke: true, wokeAt: '2026-12-16T04:00:00.000Z' });
    assert.deepEqual(state.audits.map((a) => a.entry), [{ action: 'world.create', world: 'newworld', name: 'newworld' }, { action: 'agent.create', world: 'newworld', agent: 'alice', name: 'alice' }]);
});

test('T57 POST /worlds：已配 primaryAgent 不重写 settings；agent layout失败→500 AGENT_FAILED 不审计；会话失败→201 agent.sessionError', async () => {
    const existing = worldCreateDeps({ body: { id: 'newworld', name: 'x', agentId: 'alice' }, readJsonSafe: () => ({ primaryAgent: 'bob' }) });
    await handleWorldCreate(existing.deps);
    assert.equal(existing.state.atomics.length, 0);
    const bad = worldCreateDeps({ body: { id: 'newworld', agentId: 'alice' }, createAgentLayout: () => { throw new Error('layout-boom'); } });
    const rb = await handleWorldCreate(bad.deps);
    assert.deepEqual(rb, { status: 500, body: { error: 'AGENT_FAILED', message: 'layout-boom' } });
    assert.equal(bad.state.audits.length, 0);
    const session = worldCreateDeps({ body: { id: 'newworld', agentId: 'alice' }, createAgentSession: async () => { throw new Error('session-boom'); } });
    const rs = await handleWorldCreate(session.deps);
    assert.equal(rs.status, 201);
    assert.equal(rs.body.agent.sessionError, 'session-boom'); assert.equal(rs.body.agent.sessionId, undefined);
    assert.ok(!session.state.writes.some((w) => w.file.endsWith('/alice/agent.json')));
    assert.equal(session.state.audits.length, 2);
});
test('新建世界带首角色人设：fields/prompt 写入首角色（名字缺省用角色名）', async () => {
    const personas = [];
    const { deps, state } = worldCreateDeps({
        body: { id: 'newworld', name: '新世界', agentId: 'alice', agentName: '阿狸', fields: { 她是谁: '旅行者', 性格: '好奇' }, prompt: '你住在海边。' },
        savePersonaFields: (...args) => personas.push(args),
    });
    const r = await handleWorldCreate(deps);
    assert.equal(r.status, 201);
    assert.equal(personas.length, 1);
    assert.equal(personas[0][0], 'newworld');
    assert.equal(personas[0][1], 'alice');
    assert.deepEqual(personas[0][3], { 她是谁: '旅行者', 性格: '好奇', 名字: '阿狸' });
    assert.equal(state.writes.find((w) => w.file.endsWith('/who.md')).text, '# 阿狸\n\n旅行者\n');
    assert.equal(state.writes.find((w) => w.file.endsWith('/prompt.md')).text, '你住在海边。\n');
});

test('新建世界不带首角色：不调 savePersonaFields', async () => {
    let called = 0;
    const { deps } = worldCreateDeps({ savePersonaFields: () => { called += 1; } });
    const r = await handleWorldCreate(deps);
    assert.equal(r.status, 201);
    assert.equal(called, 0);
});

test('T68 /health payload：注入 trashStats 时带回收站摘要；统计失败不影响 ok；不注入则无该字段', () => {
    const { deps } = healthDeps({ root: '/world-root' });
    const trash = { count: 3, bytes: 2048, keepDays: 30, keepCount: 50 };
    const withTrash = buildHealthPayload({ ...deps, trashStats: () => trash });
    assert.deepEqual(withTrash.trash, trash);
    assert.equal(withTrash.ok, true);
    const broken = buildHealthPayload({ ...deps, trashStats: () => { throw new Error('boom'); } });
    assert.equal(broken.ok, true);
    assert.equal('trash' in broken, false);
    const plain = buildHealthPayload(deps);
    assert.equal('trash' in plain, false);
});

test('T75 GET /clock：注入 readUsageHistory 时带近 7 天 history；不注入则形状不变', () => {
    const history = [{ day: '2026-12-10', total: 0 }, { day: '2026-12-16', total: 120 }];
    const base = {
        loadSettings: () => ({ clock: { enabled: true, time: '00:30', prompt: '记一笔' }, tokenWorldLimit: 100 }),
        localDay: () => '2026-12-16', readSpend: () => ({ day: '2026-12-16', yuan: 1 }),
        readUsage: () => ({ world: { total: 120 }, residents: {}, kinds: {} }),
        nextClockAt: () => 'x', unknownPricedModels: [], tokenGate: () => ({ run: false }), resolveModelSelection: () => ({}),
    };
    const withHistory = buildClockGetResponse({ ...base, readUsageHistory: () => history }).body;
    assert.deepEqual(withHistory.history, history);
    assert.equal(withHistory.tokens.used, 120);
    const without = buildClockGetResponse(base).body;
    assert.equal('history' in without, false);
});

test('T72 POST /world {fields}：字段类型校验；成功回 fields/text 并写审计；失败不写盘', () => {
    const saved = [];
    const audits = [];
    const deps = {
        world: 'w1',
        saveWorldFields: (world, fields) => { saved.push([world, fields]); return { fields: { ...fields }, text: '# 新世界' }; },
        auditGenesis: (ctx, entry) => audits.push([ctx, entry]),
        ctx: { marker: 1 },
    };
    for (const fields of [null, [], 'x', { 世界名: 3 }, { 规矩: ['a'] }]) {
        const bad = applyWorldFieldsPost({ ...deps, body: { fields } });
        assert.equal(bad.status, 400);
        assert.equal(bad.body.error, 'BAD_WORLD_FIELDS');
    }
    assert.equal(saved.length, 0);
    const ok = applyWorldFieldsPost({ ...deps, body: { fields: { 世界名: '新世界', 这是什么地方: '地方' } } });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.ok, true);
    assert.equal(ok.body.text, '# 新世界');
    assert.deepEqual(ok.body.fields, { 世界名: '新世界', 这是什么地方: '地方' });
    assert.equal(saved.length, 1);
    assert.equal(saved[0][0], 'w1');
    assert.deepEqual(audits[0][1], { action: 'world.fields.save', world: 'w1' });
});

test('T72 GET /world：注入 worldFields/worldPreview 时带五层字段与渲染副本；不注入则形状不变', () => {
    const base = {
        world: 'w1', listAgents: () => [], worldFileList: () => ({ lore: [] }),
        placesForOverview: () => [], readJsonSafe: () => ({}), worldPath: (w, n) => `/${w}/${n}`,
        worldMeta: () => ({ id: 'w1', name: '测试世界' }), worldDocInfo: () => ({ path: 'world.md', exists: true, bytes: 1 }),
        primaryAgent: null,
    };
    const withFields = buildWorldResponse({ ...base, worldFields: { 世界名: '新世界' }, worldPreview: '# 新世界' });
    assert.deepEqual(withFields.worldFields, { 世界名: '新世界' });
    assert.equal(withFields.worldLayers.length, 5);
    assert.equal(withFields.worldPreview, '# 新世界');
    const legacy = buildWorldResponse(base);
    assert.equal('worldFields' in legacy, false);
    assert.equal('worldLayers' in legacy, false);
    assert.equal('worldPreview' in legacy, false);
});

test('T74 allowanceView：没设/设 0/设 80 与默认回落', () => {
    assert.deepEqual(allowanceView({}, { allowance: 50 }), { own: null, effective: 50, worldDefault: 50 });
    assert.deepEqual(allowanceView({ allowance: 0 }, { allowance: 50 }), { own: 0, effective: 0, worldDefault: 50 });
    assert.deepEqual(allowanceView({ allowance: 80 }, { allowance: 50 }), { own: 80, effective: 80, worldDefault: 50 });
    assert.deepEqual(allowanceView({ allowance: 'x' }, { allowance: 50 }), { own: null, effective: 50, worldDefault: 50 });
});

test('T74 GET /agent-allowance：校验 / 404 / 正常返回 allowanceView', () => {
    const base = {
        validId: (v) => typeof v === 'string' && /^[\w.-]+$/.test(v),
        agentDir: (w, a) => `/root/worlds/${w}/homes/${a}`,
        existsSync: () => true,
        layoutHomeFile: (root, w, a, name) => `${root}/worlds/${w}/homes/${a}/${name}`,
        baseRoot: () => '/root',
        readJson: () => ({ id: 'a', allowance: 80 }),
        resolveEconomy: () => ({ allowance: 50 }),
        worldDir: (w) => `/root/worlds/${w}`,
    };
    assert.equal(buildAgentAllowanceResponse({ ...base, world: '../bad', agent: 'a' }).status, 400);
    assert.equal(buildAgentAllowanceResponse({ ...base, world: 'w', agent: 'a', existsSync: () => false }).status, 404);
    const ok = buildAgentAllowanceResponse({ ...base, world: 'w', agent: 'a' });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.body.allowance, { own: 80, effective: 80, worldDefault: 50 });
});

test('T74 POST /agent-allowance：先校验再写盘；设置/清除/一次性发放与审计', () => {
    const state = { meta: { id: 'a', name: 'A' }, writes: [], grants: [], audits: [] };
    const deps = {
        world: 'w', agent: 'a',
        validId: (v) => typeof v === 'string' && /^[\w.-]+$/.test(v),
        agentDir: (w, a) => `/root/worlds/${w}/homes/${a}`,
        existsSync: () => true,
        layoutHomeFile: () => '/root/worlds/w/homes/a/agent.json',
        baseRoot: () => '/root',
        readJson: () => state.meta,
        writeFileSync: (file, text) => { state.writes.push(text); state.meta = JSON.parse(text); },
        resolveEconomy: () => ({ allowance: 50 }),
        worldDir: () => '/root/worlds/w',
        grantAllowance: (opts) => { state.grants.push(opts); return { ok: true, amount: opts.amount, money: 100 }; },
        auditGenesis: (ctx, entry) => state.audits.push(entry),
        ctx: {},
    };
    assert.equal(applyAgentAllowancePost({ ...deps, body: {} }).body.error, 'EMPTY_PATCH');
    for (const allowance of [-1, 10001, 'abc', true])
        assert.equal(applyAgentAllowancePost({ ...deps, body: { allowance } }).body.error, 'BAD_ALLOWANCE');
    for (const grant of [0, -5, 10001, 'abc'])
        assert.equal(applyAgentAllowancePost({ ...deps, body: { grant } }).body.error, 'BAD_GRANT');
    assert.equal(applyAgentAllowancePost({ ...deps, body: { allowance: 80, grant: -1 } }).body.error, 'BAD_GRANT');
    assert.equal(state.writes.length, 0, '任何一项不合法都不写盘、不发钱');
    assert.equal(applyAgentAllowancePost({ ...deps, existsSync: () => false, body: { allowance: 1 } }).status, 404);

    const set = applyAgentAllowancePost({ ...deps, body: { allowance: '80' } });
    assert.equal(set.status, 200);
    assert.equal(state.meta.allowance, 80);
    assert.deepEqual(set.body.allowance, { own: 80, effective: 80, worldDefault: 50 });
    assert.equal(state.audits.at(-1).action, 'agent.allowance.set');

    const cleared = applyAgentAllowancePost({ ...deps, body: { allowance: null } });
    assert.equal(cleared.status, 200);
    assert.equal('allowance' in state.meta, false);
    assert.deepEqual(cleared.body.allowance, { own: null, effective: 50, worldDefault: 50 });

    const granted = applyAgentAllowancePost({ ...deps, body: { grant: 12.34 } });
    assert.equal(granted.status, 200);
    assert.equal(state.grants.length, 1);
    assert.equal(state.grants[0].amount, 12.34);
    assert.equal(state.grants[0].worldDir, '/root/worlds/w');
    assert.deepEqual(granted.body.grant, { amount: 12.34, money: 100 });
    assert.equal(state.audits.at(-1).action, 'agent.allowance.grant');

    const both = applyAgentAllowancePost({ ...deps, body: { allowance: 0, grant: 5 } });
    assert.equal(both.status, 200);
    assert.equal(state.meta.allowance, 0);
    assert.equal(both.body.allowance.own, 0);
    assert.equal(both.body.allowance.effective, 0);
    assert.equal(state.grants.length, 2);
});
