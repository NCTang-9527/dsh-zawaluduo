/**
 * T57 控制台 handler 抽取起步：直接单测已抽到 plugin/routes.mjs 的纯 payload 构建器。
 * 覆盖 /health、GET /models、GET /config 三路；依赖全部注入，不需要 DSH。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import {
    buildConfigPayload, buildHealthPayload, buildModelsPayload,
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
