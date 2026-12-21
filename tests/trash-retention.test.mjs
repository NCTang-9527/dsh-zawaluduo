/**
 * T68 回收站保留策略（D-89）：默认 30 天 / 50 条，只删超期或超量的。
 * 纯函数测试：不碰真实回收站。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    DEFAULT_TRASH_KEEP_DAYS, DEFAULT_TRASH_KEEP_COUNT, planTrashPrune, trashRetention, trashRetentionValue,
} from '../plugin/lib/trash-retention.mjs';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-21T00:00:00Z');

test('T68 默认保留策略：30 天 / 50 条，非法值回落默认，0 表示关掉该维度', () => {
    assert.equal(DEFAULT_TRASH_KEEP_DAYS, 30);
    assert.equal(DEFAULT_TRASH_KEEP_COUNT, 50);
    assert.deepEqual(trashRetention({}), { keepDays: 30, keepCount: 50 });
    assert.deepEqual(trashRetention({ trashKeepDays: 7, trashKeepCount: 10 }), { keepDays: 7, keepCount: 10 });
    assert.deepEqual(trashRetention({ trashKeepDays: -1, trashKeepCount: 'abc' }), { keepDays: 30, keepCount: 50 });
    assert.equal(trashRetentionValue(0, 30), 0);
    assert.equal(trashRetentionValue(2.9, 30), 2);
});

test('T68 超期：早于 30 天前的删，恰好在边界/更新的留', () => {
    const entries = [
        { name: 'old', mtimeMs: NOW - 31 * DAY },
        { name: 'edge', mtimeMs: NOW - 30 * DAY },
        { name: 'fresh', mtimeMs: NOW - 1 * DAY },
    ];
    const plan = planTrashPrune(entries, { keepDays: 30, keepCount: 50, now: NOW });
    assert.deepEqual(plan.remove, ['old']);
    assert.deepEqual(plan.expired, ['old']);
    assert.deepEqual(plan.excess, []);
    assert.deepEqual(plan.keep.sort(), ['edge', 'fresh']);
});

test('T68 超量：都未超期时只留最近 50 条，最旧的先删', () => {
    const entries = Array.from({ length: 55 }, (_, i) => ({ name: `e${String(i).padStart(2, '0')}`, mtimeMs: NOW - (55 - i) * 1000 }));
    const plan = planTrashPrune(entries, { keepDays: 30, keepCount: 50, now: NOW });
    assert.equal(plan.remove.length, 5);
    assert.deepEqual([...plan.remove].sort(), ['e00', 'e01', 'e02', 'e03', 'e04']);
    assert.equal(plan.keep.length, 50);
    assert.ok(plan.keep.includes('e54'));
    assert.deepEqual(plan.expired, []);
});

test('T68 先超期再超量：超期的删完后剩下的按条数收', () => {
    const entries = [
        { name: 'expired-1', mtimeMs: NOW - 40 * DAY },
        { name: 'expired-2', mtimeMs: NOW - 50 * DAY },
        ...Array.from({ length: 4 }, (_, i) => ({ name: `new-${i}`, mtimeMs: NOW - i * 1000 })),
    ];
    const plan = planTrashPrune(entries, { keepDays: 30, keepCount: 3, now: NOW });
    assert.deepEqual(plan.expired.sort(), ['expired-1', 'expired-2']);
    assert.deepEqual(plan.excess, ['new-3']);
    assert.deepEqual(plan.keep.sort(), ['new-0', 'new-1', 'new-2']);
    assert.equal(new Set(plan.remove).size, plan.remove.length);
});

test('T68 0 = 关掉该维度：keepDays 0 不按天删；keepCount 0 不按条数删', () => {
    const old = [{ name: 'ancient', mtimeMs: NOW - 999 * DAY }];
    assert.deepEqual(planTrashPrune(old, { keepDays: 0, keepCount: 50, now: NOW }).remove, []);
    const many = Array.from({ length: 80 }, (_, i) => ({ name: `n${i}`, mtimeMs: NOW - i * 1000 }));
    assert.deepEqual(planTrashPrune(many, { keepDays: 0, keepCount: 0, now: NOW }).remove, []);
    assert.equal(planTrashPrune(many, { keepDays: 30, keepCount: 0, now: NOW }).keep.length, 80);
});

test('T68 没有 mtime 的条目不按超期删；空列表/坏输入不炸', () => {
    const plan = planTrashPrune([{ name: 'unknown' }], { keepDays: 30, keepCount: 50, now: NOW });
    assert.deepEqual(plan.remove, []);
    assert.deepEqual(plan.keep, ['unknown']);
    assert.deepEqual(planTrashPrune([], { now: NOW }).remove, []);
    assert.deepEqual(planTrashPrune(null, { now: NOW }).remove, []);
});
