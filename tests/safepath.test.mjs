/**
 * 真实路径守卫的单测（T02a / D-40）。
 *
 * 为什么单独一个文件：`safeResolve()` 的测试证明「字符串层面」挡得住，
 * 但挡不住软链接——而软链接正是这一层唯一要解决的问题。
 * 这里用真临时目录 + 真 junction/软链接来验，不用 mock。
 *
 * Windows 注意：建目录软链接用 `junction` 类型，普通用户就能建；
 * 建不出来（组策略/权限）就 `skip`，不要让它变成红灯——那是环境限制，不是代码错。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { realPathOf, isInside, escapesRealPath } from '../plugin/lib/safepath.mjs';
import { assertRealPath } from '../gateway/paths.mjs';

/** 每个用例一个独立根，跑完删掉。 */
function makeRoot(label) {
    return mkdtempSync(join(tmpdir(), `dsh-safepath-${label}-`));
}

/** 断言抛出指定错误码（`fail()` 把码放在 `.code`）。 */
function throwsCode(fn, code) {
    assert.throws(fn, (err) => {
        assert.equal(err.code, code, `期望 ${code}，实际 ${err.code}：${err.message}`);
        return true;
    });
}

test('realPathOf：目标不存在时，解析最近存在的祖先再拼回剩余段', () => {
    const root = makeRoot('missing');
    try {
        const missing = join(root, 'no-such-dir', 'deep', 'x.md');
        assert.equal(realPathOf(missing), join(realPathOf(root), 'no-such-dir', 'deep', 'x.md'));
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('isInside：相等、子路径、以 .. 开头的名字算里面；父级与兄弟算外面', () => {
    const root = makeRoot('inside');
    try {
        assert.equal(isInside(root, root), true);
        assert.equal(isInside(root, join(root, 'a', 'b')), true);
        // `..foo` 是合法文件名，不能因为前缀是 `..` 就误判成越界
        assert.equal(isInside(root, join(root, '..foo')), true);
        assert.equal(isInside(root, join(root, '..', 'sibling')), false);
        assert.equal(isInside(join(root, 'a'), root), false);
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('软链接：指向域内放行、指向域外算逃逸', (t) => {
    const root = makeRoot('link');
    const outside = makeRoot('outside');
    try {
        const inner = join(root, 'inner');
        mkdirSync(inner);
        writeFileSync(join(inner, 'ok.md'), 'ok');
        writeFileSync(join(outside, 'secret.md'), 'secret');

        try {
            // Windows 上 junction 不需要管理员权限；POSIX 上 'junction' 会被忽略
            symlinkSync(inner, join(root, 'link-in'), 'junction');
            symlinkSync(outside, join(root, 'link-out'), 'junction');
        }
        catch (error) {
            t.skip(`本机建不了软链接：${error.message}`);
            return;
        }

        assert.equal(escapesRealPath(root, join(root, 'link-in', 'ok.md')), false);
        assert.equal(escapesRealPath(root, join(root, 'link-out', 'secret.md')), true);
        // 链接本身也逃出去（读到的是外面的目录）
        assert.equal(escapesRealPath(root, join(root, 'link-out')), true);
    }
    finally {
        rmSync(root, { recursive: true, force: true });
        rmSync(outside, { recursive: true, force: true });
    }
});

test('assertRealPath：域内（含尚不存在的目标）放行，并返回真实路径', () => {
    const root = makeRoot('assert-ok');
    try {
        const existing = join(root, 'a.md');
        writeFileSync(existing, 'x');
        assert.equal(assertRealPath(root, existing), realpathSync.native(existing));
        // 写新文件：目标不存在也要能判
        const fresh = join(root, 'private', 'new.md');
        assert.equal(assertRealPath(root, fresh), join(realpathSync.native(root), 'private', 'new.md'));
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('assertRealPath：软链接外逃 → 403 TRAVERSAL', (t) => {
    const root = makeRoot('assert-escape');
    const outside = makeRoot('assert-outside');
    try {
        writeFileSync(join(outside, 'secret.md'), 'secret');
        try {
            symlinkSync(outside, join(root, 'escape'), 'junction');
        }
        catch (error) {
            t.skip(`本机建不了软链接：${error.message}`);
            return;
        }
        // 直接读链接里的文件
        throwsCode(() => assertRealPath(root, join(root, 'escape', 'secret.md')), 'TRAVERSAL');
        // 经由链接写一个还不存在的文件，同样要挡
        throwsCode(() => assertRealPath(root, join(root, 'escape', 'brand-new.md')), 'TRAVERSAL');
        // 链接目录本身也不能当作用域
        throwsCode(() => assertRealPath(root, join(root, 'escape')), 'TRAVERSAL');
    }
    finally {
        rmSync(root, { recursive: true, force: true });
        rmSync(outside, { recursive: true, force: true });
    }
});
