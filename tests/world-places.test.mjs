/**
 * T55：世界总览「建筑」卡的只读地点投影（node:test，零依赖）。
 * `/world` 给总览的只有 id/name/kind；不泄露坐标/内部字段，不依赖 /map 路由。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { placesForOverview } from '../plugin/lib/world-places.mjs';

test('placesForOverview：只投影 id/name/kind，丢掉坐标、道路等额外字段', () => {
    const map = {
        places: [{ id: 'dock', name: '码头', kind: 'scenery', x: 3, y: 4, room: '码头', agent: 'a', secret: 1 }],
        roads: [{ from: 'dock', to: 'studio', ap: 2 }],
    };
    const before = JSON.stringify(map);
    assert.deepEqual(placesForOverview(map), [{ id: 'dock', name: '码头', kind: 'scenery' }]);
    assert.equal(JSON.stringify(map), before, '纯函数不改输入');
});

test('placesForOverview：旧地图没有 kind 或名字为空时有稳定兜底', () => {
    assert.deepEqual(placesForOverview({ places: [{ id: 'studio' }, { id: 'dock', name: '  ', kind: '' }] }), [
        { id: 'studio', name: 'studio', kind: 'unknown' },
        { id: 'dock', name: 'dock', kind: 'unknown' },
    ]);
});

test('placesForOverview：没有 map / places 或不是数组时返回空数组，不抛', () => {
    assert.deepEqual(placesForOverview(undefined), []);
    assert.deepEqual(placesForOverview(null), []);
    assert.deepEqual(placesForOverview({}), []);
    assert.deepEqual(placesForOverview({ places: 'bad' }), []);
});

test('placesForOverview：坏地点跳过，正常地点仍保留', () => {
    assert.deepEqual(placesForOverview({ places: [null, {}, { id: '' }, { id: 42, name: '坏' }, { id: 'rice-shop', name: '粮店', kind: 'shop' }] }), [
        { id: 'rice-shop', name: '粮店', kind: 'shop' },
    ]);
});
