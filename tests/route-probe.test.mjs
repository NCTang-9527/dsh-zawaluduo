/**
 * T57 起步：路由探针本身也要可测（node:test，零依赖）。
 * - 清理掉 0 命中的死路由 /settings /spend /usage；
 * - staticCheck 的 declared 来自源码，missing 真能抓未登记路由；
 * - READ_ROUTES 的每条路径都真实存在于源码声明里。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
    NEVER_PROBE, READ_POSTS, READ_ROUTES, fillParams, staticCheck,
} from '../scripts/route-probe.mjs';
import { PUBLIC_ROUTES, ROUTE_PATHS, ROUTE_PREFIX, routeKnown } from '../plugin/routes.mjs';

test('T57 死路由清理：READ_ROUTES 不再列 /settings、/spend、/usage', () => {
    const probed = new Set([...READ_ROUTES.map((r) => r.path), ...READ_POSTS.map((r) => r.path)]);
    for (const dead of ['/settings', '/spend', '/usage'])
        assert.ok(!probed.has(dead), `${dead} 是 0 命中的死路由，不应再出现在只读探针`);
    assert.ok(!NEVER_PROBE.some((line) => line.includes('/settings')), '千万别打清单也不再把死路由当写接口');
    assert.ok(probed.has('/map') && probed.has('/roster') && probed.has('/chronicle/ref'));
});

test('T57 staticCheck：真实源码 48 个路由，全部有去处（只读探针或千万别打）', () => {
    const result = staticCheck();
    assert.equal(result.declared.length, 48);
    assert.deepEqual(result.missing, []);
    for (const path of ['/health', '/world', '/map', '/economy', '/roster', '/agents', '/services'])
        assert.ok(result.declared.includes(path), `${path} 应在源码声明中`);
    assert.ok(result.declared.every((p) => result.probed.has(p) || NEVER_PROBE.some((line) => line.includes(p)) || /^\/(schedule|clock|agent|world|service|posts|connect|save|chronicle|settings)/.test(p)));
});

test('T57 staticCheck：只读探针里的每个路径都在源码里真实声明，避免探针自己假绿', () => {
    const { declared } = staticCheck();
    for (const route of READ_ROUTES)
        assert.ok(declared.includes(route.path), `READ_ROUTES ${route.path} 在源码里没有 path === 声明`);
});

test('T57 staticCheck：源码新加路由但没登记 → missing 抓得到', () => {
    const synthetic = "if (path === '/health') {}\nif (path === '/new-route') {}\nif (path === '/world') {}\n";
    const result = staticCheck(synthetic);
    assert.deepEqual(result.declared, ['/health', '/new-route', '/world']);
    assert.deepEqual(result.missing, ['/new-route']);
});

test('T57 fillParams：WORLD / FIRST_ID 替换并 URL 编码，其他原样', () => {
    assert.equal(fillParams('world={WORLD}&agent={FIRST_ID}&slot=08:00', { world: 'a b', agent: '小满' }), 'world=a%20b&agent=%E5%B0%8F%E6%BB%A1&slot=08:00');
    assert.equal(fillParams(undefined, { world: 'x', agent: 'y' }), '');
});

test('T57 路由清单：只读探针不含写 POST，READ_POSTS 当前为空', () => {
    assert.deepEqual(READ_POSTS, []);
    assert.equal(READ_ROUTES.length, 26);
    assert.ok(READ_ROUTES.every((route) => typeof route.path === 'string' && route.path.startsWith('/')));
});

test('T57 plugin/routes.mjs：48 条清单与源码声明完全一致，没有多也没有少', () => {
    const { declared, unregistered, stale } = staticCheck();
    assert.equal(ROUTE_PREFIX, '/dsh-zawaluduo');
    assert.equal(ROUTE_PATHS.length, 48);
    assert.deepEqual([...ROUTE_PATHS].sort(), declared);
    assert.deepEqual(unregistered, []);
    assert.deepEqual(stale, []);
    assert.deepEqual(PUBLIC_ROUTES, ['/health']);
    for (const route of READ_ROUTES)
        assert.equal(routeKnown(route.path), true, `探针路径 ${route.path} 应在 routes.mjs 登记`);
    assert.equal(routeKnown('/not-a-route'), false);
});

test('T57 staticCheck：源码出现未登记 routes.mjs 的新路径会报 unregistered', () => {
    const result = staticCheck("if (path === '/health') {}\nif (path === '/brand-new') {}\n");
    assert.deepEqual(result.unregistered, ['/brand-new']);
    assert.ok(result.stale.length > 0, '源码里没有的已登记路径会报 stale');
});
