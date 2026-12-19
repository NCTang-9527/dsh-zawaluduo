/**
 * T68 删除角色外围清理的纯逻辑测试（零 DSH / 零文件系统）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { releaseWorkspace, sessionIdsFor, workspaceRecordFor } from '../plugin/lib/agent-cleanup.mjs';

test('workspaceRecordFor：按规范化路径找记录；坏记录/坏路径跳过', () => {
    const records = [
        null,
        { id: 'bad' },
        { id: 'a', path: 'C:\\world\\homes\\alice\\workspace' },
        { id: 'b', path: 'C:\\world\\homes\\bob\\workspace' },
    ];
    assert.equal(workspaceRecordFor(records, 'C:/world/homes/alice/workspace', (p) => p.replace(/\\/g, '/')), records[2]);
    assert.equal(workspaceRecordFor(records, '/nope', (p) => p), undefined);
    assert.equal(workspaceRecordFor(records, undefined), undefined);
});

test('sessionIdsFor：当前/上一代 + 工作区成员，去重且保持顺序', () => {
    const ids = sessionIdsFor(
        { sessionId: 's-new', previousSessionId: 's-old' },
        { sessionIds: ['s-old', 's-new', 's-extra', 's-extra'] },
    );
    assert.deepEqual(ids, ['s-new', 's-old', 's-extra']);
    assert.deepEqual(sessionIdsFor({}, undefined), []);
    assert.deepEqual(sessionIdsFor(null, { sessionIds: ['x'] }), ['x']);
});

test('releaseWorkspace：detach → archive → delete 的顺序；全部成功时 cleaned 三个都记上', async () => {
    const calls = [];
    const record = {
        id: 'ws-1',
        sessionIds: ['s-1'],
        async detachSession(id) { calls.push(['detach', id]); },
    };
    const registry = {
        async archiveSession(id, options) { calls.push(['archive', id, options]); },
        async delete(id) { calls.push(['delete', id]); },
    };
    const result = await releaseWorkspace({ registry, record, sessionIds: ['s-1', 's-2'] });
    assert.deepEqual(calls, [
        ['detach', 's-1'],
        ['detach', 's-2'],
        ['archive', 's-1', { stopActivity: true }],
        ['archive', 's-2', { stopActivity: true }],
        ['delete', 'ws-1'],
    ]);
    assert.deepEqual(result.cleaned, { detached: ['s-1', 's-2'], archived: ['s-1', 's-2'], workspace: 'ws-1' });
    assert.deepEqual(result.skipped, []);
});

test('releaseWorkspace：某一步失败只记 skipped，不阻断后续 archive/delete', async () => {
    const reached = [];
    const record = {
        id: 'ws-1',
        async detachSession(id) { if (id === 's-bad') throw new Error('detach-busy'); reached.push(['detach', id]); },
    };
    const registry = {
        async archiveSession(id) { if (id === 's-bad') throw new Error('already active'); reached.push(['archive', id]); },
        async delete(id) { reached.push(['delete', id]); },
    };
    const result = await releaseWorkspace({ registry, record, sessionIds: ['s-bad', 's-ok'] });
    assert.deepEqual(result.cleaned, { detached: ['s-ok'], archived: ['s-ok'], workspace: 'ws-1' });
    assert.deepEqual(result.cleaned.archived, ['s-ok']);
    assert.equal(result.skipped.length, 2);
    assert.equal(result.skipped[0].step, 'detachSession');
    assert.equal(result.skipped[1].step, 'archiveSession');
    assert.deepEqual(reached, [['detach', 's-ok'], ['archive', 's-ok'], ['delete', 'ws-1']]);
});

test('releaseWorkspace：没有 record 也尝试 archive 已知会话；registry 缺 archive/delete 时记 skipped', async () => {
    const result = await releaseWorkspace({ registry: {}, record: undefined, sessionIds: ['s-1'] });
    assert.deepEqual(result.cleaned, { detached: [], archived: [], workspace: null });
    assert.equal(result.skipped.length, 1);
    assert.equal(result.skipped[0].step, 'archiveSession');
    assert.match(result.skipped[0].error, /不可用/);
});
