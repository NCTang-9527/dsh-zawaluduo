/**
 * 模型选择解析顺序的单测（T06 / D-44）。
 *
 * 优先级写反的症状很隐蔽：界面显示一个模型、账单上是另一个。
 * 所以这里把四层来源逐一钉死。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { chooseModel, pickModelSelection } from '../plugin/lib/models.mjs';

const A = { provider: 'superfast', model: 'deepseek-v4.1-flash', reasoningEffort: 'low' };
const S = { provider: 'kakou-managed', model: 'deepseek-v4.1-flash' };
const R = { provider: 'relaxycode', model: 'deepseek-v4.1-flash' };

test('pickModelSelection：形状不对一律 undefined', () => {
    assert.deepEqual(pickModelSelection(A), A);
    assert.equal(pickModelSelection(undefined), undefined);
    assert.equal(pickModelSelection({}), undefined);
    assert.equal(pickModelSelection({ provider: 'x' }), undefined);
    assert.equal(pickModelSelection({ provider: '', model: 'y' }), undefined);
    assert.equal(pickModelSelection({ provider: 1, model: 'y' }), undefined);
    // 没有 reasoningEffort 就不要凭空造一个
    assert.deepEqual(pickModelSelection(S), S);
});

test('chooseModel：角色自己的最优先', () => {
    const got = chooseModel({ agentModel: A, settings: { models: { default: S } }, rootConfig: R });
    assert.equal(got.source, 'agent');
    assert.deepEqual(got.selection, A);
});

test('chooseModel：其次是 settings.models.default', () => {
    const got = chooseModel({ settings: { models: { default: S } }, rootConfig: R });
    assert.equal(got.source, 'settings');
    assert.deepEqual(got.selection, S);
});

test('chooseModel：再其次是根配置', () => {
    const got = chooseModel({ settings: { models: {} }, rootConfig: R });
    assert.equal(got.source, 'root-config');
    assert.deepEqual(got.selection, R);
});

test('chooseModel：都没有就交给宿主默认', () => {
    const got = chooseModel({});
    assert.equal(got.source, 'host-default');
    assert.equal(got.selection, undefined);
    assert.equal(chooseModel().source, 'host-default');
});
