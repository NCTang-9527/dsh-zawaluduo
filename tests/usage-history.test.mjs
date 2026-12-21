/**
 * T75 尾巴：token 用量按天留存 + 近 7 天趋势。纯函数测试。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { USAGE_HISTORY_MAX_DAYS, usageTrend, withUsageDay } from '../plugin/lib/usage-history.mjs';

const world = (total) => ({ input: total / 2, cacheRead: 0, cacheWrite: 0, output: total / 2, total });

test('T75 跨天：写新一天保留旧一天；顶层仍是当天；days 同时有两天', () => {
    const d1 = withUsageDay(undefined, '2026-12-19', { world: world(100), residents: { alice: { total: 100 } }, kinds: { slot: { total: 100 } } });
    assert.equal(d1.day, '2026-12-19');
    assert.equal(d1.world.total, 100);
    assert.equal(d1.days['2026-12-19'].world.total, 100);
    const d2 = withUsageDay(d1, '2026-12-20', { world: world(40), residents: { bob: { total: 40 } }, kinds: { user: { total: 40 } } });
    assert.equal(d2.day, '2026-12-20');
    assert.equal(d2.world.total, 40, '顶层是当天');
    assert.equal(d2.days['2026-12-19'].world.total, 100, '旧一天还在');
    assert.equal(d2.days['2026-12-20'].world.total, 40);
    assert.equal(d2.days['2026-12-20'].kinds.user.total, 40);
});

test('T75 旧格式迁移：只有顶层 day/world/residents/kinds 的旧文件，写新一天时旧一天进 days', () => {
    const legacy = { day: '2026-12-18', world: world(77), residents: { alice: { total: 77 } }, kinds: { slot: { total: 77 } } };
    const next = withUsageDay(legacy, '2026-12-19', { world: world(5), residents: {}, kinds: {} });
    assert.equal(next.day, '2026-12-19');
    assert.equal(next.days['2026-12-18'].world.total, 77);
    assert.equal(next.days['2026-12-18'].residents.alice.total, 77);
    assert.equal(next.days['2026-12-18'].kinds.slot.total, 77);
    assert.equal(next.days['2026-12-19'].world.total, 5);
});

test('T75 同一天再次写入：覆盖当天而不是复制，历史不丢', () => {
    const d1 = withUsageDay(undefined, '2026-12-19', { world: world(10), residents: {}, kinds: {} });
    const d2 = withUsageDay(d1, '2026-12-20', { world: world(20), residents: {}, kinds: {} });
    const d3 = withUsageDay(d2, '2026-12-20', { world: world(35), residents: {}, kinds: {} });
    assert.equal(d3.days['2026-12-20'].world.total, 35);
    assert.equal(d3.days['2026-12-19'].world.total, 10);
    assert.deepEqual(Object.keys(d3.days).sort(), ['2026-12-19', '2026-12-20']);
});

test('T75 留存上限：最多 30 天，最旧的被挤掉；坏日期/坏记录不进 days', () => {
    let raw;
    for (let i = 1; i <= 35; i++) {
        const day = new Date(Date.UTC(2026, 10, i)).toISOString().slice(0, 10);
        raw = withUsageDay(raw, day, { world: world(i), residents: {}, kinds: {} });
    }
    const keys = Object.keys(raw.days).sort();
    assert.equal(keys.length, USAGE_HISTORY_MAX_DAYS);
    assert.equal(keys[0], '2026-11-06');
    assert.equal(keys[keys.length - 1], '2026-12-05');
    const dirty = withUsageDay({ days: { 'not-a-day': { world: world(9) }, '2026-12-01': 'bad' } }, '2026-12-02', { world: world(1) });
    assert.deepEqual(Object.keys(dirty.days).sort(), ['2026-12-02']);
});

test('T75 近 7 天趋势：含今天、从旧到新、缺的天补 0、跨月也正确', () => {
    let raw;
    for (const [day, total] of [['2026-11-30', 30], ['2026-12-01', 100], ['2026-12-03', 50]]) {
        raw = withUsageDay(raw, day, { world: world(total), residents: {}, kinds: {} });
    }
    // 今天 12-05：窗口 11-29..12-05；11-29 没有记录
    raw = withUsageDay(raw, '2026-12-05', { world: world(12), residents: {}, kinds: {} });
    const trend = usageTrend(raw, '2026-12-05', 7);
    assert.deepEqual(trend.map((x) => x.day), ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']);
    assert.deepEqual(trend.map((x) => x.total), [0, 30, 100, 0, 50, 0, 12]);
    assert.equal(trend.length, 7);
    assert.deepEqual(usageTrend(undefined, '2026-12-05').map((x) => x.total), [0, 0, 0, 0, 0, 0, 0]);
    assert.deepEqual(usageTrend(raw, 'bad-date'), []);
});

test('T75 趋势与当天一致：旧格式只有今天时只显示今天，其它天为 0', () => {
    const legacyToday = { day: '2026-12-05', world: world(66), residents: {}, kinds: {} };
    const trend = usageTrend(legacyToday, '2026-12-05', 7);
    assert.equal(trend[6].total, 66);
    assert.deepEqual(trend.slice(0, 6).map((x) => x.total), [0, 0, 0, 0, 0, 0]);
});
