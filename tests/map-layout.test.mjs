/**
 * T52 第 2–3 步：格子坐标与自动道路（node:test，零依赖）。
 * 规则：坐标非负整数；曼哈顿距离 1–2 且两方向原本都没路才补双向路；已有路不覆盖；纯函数不改输入。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
    AUTO_ROAD_MAX_DISTANCE, autoRoads, manhattanDistance, validPlaceCoord,
} from '../plugin/lib/map-layout.mjs';

const P = (id, x, y) => ({ id, name: id, x, y });

test('T52 validPlaceCoord：只认非负整数坐标；缺坐标、负数、小数、字符串都不合法', () => {
    assert.equal(validPlaceCoord({ x: 0, y: 0 }), true);
    assert.equal(validPlaceCoord({ x: 3, y: 4 }), true);
    assert.equal(validPlaceCoord({ x: -1, y: 0 }), false);
    assert.equal(validPlaceCoord({ x: 1.5, y: 2 }), false);
    assert.equal(validPlaceCoord({ x: '1', y: 2 }), false);
    assert.equal(validPlaceCoord({ x: 1 }), false);
    assert.equal(validPlaceCoord(null), false);
});

test('T52 manhattanDistance：合法坐标返回 |dx|+|dy|，任一不合法返回 null', () => {
    assert.equal(manhattanDistance({ x: 0, y: 0 }, { x: 2, y: 1 }), 3);
    assert.equal(manhattanDistance({ x: 4, y: 4 }, { x: 2, y: 3 }), 3);
    assert.equal(manhattanDistance({ x: 0, y: 0 }, { x: 1 }), null);
    assert.equal(AUTO_ROAD_MAX_DISTANCE, 2);
});

test('T52 autoRoads：曼哈顿距离 1 → 自动补一对双向路，ap=1', () => {
    const places = [P('home', 0, 0), P('shop', 1, 0)];
    const result = autoRoads(places, []);
    assert.deepEqual(result.added, [{ from: 'home', to: 'shop', ap: 1 }]);
    assert.deepEqual(result.roads, [
        { from: 'home', to: 'shop', ap: 1 },
        { from: 'shop', to: 'home', ap: 1 },
    ]);
});

test('T52 autoRoads：曼哈顿距离 2（斜角或直线两格）→ ap=2；距离 3 不补', () => {
    const diagonal = autoRoads([P('a', 0, 0), P('b', 1, 1)], []);
    assert.deepEqual(diagonal.added, [{ from: 'a', to: 'b', ap: 2 }]);
    const line = autoRoads([P('a', 0, 0), P('b', 2, 0)], []);
    assert.equal(line.added[0].ap, 2);
    const far = autoRoads([P('a', 0, 0), P('b', 3, 0)], []);
    assert.deepEqual(far.added, []);
    assert.deepEqual(far.roads, []);
});

test('T52 autoRoads：已存在的路（任一方向）不覆盖、不重复，也不改原 ap', () => {
    const existing = [{ from: 'shop', to: 'home', ap: 5 }];
    const result = autoRoads([P('home', 0, 0), P('shop', 1, 0)], existing);
    assert.deepEqual(result.added, []);
    assert.deepEqual(result.roads, existing, '哪怕旧路方向相反/ap 比曼哈顿大，也保留原样');
});

test('T52 autoRoads：同坐标距离 0 不补路（道路 ap 必须 ≥1）', () => {
    const result = autoRoads([P('a', 2, 2), P('b', 2, 2)], []);
    assert.deepEqual(result.added, []);
    assert.deepEqual(result.roads, []);
});

test('T52 autoRoads：旧地图没有 x,y 或坐标不合法 → 不补任何路，原路保留', () => {
    const roads = [{ from: 'dock', to: 'studio', ap: 2 }];
    const places = [{ id: 'dock', name: '码头' }, { id: 'studio', name: '画室' }, { id: 'bad', x: -1, y: 2 }, { id: 'str', x: '1', y: 2 }];
    const result = autoRoads(places, roads);
    assert.deepEqual(result.added, []);
    assert.deepEqual(result.roads, roads);
});

test('T52 autoRoads：多地点只补缺失的相邻对，每对一条 added + 两条有向路', () => {
    const places = [P('a', 0, 0), P('b', 1, 0), P('c', 0, 1), P('d', 5, 5)];
    const existing = [{ from: 'a', to: 'b', ap: 1 }, { from: 'b', to: 'a', ap: 1 }];
    const result = autoRoads(places, existing);
    assert.deepEqual(result.added.map((r) => [r.from, r.to, r.ap]), [['a', 'c', 1], ['b', 'c', 2]]);
    assert.equal(result.roads.length, existing.length + 4);
    assert.equal(result.roads.filter((r) => r.from === 'a' && r.to === 'b').length, 1, '已存在的一对不重复');
    assert.ok(!result.roads.some((r) => r.from === 'd' || r.to === 'd'));
});

test('T52 autoRoads：纯函数——不修改 places / roads 及其中对象，返回新数组', () => {
    const places = [P('a', 0, 0), P('b', 1, 0)];
    const roads = [];
    const before = JSON.stringify({ places, roads });
    const result = autoRoads(places, roads);
    assert.equal(JSON.stringify({ places, roads }), before);
    assert.notEqual(result.roads, roads);
    assert.equal(roads.length, 0);
    assert.equal(result.roads.length, 2);
});

test('T52 autoRoads：坏输入不炸，空数组返回空', () => {
    assert.deepEqual(autoRoads(), { roads: [], added: [] });
    assert.deepEqual(autoRoads(null, null), { roads: [], added: [] });
    assert.deepEqual(autoRoads([null, {}, { id: '' }, P('a', 0, 0)], 'bad'), { roads: [], added: [] });
});
