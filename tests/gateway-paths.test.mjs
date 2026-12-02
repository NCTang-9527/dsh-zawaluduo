/**
 * 网关路径策略的单元测试（node:test，零依赖）。
 *
 * 为什么补这个：`gateway/paths.mjs` 的 `safeResolve` / `resolveScope` 是全部文件权限的
 * 唯一闸门——`my:` / `world:` / `town:` 三个作用域的边界、`..` 穿越、保留目录都在这里。
 * 之前这段逻辑长在 `server.mjs` 里（那个文件顶层就读配置、建引擎），只能靠端到端冒烟
 * 「合法请求能过」间接验证，**非法请求被挡**这一半没有断言。抽成纯函数后可以直接测。
 *
 * 两个跨平台注意点：
 *   1. 期望路径一律用 `join()` 拼，不写 `/srv/...` 字面量——Windows 上 `resolve` 会加盘符；
 *   2. 断言错误看 `err.code`（`fail()` 把错误码放在 `.code` 上），不要拿正则去匹消息。
 *
 * 跑：`node --test tests/world.test.mjs tests/gateway-paths.test.mjs`
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';

import { safeResolve, resolveScope, makePrincipal } from '../gateway/paths.mjs';

/** 逻辑上的世界根；用 resolve 归一化，跨平台一致。 */
const WORLD = resolve(join('srv', 'world', 'worlds', 'default'));
const HOME_A = join(WORLD, 'homes', 'a');
const HOME_B = join(WORLD, 'homes', 'b');
/** 路由层注入的目录布局；测试里用固定值，不读真配置。 */
const DIRS = {
    worldDir: WORLD,
    agentHome: (id) => join(WORLD, 'homes', id),
};

const agentA = makePrincipal('agent', 'a');
const owner = makePrincipal('owner', 'owner');

/** 断言抛出指定错误码。 */
function throwsCode(fn, code) {
    assert.throws(fn, (err) => {
        assert.equal(err.code, code, `期望 ${code}，实际 ${err.code}：${err.message}`);
        return true;
    });
}

test('safeResolve：正常相对路径落在 base 内', () => {
    assert.equal(safeResolve(HOME_A, 'private/x.md'), join(HOME_A, 'private', 'x.md'));
    assert.equal(safeResolve(HOME_A, 'persona.md'), join(HOME_A, 'persona.md'));
    // 前导斜杠被当成相对根
    assert.equal(safeResolve(HOME_A, '/private/x.md'), join(HOME_A, 'private', 'x.md'));
});

test('safeResolve：拒绝 .. 穿越', () => {
    throwsCode(() => safeResolve(HOME_A, '../b/persona.md'), 'TRAVERSAL');
    throwsCode(() => safeResolve(HOME_A, 'private/../../b/x.md'), 'TRAVERSAL');
});

test('safeResolve：拒绝反斜杠与 NUL', () => {
    throwsCode(() => safeResolve(HOME_A, 'private\\x.md'), 'BAD_PATH');
    throwsCode(() => safeResolve(HOME_A, 'private/x\0.md'), 'BAD_PATH');
});

test('resolveScope：my: 只给 agent，且挡住 .dsh / workspace', () => {
    const ok = resolveScope(agentA, 'my:private/x.md', DIRS);
    assert.equal(ok.kind, 'my');
    assert.equal(ok.writable, true);
    assert.equal(ok.base, HOME_A);

    throwsCode(() => resolveScope(owner, 'my:persona.md', DIRS), 'ONLY_AGENT');
    throwsCode(() => resolveScope(agentA, 'my:.dsh/config.json', DIRS), 'PRIVATE_INTERNAL');
    throwsCode(() => resolveScope(agentA, 'my:workspace/x.md', DIRS), 'PRIVATE_INTERNAL');
});

test('resolveScope：world: 居民只读、主人可写', () => {
    const asAgent = resolveScope(agentA, 'world:room/冻港.md', DIRS);
    assert.equal(asAgent.kind, 'world');
    assert.equal(asAgent.writable, false, '居民不能写世界共用区');
    assert.equal(asAgent.base, join(WORLD, 'shared'));

    const asOwner = resolveScope(owner, 'world:room/冻港.md', DIRS);
    assert.equal(asOwner.writable, true, '主人可以写');
});

test('resolveScope：town: 只能看别人的 public', () => {
    const ok = resolveScope(agentA, 'town:b:public/notes/x.md', DIRS);
    assert.equal(ok.kind, 'town');
    assert.equal(ok.writable, false);
    assert.equal(ok.base, HOME_B);

    throwsCode(() => resolveScope(agentA, 'town:b:private/x.md', DIRS), 'NOT_PUBLIC');
    throwsCode(() => resolveScope(agentA, 'town:b:', DIRS), 'NOT_PUBLIC');
});

test('resolveScope：非法前缀被拒', () => {
    throwsCode(() => resolveScope(agentA, 'other:x.md', DIRS), 'BAD_SCOPE');
    throwsCode(() => resolveScope(agentA, '', DIRS), 'BAD_PATH');
});

test('resolveScope + safeResolve 组合：town: 的 .. 逃不出去', () => {
    const scope = resolveScope(agentA, 'town:b:public/../../private/secret.md', DIRS);
    throwsCode(() => safeResolve(scope.base, scope.rel), 'TRAVERSAL');
});
