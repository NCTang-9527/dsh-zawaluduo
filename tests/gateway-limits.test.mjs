/**
 * 网关限流的单测（T02b / D-40）。
 *
 * 用假时钟把「窗口滚动」压成几行代码——真等一分钟的测试没人会跑。
 * 重点验四件事：全局上限、单路由更严、前缀匹配不误伤、被拒不占配额。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createLimiter, matchRoute } from '../gateway/limits.mjs';

/** 假时钟：测试自己推进。 */
function clock() {
    let t = 1_000_000;
    return {
        now: () => t,
        advance: (ms) => { t += ms; },
    };
}

test('matchRoute：最长前缀优先，且不误伤同名前缀', () => {
    const routes = { '/v1/town': 10, '/v1/town/x/messages': 3, '/v1/read': 5 };
    assert.equal(matchRoute(routes, '/v1/town'), '/v1/town');
    assert.equal(matchRoute(routes, '/v1/town/a/messages'), '/v1/town');
    assert.equal(matchRoute(routes, '/v1/town/x/messages'), '/v1/town/x/messages');
    // /v1/townx 不是 /v1/town 的子路径
    assert.equal(matchRoute(routes, '/v1/townx'), undefined);
    assert.equal(matchRoute(undefined, '/v1/read'), undefined);
});

test('全局上限：第 N+1 次拒绝，窗口滚过后恢复', () => {
    const c = clock();
    const limiter = createLimiter({ perMinute: 2, now: c.now });
    assert.equal(limiter.check('agent:a', '/v1/read').ok, true);
    assert.equal(limiter.check('agent:a', '/v1/read').ok, true);
    const denied = limiter.check('agent:a', '/v1/read');
    assert.equal(denied.ok, false);
    assert.equal(denied.scope, 'global');
    assert.equal(denied.limit, 2);
    assert.equal(denied.retryAfter, 60);

    c.advance(60_000);
    assert.equal(limiter.check('agent:a', '/v1/read').ok, true, '整窗过期后应恢复');
});

test('被拒的请求不占配额：连拒十次也不会把恢复时间往后推', () => {
    const c = clock();
    const limiter = createLimiter({ perMinute: 1, now: c.now });
    assert.equal(limiter.check('agent:a', '/v1/read').ok, true);
    for (let i = 0; i < 10; i += 1)
        assert.equal(limiter.check('agent:a', '/v1/read').ok, false);
    c.advance(60_000);
    assert.equal(limiter.check('agent:a', '/v1/read').ok, true);
});

test('单路由更严：写接口先满，读接口不受影响', () => {
    const c = clock();
    const limiter = createLimiter({ perMinute: 100, routes: { '/v1/write': 2 }, now: c.now });
    assert.equal(limiter.check('agent:a', '/v1/write').ok, true);
    assert.equal(limiter.check('agent:a', '/v1/write').ok, true);
    const denied = limiter.check('agent:a', '/v1/write');
    assert.equal(denied.ok, false);
    assert.equal(denied.scope, 'route');
    assert.equal(denied.limit, 2);

    // 同一 principal 的其它路由照常
    for (let i = 0; i < 5; i += 1)
        assert.equal(limiter.check('agent:a', '/v1/read').ok, true);
});

test('不同 principal 各算各的', () => {
    const c = clock();
    const limiter = createLimiter({ perMinute: 1, now: c.now });
    assert.equal(limiter.check('agent:a', '/v1/read').ok, true);
    assert.equal(limiter.check('agent:a', '/v1/read').ok, false);
    assert.equal(limiter.check('agent:b', '/v1/read').ok, true, 'b 不该被 a 拖累');
});

test('count 只数窗口内的请求', () => {
    const c = clock();
    const limiter = createLimiter({ perMinute: 10, now: c.now });
    limiter.check('agent:a', '/v1/read');
    limiter.check('agent:a', '/v1/read');
    assert.equal(limiter.count('agent:a'), 2);
    c.advance(30_000);
    limiter.check('agent:a', '/v1/read');
    assert.equal(limiter.count('agent:a'), 3);
    c.advance(30_001);
    assert.equal(limiter.count('agent:a'), 1, '半窗与整窗交叠后只剩一条');
});
