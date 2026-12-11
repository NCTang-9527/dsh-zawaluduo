/**
 * 会话轮换的单元测试（node:test，零依赖）。
 *
 * 轮换是**不可逆**的：换了会话，之前那些对话她就再也看不见了。
 * 所以两个判断必须钉死——什么时候允许换、换完之后 `agent.json` 长什么样。
 *
 * 跑：node --test --test-isolation=none tests/session-rotate.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ROTATION_IDLE_MS, rotationDue, rotatedMeta, shouldCompactAfterSummary, shouldQueueRotation, shouldRotateSession } from '../plugin/lib/session-rotate.mjs';

test('shouldRotateSession：日结跑成 + 已激活 + 开关开 → 换', () => {
    assert.equal(shouldRotateSession({ enabled: true, summaryOk: true, activated: true }), true);
});

test('shouldRotateSession：日结没跑成就不换（她还没写日记）', () => {
    assert.equal(shouldRotateSession({ summaryOk: false }), false, '日结失败时换会话 = 抹掉这一天最后的记忆');
    assert.equal(shouldRotateSession({ summaryOk: undefined }), false);
});

test('shouldRotateSession：关掉开关就不换（想让她跨天还记得原话）', () => {
    assert.equal(shouldRotateSession({ enabled: false, summaryOk: true }), false);
});

test('shouldRotateSession：没激活的居民没有会话要换', () => {
    assert.equal(shouldRotateSession({ summaryOk: true, activated: false }), false);
});

test('rotatedMeta：换新会话 id，旧 id 留档', () => {
    const meta = { name: '鲸鲸', color: '#c9a227', sessionId: 'old-s', workspaceId: 'ws-1', woke: true, wokeAt: '2026-12-06T00:00:00.000Z', wakeError: 'x' };
    const next = rotatedMeta(meta, { sessionId: 'new-s', workspaceId: 'ws-1', at: '2026-12-06T16:00:00.000Z' });
    assert.equal(next.sessionId, 'new-s');
    assert.equal(next.previousSessionId, 'old-s');
    assert.equal(next.rotatedAt, '2026-12-06T16:00:00.000Z');
    assert.equal(next.name, '鲸鲸', '其它字段原样保留');
    assert.equal(next.color, '#c9a227');
});

test('rotatedMeta：新会话是「没醒过」的状态', () => {
    const next = rotatedMeta({ sessionId: 'old-s', woke: true, wokeAt: 'a', wakeError: 'b' }, { sessionId: 'new-s' });
    assert.equal(next.woke, false);
    assert.equal('wokeAt' in next, false);
    assert.equal('wakeError' in next, false);
});

test('rotatedMeta：不修改传进来的对象', () => {
    const meta = { sessionId: 'old-s', name: 'x' };
    const next = rotatedMeta(meta, { sessionId: 'new-s' });
    assert.equal(meta.sessionId, 'old-s', '入参不该被改');
    assert.notEqual(next, meta);
});

test('rotatedMeta：拿不到新 id 时保留原来的（宁可不换，不要把会话弄丢）', () => {
    const next = rotatedMeta({ sessionId: 'old-s' }, { workspaceId: 'ws-2' });
    assert.equal(next.sessionId, 'old-s');
    assert.equal(next.workspaceId, 'ws-2');
});

test('rotatedMeta：空 meta 也能用', () => {
    const next = rotatedMeta(undefined, { sessionId: 'new-s' });
    assert.equal(next.sessionId, 'new-s');
    assert.equal(next.woke, false);
    assert.equal('previousSessionId' in next, false, '本来就没有旧会话，不该写个空的进去');
});

// ---------- T07：排队与兑现 ----------

test('shouldQueueRotation：三个硬条件缺一不排', () => {
    const now = Date.parse('2026-12-12T00:10:00Z');
    assert.equal(shouldQueueRotation({ summaryOk: true, now }), true);
    assert.equal(shouldQueueRotation({ summaryOk: false, now }), false, '日结没跑成不排');
    assert.equal(shouldQueueRotation({ summaryOk: true, enabled: false, now }), false, '关了轮换不排');
    assert.equal(shouldQueueRotation({ summaryOk: true, activated: false, now }), false, '没住进来不排');
});

test('shouldQueueRotation：rotateEveryDays 没到就不排', () => {
    const now = Date.parse('2026-12-12T00:10:00Z');
    // 距上次 40 小时：按 1 天算到了，按 2 天算没到
    const rotatedAt = '2026-12-10T08:00:00.000Z';
    assert.equal(shouldQueueRotation({ summaryOk: true, rotatedAt, rotateEveryDays: 1, now }), true);
    assert.equal(shouldQueueRotation({ summaryOk: true, rotatedAt, rotateEveryDays: 2, now }), false);
    // 从没轮换过（没有 rotatedAt）→ 立刻可以排
    assert.equal(shouldQueueRotation({ summaryOk: true, rotatedAt: undefined, rotateEveryDays: 7, now }), true);
});

test('rotationDue：没有 pending 不兑现', () => {
    assert.deepEqual(rotationDue({}), { due: false, reason: 'no-pending' });
});

test('rotationDue：活动守卫——刚说过话就不换', () => {
    const now = Date.parse('2026-12-12T08:00:00Z');
    const pending = { since: '2026-12-12T00:10:00.000Z', day: '2026-12-12' };
    assert.equal(rotationDue({ pending, lastActivityAt: now - 60_000, now }).due, false);
    assert.equal(rotationDue({ pending, lastActivityAt: now - ROTATION_IDLE_MS - 1, now }).due, true);
    // 不知道最后活动（0）时放行：宁可换，也不要永远排着
    assert.equal(rotationDue({ pending, lastActivityAt: 0, now }).due, true);
});

test('rotationDue：日结后的兜底只兑现「之前某天」排的', () => {
    const now = Date.parse('2026-12-12T23:59:00Z');
    const sameDay = { since: '2026-12-12T00:10:00.000Z', day: '2026-12-12' };
    const older = { since: '2026-12-11T00:10:00.000Z', day: '2026-12-11' };
    assert.deepEqual(rotationDue({ pending: sameDay, now, allowSameDay: false, today: '2026-12-12' }), { due: false, reason: 'queued-today' });
    assert.equal(rotationDue({ pending: older, now, allowSameDay: false, today: '2026-12-12' }).due, true);
    // 唤醒路径（allowSameDay 默认 true）当天排的当天就能兑现
    assert.equal(rotationDue({ pending: sameDay, now, today: '2026-12-12' }).due, true);
});
// ---------- T09b：日结后压缩 ----------

test('shouldCompactAfterSummary：轮换开着就永远不压', () => {
    assert.deepEqual(shouldCompactAfterSummary({ rotateSession: true, lastInput: 999_999 }), { compact: false, reason: 'rotation-on' });
});

test('shouldCompactAfterSummary：轮换关掉才看阈值', () => {
    assert.equal(shouldCompactAfterSummary({ rotateSession: false, lastInput: 10_000 }).compact, false);
    assert.equal(shouldCompactAfterSummary({ rotateSession: false, lastInput: 60_000 }).compact, true);
    assert.equal(shouldCompactAfterSummary({ rotateSession: false, lastInput: 60_001 }).compact, true);
    assert.deepEqual(shouldCompactAfterSummary({ rotateSession: false, lastInput: 0 }), { compact: false, reason: 'no-usage' });
    assert.deepEqual(shouldCompactAfterSummary({ rotateSession: false, lastInput: 100, enabled: false }), { compact: false, reason: 'disabled' });
    // 阈值可配
    assert.equal(shouldCompactAfterSummary({ rotateSession: false, lastInput: 5_000, threshold: 4_000 }).compact, true);
});