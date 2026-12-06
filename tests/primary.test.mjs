/**
 * 主 agent / 城外通道的单元测试（node:test，零依赖）。
 *
 * 这条判定决定「谁能收到城外的信」。判错了有两个方向：
 *   - 太宽：每个居民一条通道，成本线性涨，而这正是要避免的；
 *   - 太严：老世界没配 `primaryAgent`，所有对话突然失败——那比多花几分钱糟得多。
 * 所以两个方向都要钉住。
 *
 * 跑：node --test --test-isolation=none tests/primary.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { externalChannel, primaryAgentOf } from '../plugin/lib/primary.mjs';

test('externalChannel：主 agent 通道开着', () => {
    const result = externalChannel({ primaryAgent: 'jingjing', agent: 'jingjing' });
    assert.equal(result.allowed, true);
    assert.equal(result.primary, 'jingjing');
});

test('externalChannel：别人一律不给（这就是省钱的那一条）', () => {
    const result = externalChannel({ primaryAgent: 'jingjing', agent: 'probeagent' });
    assert.equal(result.allowed, false);
    assert.equal(result.reason, 'not-primary');
    assert.equal(result.primary, 'jingjing');
});

test('externalChannel：没配主 agent 时不限制（老世界不能突然全哑）', () => {
    for (const primaryAgent of [undefined, null, '', '   ']) {
        const result = externalChannel({ primaryAgent, agent: 'anyone' });
        assert.equal(result.allowed, true, `primaryAgent=${JSON.stringify(primaryAgent)}`);
        assert.equal(result.primary, null);
        assert.equal(result.reason, 'no-primary-configured');
    }
});

test('externalChannel：主 agent 配了但没给 agent 也算不允许', () => {
    const result = externalChannel({ primaryAgent: 'jingjing' });
    assert.equal(result.allowed, false);
    assert.equal(result.reason, 'no-agent');
});

test('externalChannel：id 两边的空格不算名字的一部分', () => {
    assert.equal(externalChannel({ primaryAgent: ' jingjing ', agent: 'jingjing' }).allowed, true);
});

test('primaryAgentOf：从世界设置里读，坏输入当没配', () => {
    assert.equal(primaryAgentOf({ primaryAgent: 'jingjing' }), 'jingjing');
    assert.equal(primaryAgentOf({ primaryAgent: '  ' }), null);
    assert.equal(primaryAgentOf({}), null);
    assert.equal(primaryAgentOf(undefined), null);
    assert.equal(primaryAgentOf('jingjing'), null, '字符串不是设置对象');
    assert.equal(primaryAgentOf({ primaryAgent: 42 }), null);
});
