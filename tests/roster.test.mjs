/**
 * 名册的单元测试（node:test，零依赖）。
 *
 * 名册是「为什么她今天没吃上饭」的唯一答案来源，所以这里断言的重点不是 CRUD 能不能跑，
 * 而是**崩了之后账还在不在**：先落盘再跑、边跑边记、旧格式能回退读。
 *
 * 跑：node --test --test-isolation=none tests/roster.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    beatOf, beatClosed, closeBeat, countRanBeats, deadLetterFile, fileDeadLetter,
    listBeats, loadDeadLetters, loadLegacySlots,
    loadRoster, openBeat, ranBeatKeys, recentRosterDays, recordEntry, rosterFile, saveRoster,
} from '../plugin/lib/roster.mjs';

function makeRoot() {
    const root = mkdtempSync(join(tmpdir(), 'zawaluduo-roster-'));
    return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

const DAY = '2026-12-05';
const KEY = `${DAY}@08:00`;

test('空名册不会落盘（读不该有副作用）', () => {
    const w = makeRoot();
    try {
        const roster = loadRoster(w.root, 'default', DAY);
        assert.equal(roster.day, DAY);
        assert.deepEqual(roster.beats, {});
        assert.equal(existsSync(rosterFile(w.root, 'default', DAY)), false, '读不建文件');
    }
    finally { w.cleanup(); }
});

test('openBeat 先落盘：名册里立刻有顺序，不等跑完', () => {
    const w = makeRoot();
    try {
        openBeat(w.root, 'default', { slotKey: KEY, slot: '08:00', kind: 'slot', order: ['a', 'b'] });
        const file = rosterFile(w.root, 'default', DAY);
        assert.equal(existsSync(file), true, '开拍就写盘');
        const disk = JSON.parse(readFileSync(file, 'utf8'));
        assert.deepEqual(disk.beats[KEY].order, ['a', 'b']);
        assert.ok(disk.beats[KEY].startedAt, '有开始时间');
        assert.equal(disk.beats[KEY].endedAt, undefined, '还没结束');
    }
    finally { w.cleanup(); }
});

test('recordEntry 边跑边记，前一个结局不会被后一个冲掉', () => {
    const w = makeRoot();
    try {
        openBeat(w.root, 'default', { slotKey: KEY, slot: '08:00', kind: 'slot', order: ['a', 'b'] });
        recordEntry(w.root, 'default', KEY, 'a', { status: 'ran', attempts: 1, ap: 7 });
        recordEntry(w.root, 'default', KEY, 'b', { status: 'skipped', reason: 'not-activated' });

        const roster = loadRoster(w.root, 'default', DAY);
        assert.equal(roster.beats[KEY].entries.a.status, 'ran');
        assert.equal(roster.beats[KEY].entries.a.ap, 7);
        assert.equal(roster.beats[KEY].entries.b.reason, 'not-activated');
    }
    finally { w.cleanup(); }
});

test('recordEntry 合并同一个人：补跑只增补，不丢之前的信息', () => {
    const w = makeRoot();
    try {
        openBeat(w.root, 'default', { slotKey: KEY, slot: '08:00', kind: 'slot', order: ['a'] });
        recordEntry(w.root, 'default', KEY, 'a', { status: 'failed', attempts: 1, error: 'timeout' });
        recordEntry(w.root, 'default', KEY, 'a', { status: 'ran', attempts: 2 });

        const entry = loadRoster(w.root, 'default', DAY).beats[KEY].entries.a;
        assert.equal(entry.status, 'ran');
        assert.equal(entry.attempts, 2, '次数累加');
        assert.equal(entry.error, 'timeout', '失败原因留着，事后能查');
    }
    finally { w.cleanup(); }
});

test('closeBeat 记结束时间；重复关不改变已有关闭原因', () => {
    const w = makeRoot();
    try {
        openBeat(w.root, 'default', { slotKey: KEY, slot: '08:00', kind: 'slot', order: ['a'] });
        const first = closeBeat(w.root, 'default', KEY, { closeReason: 'done' });
        assert.ok(first.endedAt);
        assert.equal(beatClosed(loadRoster(w.root, 'default', DAY), KEY), true);

        closeBeat(w.root, 'default', KEY, { closeReason: 'timeout' });
        assert.equal(loadRoster(w.root, 'default', DAY).beats[KEY].closeReason, 'timeout', '后写的覆盖');
    }
    finally { w.cleanup(); }
});

test('名册文件被删后 recordEntry 仍能补一条，不丢结局', () => {
    const w = makeRoot();
    try {
        openBeat(w.root, 'default', { slotKey: KEY, slot: '08:00', kind: 'slot', order: ['a'] });
        rmSync(rosterFile(w.root, 'default', DAY));
        recordEntry(w.root, 'default', KEY, 'a', { status: 'ran' });
        const roster = loadRoster(w.root, 'default', DAY);
        assert.equal(roster.beats[KEY].entries.a.status, 'ran', '结局没凭空消失');
    }
    finally { w.cleanup(); }
});

test('多世界不串：同一天同一钟点各记各的', () => {
    const w = makeRoot();
    try {
        openBeat(w.root, 'default', { slotKey: KEY, slot: '08:00', kind: 'slot', order: ['a'] });
        openBeat(w.root, 'frozen', { slotKey: KEY, slot: '08:00', kind: 'slot', order: ['z'] });
        recordEntry(w.root, 'default', KEY, 'a', { status: 'ran' });
        recordEntry(w.root, 'frozen', KEY, 'z', { status: 'skipped', reason: 'no-session' });

        const a = loadRoster(w.root, 'default', DAY).beats[KEY].entries;
        const z = loadRoster(w.root, 'frozen', DAY).beats[KEY].entries;
        assert.deepEqual(Object.keys(a), ['a']);
        assert.deepEqual(Object.keys(z), ['z']);
    }
    finally { w.cleanup(); }
});

test('旧格式 slots.json：名册没有该拍时回退读取，标 migratedFrom', () => {
    const w = makeRoot();
    try {
        mkdirSync(join(w.root, 'data'), { recursive: true });
        writeFileSync(join(w.root, 'data', 'slots.json'),
            JSON.stringify({ [KEY]: ['jingjing', 'probeagent'], [`${DAY}@19:00`]: [] }), 'utf8');

        const legacy = loadLegacySlots(w.root);
        assert.deepEqual(legacy[KEY], ['jingjing', 'probeagent']);

        const roster = loadRoster(w.root, 'default', DAY);
        const beat = beatOf(roster, KEY, legacy);
        assert.ok(beat, '旧账能合成一拍');
        assert.equal(beat.migratedFrom, 'slots.json');
        assert.equal(beat.entries.jingjing.status, 'ran', '旧账只有「跑过」这一种含义');
        assert.deepEqual(beat.order, ['jingjing', 'probeagent']);
    }
    finally { w.cleanup(); }
});

test('旧格式：空数组的拍不算跑过', () => {
    const w = makeRoot();
    try {
        mkdirSync(join(w.root, 'data'), { recursive: true });
        writeFileSync(join(w.root, 'data', 'slots.json'), JSON.stringify({ [`${DAY}@19:00`]: [] }), 'utf8');
        assert.equal(beatOf(loadRoster(w.root, 'default', DAY), `${DAY}@19:00`, loadLegacySlots(w.root)), undefined);
    }
    finally { w.cleanup(); }
});

test('名册优先于旧账（同一天两者都有时）', () => {
    const w = makeRoot();
    try {
        mkdirSync(join(w.root, 'data'), { recursive: true });
        writeFileSync(join(w.root, 'data', 'slots.json'), JSON.stringify({ [KEY]: ['old'] }), 'utf8');
        openBeat(w.root, 'default', { slotKey: KEY, slot: '08:00', kind: 'slot', order: ['new'] });
        recordEntry(w.root, 'default', KEY, 'new', { status: 'ran' });

        const beat = beatOf(loadRoster(w.root, 'default', DAY), KEY, loadLegacySlots(w.root));
        assert.deepEqual(beat.order, ['new']);
        assert.equal(beat.migratedFrom, undefined);
    }
    finally { w.cleanup(); }
});

test('countRanBeats / ranBeatKeys：只数真的开过回合的拍', () => {
    const w = makeRoot();
    try {
        openBeat(w.root, 'default', { slotKey: `${DAY}@08:00`, slot: '08:00', kind: 'slot', order: ['a'] });
        recordEntry(w.root, 'default', `${DAY}@08:00`, 'a', { status: 'ran' });
        openBeat(w.root, 'default', { slotKey: `${DAY}@12:30`, slot: '12:30', kind: 'slot', order: ['a'] });
        recordEntry(w.root, 'default', `${DAY}@12:30`, 'a', { status: 'skipped', reason: 'not-activated' });
        openBeat(w.root, 'default', { slotKey: `${DAY}@19:00`, slot: '19:00', kind: 'slot', order: ['a'] });
        recordEntry(w.root, 'default', `${DAY}@19:00`, 'a', { status: 'dead-letter' });

        const roster = loadRoster(w.root, 'default', DAY);
        assert.equal(countRanBeats(roster), 1);
        assert.deepEqual(ranBeatKeys(roster), [`${DAY}@08:00`]);
    }
    finally { w.cleanup(); }
});

test('listBeats 按钟点排序，跨天不会乱', () => {
    const w = makeRoot();
    try {
        openBeat(w.root, 'default', { slotKey: `${DAY}@19:00`, slot: '19:00', kind: 'slot', order: [] });
        openBeat(w.root, 'default', { slotKey: `${DAY}@08:00`, slot: '08:00', kind: 'slot', order: [] });
        const slots = listBeats(loadRoster(w.root, 'default', DAY)).map((b) => b.slot);
        assert.deepEqual(slots, ['08:00', '19:00']);
    }
    finally { w.cleanup(); }
});

test('recentRosterDays：倒序、只认合法日期、能限条数', () => {
    const w = makeRoot();
    try {
        for (const day of ['2026-12-01', '2026-12-03', '2026-12-02'])
            saveRoster(w.root, 'default', { schemaVersion: 1, day, beats: {} });
        writeFileSync(join(w.root, 'data', 'roster', 'default', 'junk.json'), '{}', 'utf8');

        assert.deepEqual(recentRosterDays(w.root, 'default'), ['2026-12-03', '2026-12-02', '2026-12-01']);
        assert.deepEqual(recentRosterDays(w.root, 'default', 2), ['2026-12-03', '2026-12-02']);
        assert.deepEqual(recentRosterDays(w.root, 'nope'), [], '没有目录就是空');
    }
    finally { w.cleanup(); }
});

test('坏名声册（半截 JSON）当作没有，不崩', () => {
    const w = makeRoot();
    try {
        const file = rosterFile(w.root, 'default', DAY);
        mkdirSync(join(file, '..'), { recursive: true });
        writeFileSync(file, '{"day":"2026-12-05","beats":{', 'utf8');
        const roster = loadRoster(w.root, 'default', DAY);
        assert.deepEqual(roster.beats, {});
    }
    finally { w.cleanup(); }
});

test('名册里的 day 与文件不符时当作没有（防止日期串档）', () => {
    const w = makeRoot();
    try {
        const file = rosterFile(w.root, 'default', DAY);
        mkdirSync(join(file, '..'), { recursive: true });
        writeFileSync(file, JSON.stringify({ schemaVersion: 1, day: '2026-01-01', beats: {} }), 'utf8');
        assert.equal(loadRoster(w.root, 'default', DAY).day, DAY, '按请求的日期返回');
    }
    finally { w.cleanup(); }
});

// ---------- 死信（T2.5） ----------

test('死信：追加不覆盖，按世界分开存', () => {
    const w = makeRoot();
    try {
        fileDeadLetter(w.root, 'default', { day: DAY, slot: '08:00', agent: 'a', error: 'wake-failed' });
        fileDeadLetter(w.root, 'default', { day: DAY, slot: '12:30', agent: 'b', error: 'timeout' });
        fileDeadLetter(w.root, 'frozen', { day: DAY, slot: '08:00', agent: 'z' });

        const a = loadDeadLetters(w.root, 'default');
        assert.equal(a.length, 2, '两条都在，没互相覆盖');
        assert.equal(a[0].slot, '08:00');
        assert.equal(a[1].slot, '12:30');
        assert.ok(a[0].at, '自动补时间戳');

        assert.equal(loadDeadLetters(w.root, 'frozen').length, 1, '别的世界不串');
    }
    finally { w.cleanup(); }
});

test('死信：末行没有换行时先补一个，不吃掉新记录', () => {
    const w = makeRoot();
    try {
        const file = deadLetterFile(w.root, 'default');
        mkdirSync(join(file, '..'), { recursive: true });
        writeFileSync(file, '{"at":"2026-12-05T00:00:00Z","agent":"broken"}', 'utf8'); // 故意不换行
        fileDeadLetter(w.root, 'default', { agent: 'after' });

        const raw = readFileSync(file, 'utf8');
        assert.ok(raw.endsWith('\n'), '结尾有换行');
        const rows = raw.split('\n').filter(Boolean);
        assert.equal(rows.length, 2, '坏行 + 新记录都在');
        assert.equal(JSON.parse(rows[1]).agent, 'after');
    }
    finally { w.cleanup(); }
});

test('死信：没有文件时读到空数组，不崩', () => {
    const w = makeRoot();
    try {
        assert.deepEqual(loadDeadLetters(w.root, 'nope'), []);
    }
    finally { w.cleanup(); }
});

test('死信：坏行跳过，后面的好记录照读', () => {
    const w = makeRoot();
    try {
        const file = deadLetterFile(w.root, 'default');
        mkdirSync(join(file, '..'), { recursive: true });
        writeFileSync(file, '{"broken":\n{"agent":"ok"}\n', 'utf8');
        const rows = loadDeadLetters(w.root, 'default');
        assert.equal(rows.length, 1);
        assert.equal(rows[0].agent, 'ok');
    }
    finally { w.cleanup(); }
});
