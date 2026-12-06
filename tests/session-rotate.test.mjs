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

import { rotatedMeta, shouldRotateSession } from '../plugin/lib/session-rotate.mjs';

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
