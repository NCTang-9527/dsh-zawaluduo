/**
 * 会话健康的单元测试（node:test，零依赖）。
 *
 * T2.9 的规矩全在「该不该自动重连」这一个判断上，而自动重连**会花钱**——
 * 判断错了就是半夜连开几轮烧掉一天额度。所以每条分支都要钉住。
 *
 * 跑：node --test --test-isolation=none tests/session-health.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
    DEFAULT_AUTO_RECONNECT, DEFAULT_RECONNECT_LIMIT, HEALTH,
    countReconnects, describeGap, healthOf, markReconnected,
    reconnectBudget, shouldAutoReconnect,
} from '../plugin/lib/session-health.mjs';

// ---------- healthOf ----------

test('healthOf：能 resolve、工作区对得上 = ok', () => {
    assert.equal(healthOf({ id: 'session-1', valid: true }), HEALTH.OK);
});

test('healthOf：没有 id 就是没绑定', () => {
    assert.equal(healthOf({ id: null, valid: false, reason: 'missing' }), HEALTH.MISSING);
    assert.equal(healthOf({ valid: false }), HEALTH.MISSING);
    assert.equal(healthOf(null), HEALTH.MISSING);
    assert.equal(healthOf(undefined), HEALTH.MISSING);
});

test('healthOf：有 id 但 valid=false = 解析不出来（最常见的重启中断）', () => {
    assert.equal(healthOf({ id: 'session-1', valid: false, reason: 'unresolved' }), HEALTH.UNRESOLVED);
    assert.equal(healthOf({ id: 'session-1', valid: false, reason: 'agent-unavailable' }), HEALTH.UNRESOLVED);
});

test('healthOf：工作区对不上要单独区分（不能自动续接）', () => {
    assert.equal(healthOf({ id: 'session-1', valid: false, reason: 'workspace-mismatch' }), HEALTH.WORKSPACE_MISMATCH);
    assert.equal(healthOf({ id: 'session-1', valid: false, reason: 'workspace' }), HEALTH.WORKSPACE_MISMATCH);
});

// ---------- shouldAutoReconnect ----------

test('默认关：不显式打开就不自动续接', () => {
    assert.equal(DEFAULT_AUTO_RECONNECT, false);
    assert.deepEqual(shouldAutoReconnect(HEALTH.UNRESOLVED), { reconnect: false, reason: 'disabled' });
});

test('打开之后：只有「解析不出来」才自动续接', () => {
    assert.deepEqual(shouldAutoReconnect(HEALTH.UNRESOLVED, { enabled: true }), { reconnect: true });
});

test('打开之后：工作区对不上也**不**自动续接（否则两个角色共用上下文）', () => {
    assert.deepEqual(
        shouldAutoReconnect(HEALTH.WORKSPACE_MISMATCH, { enabled: true }),
        { reconnect: false, reason: 'workspace-mismatch-needs-human' },
    );
});

test('打开之后：没绑定会话就不用续接（得先去建）', () => {
    assert.deepEqual(
        shouldAutoReconnect(HEALTH.MISSING, { enabled: true }),
        { reconnect: false, reason: 'no-session-to-reconnect' },
    );
});

test('打开之后：本来就好的不折腾', () => {
    assert.deepEqual(shouldAutoReconnect(HEALTH.OK, { enabled: true }), { reconnect: false, reason: 'already-ok' });
});

test('未知状态一律不续接（宁可不动）', () => {
    assert.equal(shouldAutoReconnect('whatever', { enabled: true }).reconnect, false);
});

// ---------- reconnectBudget ----------

test('reconnectBudget：默认 2 次', () => {
    assert.equal(DEFAULT_RECONNECT_LIMIT, 2);
    assert.deepEqual(reconnectBudget(0), { retry: true, remaining: 2 });
    assert.deepEqual(reconnectBudget(1), { retry: true, remaining: 1 });
    assert.deepEqual(reconnectBudget(2), { retry: false, reason: 'limit-reached' });
});

test('reconnectBudget：0 表示关掉，一次都不试', () => {
    assert.deepEqual(reconnectBudget(0, 0), { retry: false, reason: 'disabled' });
});

test('reconnectBudget：非法 attempts 当 0，不会卡死也不会无限放开', () => {
    assert.equal(reconnectBudget(undefined).retry, true);
    assert.equal(reconnectBudget(-3).retry, true);
    assert.equal(reconnectBudget(NaN).retry, true);
});

test('reconnectBudget：负数上限回落到默认值', () => {
    assert.deepEqual(reconnectBudget(0, -1), { retry: true, remaining: 2 });
});

// ---------- 名册标记 ----------

test('markReconnected：续接过的条目打标记并累加次数', () => {
    const once = markReconnected({ status: 'ran' }, true);
    assert.equal(once.reconnected, true);
    assert.equal(once.reconnects, 1);
    const twice = markReconnected(once, true);
    assert.equal(twice.reconnects, 2);
});

test('markReconnected：没续接就不动它', () => {
    assert.deepEqual(markReconnected({ status: 'ran' }, false), { status: 'ran' });
    assert.deepEqual(markReconnected(undefined, false), {});
});

test('countReconnects：数出这一拍里有几次是靠续接起来的', () => {
    assert.equal(countReconnects([
        { reconnected: true }, { reconnected: false }, { reconnected: true }, {},
    ]), 2);
    assert.equal(countReconnects([]), 0);
    assert.equal(countReconnects(undefined), 0);
});

// ---------- 间隔描述 ----------

test('describeGap：6 小时以上算停摆，否则正常', () => {
    const base = '2026-12-05T08:00:00.000Z';
    assert.deepEqual(describeGap(base, '2026-12-05T12:00:00.000Z'), { hours: 4, kind: 'normal' });
    assert.deepEqual(describeGap(base, '2026-12-05T14:00:00.000Z'), { hours: 6, kind: 'stalled' });
    assert.equal(describeGap(base, '2026-12-06T08:00:00.000Z').kind, 'stalled');
});

test('describeGap：时间倒流或非法值不报负数', () => {
    assert.deepEqual(describeGap('2026-12-05T12:00:00Z', '2026-12-05T08:00:00Z'), { hours: 0, kind: 'normal' });
    assert.deepEqual(describeGap(undefined, '2026-12-05T08:00:00Z'), { hours: 0, kind: 'normal' });
    assert.deepEqual(describeGap('nope', 'also-nope'), { hours: 0, kind: 'normal' });
});

test('describeGap：保留一位小数', () => {
    const out = describeGap('2026-12-05T08:00:00Z', '2026-12-05T09:30:00Z');
    assert.equal(out.hours, 1.5);
});
