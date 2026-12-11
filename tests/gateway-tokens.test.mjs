/**
 * token 轮换与读取的单测（T02c / D-40）。
 *
 * 重点不是「文件写出来了」，而是**三个时刻都不断人**：
 *   - 轮换前：旧 token 可用；
 *   - 轮换后宽限期内：新旧都可用（agent 侧可能还没读到新值）；
 *   - 宽限期后：旧 token 一定不认。
 * 用假时钟把 24 小时压成一次赋值。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import {
    fingerprint, readRotation, readTokenStore, rotateToken, sameToken, sweepExpiredTokens, tightenPermissions,
} from '../gateway/tokens.mjs';

const WORLD = 'default';
const AGENT = 'jingjing';

/** 造一个最小世界根：<root>/tokens 与 <root>/worlds/<w>/homes/<id>。 */
function makeRoot() {
    const root = mkdtempSync(join(tmpdir(), 'dsh-tokens-'));
    mkdirSync(join(root, 'tokens'), { recursive: true });
    mkdirSync(join(root, 'worlds', WORLD, 'homes', AGENT), { recursive: true });
    writeFileSync(join(root, 'tokens', `${AGENT}.token`), 'old-token-0123456789\n');
    writeFileSync(join(root, 'worlds', WORLD, 'homes', AGENT, '.gateway-token'), 'old-token-0123456789\n');
    return root;
}

test('sameToken：相等为真，长度不同/非字符串为假', () => {
    assert.equal(sameToken('abc', 'abc'), true);
    assert.equal(sameToken('abc', 'abd'), false);
    assert.equal(sameToken('abc', 'abcd'), false);
    assert.equal(sameToken(undefined, 'abc'), false);
});

test('readTokenStore：现行 token 全部认，过期 prev 不认', () => {
    const root = makeRoot();
    const tokenDir = join(root, 'tokens');
    try {
        writeFileSync(join(tokenDir, 'other.token'), 'other-token\n');
        writeFileSync(join(tokenDir, `${AGENT}.token.prev`), 'prev-token\n');
        writeFileSync(join(tokenDir, 'rotation.json'), JSON.stringify({ [AGENT]: { graceUntil: 2_000 } }));

        const before = readTokenStore({ tokenDir, now: () => 1_000 });
        assert.equal(before.get('old-token-0123456789'), AGENT);
        assert.equal(before.get('prev-token'), AGENT, '宽限期内旧 token 仍可用');
        assert.equal(before.get('other-token'), 'other');

        const after = readTokenStore({ tokenDir, now: () => 2_001 });
        assert.equal(after.get('prev-token'), undefined, '宽限期过了就不认');
        assert.equal(after.get('old-token-0123456789'), AGENT, '现行 token 不受影响');
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('rotateToken：新值写两处，旧值进 prev 且宽限期内可用', () => {
    const root = makeRoot();
    const tokenDir = join(root, 'tokens');
    const now = () => 1_000_000;
    try {
        const result = rotateToken({ root, world: WORLD, agent: AGENT, graceMinutes: 60, now });
        const next = readFileSync(join(tokenDir, `${AGENT}.token`), 'utf8').trim();
        const home = readFileSync(join(root, 'worlds', WORLD, 'homes', AGENT, '.gateway-token'), 'utf8').trim();

        assert.equal(result.ok, true);
        assert.match(next, /^[0-9a-f]{48}$/);
        assert.equal(home, next, '两份必须是同一个值');
        assert.equal(readFileSync(join(tokenDir, `${AGENT}.token.prev`), 'utf8').trim(), 'old-token-0123456789');
        assert.equal(readRotation(tokenDir)[AGENT].graceUntil, 1_000_000 + 60 * 60_000);

        const during = readTokenStore({ tokenDir, now: () => 1_000_000 + 59 * 60_000 });
        assert.equal(during.get(next), AGENT);
        assert.equal(during.get('old-token-0123456789'), AGENT, '宽限期内新旧都可用');

        const later = readTokenStore({ tokenDir, now: () => 1_000_000 + 61 * 60_000 });
        assert.equal(later.get('old-token-0123456789'), undefined);
        assert.equal(later.get(next), AGENT);
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('rotateToken：graceMinutes=0 时旧 token 立刻作废', () => {
    const root = makeRoot();
    const tokenDir = join(root, 'tokens');
    try {
        const result = rotateToken({ root, world: WORLD, agent: AGENT, graceMinutes: 0, now: () => 5_000 });
        const next = readFileSync(result.tokenFile, 'utf8').trim();
        const store = readTokenStore({ tokenDir, now: () => 5_001 });
        assert.equal(store.get(next), AGENT);
        assert.equal(store.get('old-token-0123456789'), undefined);
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('sweepExpiredTokens：只删过期的 prev，现行 token 不动', () => {
    const root = makeRoot();
    const tokenDir = join(root, 'tokens');
    try {
        writeFileSync(join(tokenDir, 'expired.token.prev'), 'expired\n');
        writeFileSync(join(tokenDir, 'fresh.token.prev'), 'fresh\n');
        writeFileSync(join(tokenDir, 'rotation.json'), JSON.stringify({
            expired: { graceUntil: 1_000 },
            fresh: { graceUntil: 9_000 },
        }));

        const removed = sweepExpiredTokens({ tokenDir, now: () => 5_000 });
        assert.equal(removed, 1);
        assert.equal(readRotation(tokenDir).expired, undefined, '过期条目要清掉');
        assert.equal(readRotation(tokenDir).fresh.graceUntil, 9_000, '未过期的保留');
        // 现行 token 还在
        assert.equal(readFileSync(join(tokenDir, `${AGENT}.token`), 'utf8').trim(), 'old-token-0123456789');
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('tightenPermissions：不抛错；POSIX 上目录 0700、文件 0600', () => {
    // Windows 上 chmod 只动只读位，ACL 要用 icacls（见 docs/06 §4），
    // 所以 Windows 只断言「不抛」——不用 skip：check-local 把 skipped 当失败。
    const root = makeRoot();
    const tokenDir = join(root, 'tokens');
    try {
        tightenPermissions(tokenDir);
        if (process.platform !== 'win32') {
            assert.equal(statSync(tokenDir).mode & 0o777, 0o700);
            assert.equal(statSync(join(tokenDir, `${AGENT}.token`)).mode & 0o777, 0o600);
        }
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('fingerprint：8 位十六进制，不泄露明文', () => {
    const fp = fingerprint('super-secret-token');
    assert.match(fp, /^[0-9a-f]{8}$/);
    assert.equal(fp.includes('secret'), false);
});
