/**
 * 路径唯一来源的单元测试（T11.5，node:test，零依赖）。
 *
 * 这一层的价值全在**形状**上：路径拼错时程序不报错，只会写到谁也找不到的地方。
 * 所以这里钉的是三件事：
 *   1. 每个具名函数拼出来的**就是** `join` 的结果（不手搓分隔符，Windows 上也对）；
 *   2. 非法 id / 日期一律**抛**，不悄悄拼出一个奇怪的目录；
 *   3. `data/` 在 `worlds/` 之外——这是整条布局里最容易漏的一块。
 *
 * 跑：node --test --test-isolation=none tests/layout.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import {
    LAYOUT_EXPORTS, ROOT_FILE, WORLD_FILE, backupDir, checkpointFile, chronicleFile,
    deadLetterFile, diaryFile, homeDir, homeFile, homesDirOf, isHomePath, isValidDay,
    legacySlotsFile, parseHomePath, postsFile, rosterArchiveFile, rosterFile, rootSettingsFile,
    runFile, saysFile, seenFile, serviceLogFile, sharedFile, speechFile, spendFile,
    trashEntry, turnFile, turnSummaryFile, usageFile, worldDir, worldFile, worldMdFile,
    worldMetaFile, worldPathsFromDir, worldsDir, workspaceDir,
} from '../plugin/lib/layout.mjs';

/**
 * 世界根必须是**绝对路径**：`worldPathsFromDir()` 是从路径字符串反推 root 的，
 * 相对路径在 POSIX 上会被 `resolve()` 补上 cwd，于是「推回来的 root」和
 * `worldFile(ROOT, …)` 拼出来的对不上——这个用例 12-12 才在 VM（Linux）上暴露，
 * 因为之前 VM 侧的写死清单里没有 layout.test.mjs。
 */
const ROOT = process.platform === 'win32' ? join('C:', 'worlds-root') : '/srv/worlds-root';
const W = 'default';
const A = 'jingjing';

/** 期望值一律用 `join` 拼，断言「我们和 Node 的 join 是一致的」。 */
const expect = (...parts) => join(ROOT, ...parts);

// ---------- 根级 ----------

test('根级文件：settings / data / audit / run / logs / trash / backup', () => {
    assert.equal(rootSettingsFile(ROOT), expect('settings.json'));
    assert.equal(usageFile(ROOT), expect('data', 'usage.json'));
    assert.equal(spendFile(ROOT), expect('data', 'spend.json'));
    assert.equal(legacySlotsFile(ROOT), expect('data', 'slots.json'));
    assert.equal(runFile(ROOT, W, 'gateway'), expect('run', 'default.gateway.json'));
    assert.equal(serviceLogFile(ROOT, W, 'gateway'), expect('logs', 'default.gateway.log'));
    assert.equal(backupDir(ROOT, 'reset-1'), expect('backup', 'reset-1'));
    assert.equal(trashEntry(ROOT, W, A, '2026-12-07'), expect('trash', 'default-jingjing-2026-12-07'));
});

// ---------- 世界 ----------

test('世界：目录、元数据、共享区、编年史、检查点、回合', () => {
    assert.equal(worldsDir(ROOT), expect('worlds'));
    assert.equal(worldDir(ROOT, W), expect('worlds', 'default'));
    assert.equal(worldMetaFile(ROOT, W), expect('worlds', 'default', 'world.json'));
    assert.equal(worldMdFile(ROOT, W), expect('worlds', 'default', 'shared', 'world.md'));
    assert.equal(sharedFile(ROOT, W, 'lore/地理.md'), expect('worlds', 'default', 'shared', 'lore', '地理.md'));
    assert.equal(chronicleFile(ROOT, W, '2026-12-07'), expect('worlds', 'default', 'chronicle', '2026-12-07.md'));
    assert.equal(checkpointFile(ROOT, W, '2026-12-07'), expect('worlds', 'default', 'checkpoints', '2026-12-07.json'));
    assert.equal(turnFile(ROOT, W, A), expect('worlds', 'default', 'turns', 'jingjing.json'));
    assert.equal(saysFile(ROOT, W, A, '2026-12-07'), expect('worlds', 'default', 'says', 'jingjing', '2026-12-07.jsonl'));
    assert.equal(seenFile(ROOT, W), expect('worlds', 'default', 'seen.json'));
});

test('世界级文件只收封闭清单里的名字（别再在调用处拼一个）', () => {
    assert.equal(worldFile(ROOT, W, WORLD_FILE.events), expect('worlds', 'default', 'events.jsonl'));
    assert.throws(() => worldFile(ROOT, W, 'random.json'), /BAD_WORLD_FILE/);
    assert.throws(() => worldFile(ROOT, W, '../escape.json'), /BAD_WORLD_FILE/);
});

// ---------- 家 ----------

test('家：目录、工作区、日记、说说、原话、摘要', () => {
    assert.equal(homesDirOf(ROOT, W), expect('worlds', 'default', 'homes'));
    assert.equal(homeDir(ROOT, W, A), expect('worlds', 'default', 'homes', 'jingjing'));
    assert.equal(workspaceDir(ROOT, W, A), expect('worlds', 'default', 'homes', 'jingjing', 'workspace'));
    assert.equal(diaryFile(ROOT, W, A, '2026-12-07'), expect('worlds', 'default', 'homes', 'jingjing', 'diary', '2026-12-07.md'));
    assert.equal(postsFile(ROOT, W, A), expect('worlds', 'default', 'homes', 'jingjing', 'space', 'posts.jsonl'));
    assert.equal(speechFile(ROOT, W, A, '2026-12-07'), expect('worlds', 'default', 'homes', 'jingjing', 'speech', '2026-12-07.jsonl'));
    assert.equal(turnSummaryFile(ROOT, W, A, '2026-12-07-1420.md'), expect('worlds', 'default', 'homes', 'jingjing', 'turns', '2026-12-07-1420.md'));
    assert.equal(homeFile(ROOT, W, A, 'public/album'), expect('worlds', 'default', 'homes', 'jingjing', 'public', 'album'));
});

test('家下的名字不能往外跳', () => {
    assert.throws(() => homeFile(ROOT, W, A, '../escape'), /BAD_HOME_FILE/);
    assert.throws(() => homeFile(ROOT, W, A, 'a/../../b'), /BAD_HOME_FILE/);
    assert.throws(() => homeFile(ROOT, W, A, 'a\\b'), /BAD_HOME_FILE/);
    assert.throws(() => turnSummaryFile(ROOT, W, A, 'a/b.md'), /BAD_SUMMARY_NAME/);
});

// ---------- data/（世界之外） ----------

test('data/roster 与 data/deadletter 在 worlds/ 之外', () => {
    assert.equal(rosterFile(ROOT, W, '2026-12-07'), expect('data', 'roster', 'default', '2026-12-07.json'));
    assert.equal(deadLetterFile(ROOT, W), expect('data', 'deadletter', 'default', 'dead.jsonl'));
    assert.equal(rosterArchiveFile(ROOT, W, '2026-10-01'), expect('data', 'roster-archive', 'default', '2026-10', '2026-10-01.json'));
    for (const file of [rosterFile(ROOT, W, '2026-12-07'), deadLetterFile(ROOT, W)])
        assert.ok(!file.startsWith(join(worldsDir(ROOT), '')), `${file} 不该挂在 worlds/ 下`);
});

// ---------- 校验 ----------

test('非法 id 与坏日期一律抛（宁可报错，也别拼出一个奇怪的目录）', () => {
    assert.throws(() => worldDir(ROOT, '../etc'), /BAD_WORLD/);
    assert.throws(() => homeDir(ROOT, W, '..'), /BAD_AGENT/);
    assert.throws(() => homeDir(ROOT, W, ''), /BAD_AGENT/);
    assert.throws(() => checkpointFile(ROOT, W, '2026-13-99x'), /BAD_DAY/);
    assert.throws(() => rootSettingsFile(''), /BAD_ROOT/);
    assert.equal(isValidDay('2026-12-07'), true);
    assert.equal(isValidDay('2026-12-7'), false);
});

// ---------- 从 cwd 反推 ----------

test('parseHomePath：只认 worlds/<w>/homes/<id>/… 下的会话', () => {
    const cwd = expect('worlds', 'default', 'homes', 'jingjing', 'workspace');
    assert.deepEqual(parseHomePath(ROOT, cwd), { world: 'default', agent: 'jingjing' });
    assert.deepEqual(parseHomePath(ROOT, expect('worlds', 'default', 'homes', 'jingjing')), { world: 'default', agent: 'jingjing' });
    assert.equal(isHomePath(ROOT, cwd), true);
    // 别的目录：世界根自己、shared、外部路径、空值
    assert.equal(isHomePath(ROOT, expect('worlds', 'default', 'shared')), false);
    assert.equal(isHomePath(ROOT, expect('worlds')), false);
    assert.equal(isHomePath(ROOT, join('D:', 'elsewhere', 'work')), false);
    assert.equal(isHomePath(ROOT, undefined), false);
});

test('worldPathsFromDir：<root>/worlds/<w> 推得回 root，形状不对就返回 undefined', () => {
    const paths = worldPathsFromDir(expect('worlds', 'default'));
    assert.equal(paths.world, 'default');
    assert.equal(paths.file(WORLD_FILE.map), worldFile(ROOT, W, 'map.json'));
    assert.equal(paths.homeFile(A, 'status.json'), homeFile(ROOT, W, A, 'status.json'));
    // 不是 `<…>/worlds/<w>` 形状（单测常用一个临时目录）→ undefined，调用方自己兜底
    assert.equal(worldPathsFromDir(join('F:', 'tmp', 'just-a-dir')), undefined);
});

// ---------- 清单 ----------

test('LAYOUT_EXPORTS 与真正的导出对得上（防止漏进 lint 白名单）', async () => {
    const mod = await import('../plugin/lib/layout.mjs');
    for (const name of LAYOUT_EXPORTS)
        assert.equal(typeof mod[name], 'function', `layout 应当导出 ${name}`);
    assert.ok(Object.values(ROOT_FILE).includes('usage.json'));
    assert.ok(Object.values(WORLD_FILE).includes('events.jsonl'));
});