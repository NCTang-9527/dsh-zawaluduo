/**
 * T73：shared/room 退场迁移（临时世界目录）。覆盖身份文件、lore、相册图片、冲突、备份、幂等、dryRun。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOM_IDENTITY_FILES, migrateRoomDir } from '../plugin/lib/room-migration.mjs';

function put(root, rel, text) {
    const file = join(root, ...rel.split('/'));
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, text);
}

function fixture({ homeIds = ['alice'] } = {}) {
    const root = mkdtempSync(join(tmpdir(), 'zw-room-'));
    const worldDir = join(root, 'worlds', 'w');
    const room = join(worldDir, 'shared', 'room');
    for (const id of homeIds)
        mkdirSync(join(worldDir, 'homes', id), { recursive: true });
    mkdirSync(join(worldDir, 'shared', 'lore'), { recursive: true });
    mkdirSync(join(worldDir, 'shared', 'album'), { recursive: true });
    put(worldDir, 'shared/room/我是谁.md', '我是阿狸。');
    put(worldDir, 'shared/room/图鉴.md', '新的图鉴。');
    put(worldDir, 'shared/room/冻港.md', '# 冻港\n\n靠海。');
    put(worldDir, 'shared/room/形象/立绘.png', 'PNGDATA');
    put(worldDir, 'shared/room/notes.txt', '不认识的格式');
    put(worldDir, 'shared/lore/图鉴.md', '旧的图鉴。');
    put(worldDir, 'shared/room/who.md', '阿狸的 who');
    if (homeIds.includes('alice'))
        put(worldDir, 'homes/alice/who.md', '阿狸的 who');
    return { root, worldDir, room, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test('T73 单角色：身份文件进 homes（同名同内容去重）、其它 md 进 lore（冲突加后缀）、图片进 album、未知格式留下', () => {
    const f = fixture();
    try {
        const backup = join(f.root, 'backup', 'room-w-test');
        const r = migrateRoomDir({ worldDir: f.worldDir, homeIds: ['alice'], backupDir: backup });
        assert.equal(r.error, undefined);
        assert.equal(r.changed, true);
        assert.ok(existsSync(backup), '先备份');
        assert.ok(existsSync(join(backup, '我是谁.md')), '备份里有原文件');
        // 身份文件
        assert.equal(readFileSync(join(f.worldDir, 'homes/alice/我是谁.md'), 'utf8'), '我是阿狸。');
        assert.ok(existsSync(join(f.worldDir, 'homes/alice/who.md')), '已有同名同内容：保留原来的');
        assert.equal(r.deduped.length, 1);
        assert.equal(r.deduped[0].from, 'who.md');
        // lore
        assert.equal(readFileSync(join(f.worldDir, 'shared/lore/冻港.md'), 'utf8'), '# 冻港\n\n靠海。');
        assert.equal(readFileSync(join(f.worldDir, 'shared/lore/图鉴.md'), 'utf8'), '旧的图鉴。', '旧 lore 不被覆盖');
        assert.equal(readFileSync(join(f.worldDir, 'shared/lore/图鉴-2.md'), 'utf8'), '新的图鉴。', '冲突加后缀');
        // 相册
        assert.equal(readFileSync(join(f.worldDir, 'shared/album/形象/立绘.png'), 'utf8'), 'PNGDATA');
        // 留下的
        assert.deepEqual(r.leftover, ['notes.txt']);
        assert.equal(readFileSync(join(f.worldDir, 'shared/room/notes.txt'), 'utf8'), '不认识的格式');
        assert.ok(!existsSync(join(f.worldDir, 'shared/room/我是谁.md')));
        // 幂等：第二次只剩 notes.txt，什么都不搬
        const again = migrateRoomDir({ worldDir: f.worldDir, homeIds: ['alice'], backupDir: join(f.root, 'backup', 'room-w-2') });
        assert.equal(again.changed, false);
        assert.equal(again.moved.length, 0);
        assert.equal(existsSync(join(f.root, 'backup', 'room-w-2')), false, '没有可搬的就不做多余备份');
    }
    finally { f.cleanup(); }
});

test('T73 多角色：归属不明的身份文件进 lore/旧房间-* 并记 ambiguous，不猜也不删', () => {
    const f = fixture({ homeIds: ['alice', 'bob'] });
    try {
        const r = migrateRoomDir({ worldDir: f.worldDir, homeIds: ['alice', 'bob'] });
        assert.equal(r.changed, true);
        assert.ok(existsSync(join(f.worldDir, 'shared/lore/旧房间-我是谁.md')));
        assert.ok(r.ambiguous.some((a) => a.file === '我是谁.md' && a.reason === 'multiple-agents'));
        assert.ok(existsSync(join(f.worldDir, 'shared/lore/旧房间-who.md')), '多角色 who.md 也不猜');
        assert.ok(!existsSync(join(f.worldDir, 'homes/alice/我是谁.md')));
        assert.ok(!existsSync(join(f.worldDir, 'homes/bob/我是谁.md')));
    }
    finally { f.cleanup(); }
});

test('T73 单角色但目标已有同名不同内容：进 lore/旧房间-*（identity-conflict），不覆盖角色文件', () => {
    const f = fixture();
    try {
        put(f.worldDir, 'homes/alice/我是谁.md', '原来的身份。');
        const r = migrateRoomDir({ worldDir: f.worldDir, homeIds: ['alice'] });
        assert.equal(readFileSync(join(f.worldDir, 'homes/alice/我是谁.md'), 'utf8'), '原来的身份。');
        assert.equal(readFileSync(join(f.worldDir, 'shared/lore/旧房间-我是谁.md'), 'utf8'), '我是阿狸。');
        assert.ok(r.moved.some((m) => m.kind === 'identity-conflict'));
    }
    finally { f.cleanup(); }
});

test('T73 dryRun：只报告计划，不改文件、不备份；第二次真实迁移仍能搬', () => {
    const f = fixture();
    try {
        const before = readdirSync(f.room).sort();
        const r = migrateRoomDir({ worldDir: f.worldDir, homeIds: ['alice'], backupDir: join(f.root, 'backup', 'dry'), dryRun: true });
        assert.equal(r.changed, true);
        assert.equal(r.moved.length, 4);
        assert.equal(r.deduped.length, 1);
        assert.deepEqual(readdirSync(f.room).sort(), before, 'dryRun 不动目录');
        assert.ok(!existsSync(join(f.worldDir, 'homes/alice/我是谁.md')));
        assert.ok(!existsSync(join(f.root, 'backup', 'dry')), 'dryRun 不备份');
        const real = migrateRoomDir({ worldDir: f.worldDir, homeIds: ['alice'], backupDir: join(f.root, 'backup', 'real') });
        assert.equal(real.changed, true);
        assert.ok(existsSync(join(f.worldDir, 'homes/alice/我是谁.md')));
    }
    finally { f.cleanup(); }
});

test('T73 空房间目录直接清掉；没有 room 目录是 no-op；身份文件名清单与旧实现一致', () => {
    const root = mkdtempSync(join(tmpdir(), 'zw-room-empty-'));
    try {
        const worldDir = join(root, 'worlds', 'w');
        mkdirSync(join(worldDir, 'shared', 'room'), { recursive: true });
        const r = migrateRoomDir({ worldDir, homeIds: [] });
        assert.equal(r.changed, true);
        assert.equal(existsSync(join(worldDir, 'shared', 'room')), false);
        const again = migrateRoomDir({ worldDir, homeIds: [] });
        assert.equal(again.changed, false);
        assert.deepEqual([...ROOM_IDENTITY_FILES].sort(), ['prompt.md', 'persona.md', 'who.md', '我是谁.md'].sort());
    }
    finally { rmSync(root, { recursive: true, force: true }); }
});

test('T73 清完内容后空目录/嵌套空目录会被收掉', () => {
    const f = fixture();
    try {
        rmSync(join(f.room, 'notes.txt'));
        const r = migrateRoomDir({ worldDir: f.worldDir, homeIds: ['alice'] });
        assert.equal(r.changed, true);
        assert.equal(existsSync(f.room), false, '全部搬完后 room 目录不再留着');
    }
    finally { f.cleanup(); }
});
