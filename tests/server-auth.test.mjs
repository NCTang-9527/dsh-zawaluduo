/**
 * 窗户鉴权的单测（T04 / D-42）。
 *
 * 这里钉的是三条最容易被改坏的分支：非回环无认证必须拒绝启动、
 * 口令错不能放行、Basic 头格式不对不能炸。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { checkBindPolicy, isLoopbackHost, makeUserRecord, parseBasicHeader, verifyBasic, verifyUserRecord } from '../server/lib/auth.mjs';

test('isLoopbackHost：只认真正的回环写法', () => {
    for (const host of ['127.0.0.1', 'localhost', '::1', '[::1]', ' 127.0.0.1 '])
        assert.equal(isLoopbackHost(host), true, host);
    for (const host of ['0.0.0.0', '192.168.116.129', '', undefined, '10.0.0.5'])
        assert.equal(isLoopbackHost(host), false, String(host));
});

test('checkBindPolicy：非回环没认证就拒绝启动', () => {
    assert.equal(checkBindPolicy({ host: '127.0.0.1', hasAuth: false }).ok, true);
    assert.equal(checkBindPolicy({ host: '192.168.116.129', hasAuth: false }).ok, false);
    assert.equal(checkBindPolicy({ host: '0.0.0.0', hasAuth: false }).ok, false);
    assert.equal(checkBindPolicy({ host: '192.168.116.129', hasAuth: true }).ok, true);
    const insecure = checkBindPolicy({ host: '0.0.0.0', hasAuth: false, insecure: true });
    assert.equal(insecure.ok, true);
    assert.match(insecure.warning, /没有认证/);
});

test('parseBasicHeader：合法 / 非法', () => {
    const ok = parseBasicHeader(`Basic ${Buffer.from('owner:secret').toString('base64')}`);
    assert.deepEqual(ok, { user: 'owner', password: 'secret' });
    // 口令里有冒号也要保住
    const colon = parseBasicHeader(`Basic ${Buffer.from('owner:a:b:c').toString('base64')}`);
    assert.deepEqual(colon, { user: 'owner', password: 'a:b:c' });
    assert.equal(parseBasicHeader('Bearer abc'), undefined);
    assert.equal(parseBasicHeader(''), undefined);
    assert.equal(parseBasicHeader(`Basic ${Buffer.from('no-colon').toString('base64')}`), undefined);
});

test('makeUserRecord / verifyUserRecord：正确放行、错误拒绝', () => {
    const record = makeUserRecord('正确口令');
    assert.equal(verifyUserRecord(record, '正确口令'), true);
    assert.equal(verifyUserRecord(record, '错误口令'), false);
    assert.equal(verifyUserRecord(record, ''), false);
    assert.equal(verifyUserRecord(undefined, 'x'), false);
    assert.equal(verifyUserRecord({ salt: 'x' }, 'x'), false);
    // 同一个口令两次生成不同的盐
    assert.notEqual(makeUserRecord('a').salt, makeUserRecord('a').salt);
});

test('verifyBasic：未知用户 / 错口令 / 通过', () => {
    const users = { owner: makeUserRecord('pw') };
    const header = (text) => `Basic ${Buffer.from(text).toString('base64')}`;
    assert.deepEqual(verifyBasic(header('owner:pw'), users), { ok: true, user: 'owner' });
    assert.equal(verifyBasic(header('owner:nope'), users).ok, false);
    assert.equal(verifyBasic(header('ghost:pw'), users).reason, 'unknown-user');
    assert.equal(verifyBasic('', users).reason, 'malformed');
    assert.equal(verifyBasic(header('owner:pw'), {}).ok, false);
});
