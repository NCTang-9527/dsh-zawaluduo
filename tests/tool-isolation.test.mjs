/**
 * 工具隔离的单测（T03 / D-41）。
 *
 * 用假 tools 服务把三条降级路径全走一遍——真机上「restrict 不生效」这种情况
 * 没法自然出现，只能在这里造。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { OWN_TOOLS, isolateTools } from '../agent/isolation.mjs';

/** 造一个假 tools 服务：definitions 返回给定工具，restrict/get 的行为可注入。 */
function fakeTools({ visible, restrictWorks = true, withRestrict = true, withGuard = true }) {
    const state = { restricted: undefined, guard: undefined };
    const tools = {
        definitions: () => visible.map((name) => ({ name })),
    };
    if (withRestrict) {
        tools.restrict = (filter) => { state.restricted = filter; };
        tools.get = (name) => {
            if (!state.restricted)
                return { name };
            const allowed = state.restricted.allow ?? [];
            if (allowed.includes(name))
                return { name };
            // restrictWorks=false 模拟「调了但没生效」——DSH 改了语义时的样子
            return restrictWorks ? undefined : { name };
        };
    }
    if (withGuard) {
        tools.guard = (fn) => { state.guard = fn; };
    }
    return { tools, state };
}

test('restrict 生效：继承的工具全隐，复核通过', () => {
    const { tools, state } = fakeTools({ visible: [...OWN_TOOLS, 'bash', 'read_file_host', 'run_code'] });
    const result = isolateTools({ tools, scope: {} });
    assert.deepEqual(state.restricted, { allow: [] }, '必须用 allow 列表，不是 deny 快照');
    assert.equal(result.mode, 'restrict');
    assert.equal(result.verified, true);
    assert.deepEqual(result.leaked, []);
    assert.equal(result.inherited, 3);
});

test('restrict 调了但没生效：复核必须报出来（不能静默）', () => {
    const { tools } = fakeTools({ visible: [...OWN_TOOLS, 'bash'], restrictWorks: false });
    const result = isolateTools({ tools, scope: {} });
    assert.equal(result.mode, 'restrict');
    assert.equal(result.verified, false);
    assert.deepEqual(result.leaked, ['bash']);
});

test('没有 restrict：退到 guard，执行期拒绝非自家工具', () => {
    const { tools, state } = fakeTools({ visible: ['bash'], withRestrict: false });
    const result = isolateTools({ tools, scope: {} });
    assert.equal(result.mode, 'guard');
    assert.equal(typeof state.guard, 'function');
    assert.equal(state.guard({ name: 'bash' }), '这个世界里没有这个工具');
    assert.equal(state.guard({ name: 'world' }), undefined);
});

test('两者都没有：mode=none，泄漏清单就是全部继承工具', () => {
    const { tools } = fakeTools({ visible: [...OWN_TOOLS, 'bash', 'web_search'], withRestrict: false, withGuard: false });
    const result = isolateTools({ tools, scope: {} });
    assert.equal(result.mode, 'none');
    assert.equal(result.verified, false);
    assert.deepEqual(result.leaked, ['bash', 'web_search']);
    assert.equal(result.inherited, 2);
});

test('只有自家工具时也照样收紧（为将来注册的工具兜底）', () => {
    const { tools, state } = fakeTools({ visible: OWN_TOOLS });
    const result = isolateTools({ tools, scope: {} });
    assert.deepEqual(state.restricted, { allow: [] });
    assert.equal(result.inherited, 0);
    assert.equal(result.verified, true);
});

test('definitions 抛错时不炸，按「看不见继承工具」处理', () => {
    const tools = {
        definitions: () => { throw new Error('boom'); },
        restrict: () => {},
        get: () => undefined,
    };
    const result = isolateTools({ tools, scope: {} });
    assert.equal(result.mode, 'restrict');
    assert.equal(result.inherited, 0);
    assert.equal(result.verified, true);
});
