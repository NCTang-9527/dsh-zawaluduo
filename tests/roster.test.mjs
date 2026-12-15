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
    archiveOldRosters, beatOf, beatClosed, buildRosterView, closeBeat, countActionBeats, countRanBeats,
    deadLetterFile, fileDeadLetter,
    listBeats, loadDeadLetters, loadLegacySlots,
    loadRoster, openBeat, ranBeatKeys, recentRosterDays, recordEntry, rosterArchiveFile, rosterArchivePlan,
    rosterFile, saveRoster,
} from '../plugin/lib/roster.mjs';
import { nextAction } from '../plugin/lib/timetable.mjs';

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

// ---------- /roster 视图（buildRosterView） ----------

test('buildRosterView：没跑过的一天，beats 是 null 而不是空数组', () => {
    const w = makeRoot();
    try {
        const view = buildRosterView({ root: w.root, day: DAY, worlds: ['default'], plannedBeats: 3 });
        assert.equal(view.day, DAY);
        assert.equal(view.worlds.default.beats, null, '「没跑过」要能和「跑了但没记」分开');
        assert.equal(view.worlds.default.ranBeats, 0);
        assert.equal(view.worlds.default.plannedBeats, 3);
        assert.deepEqual(view.worlds.default.deadLetters, []);
        assert.deepEqual(view.worlds.default.recentDays, []);
    }
    finally { w.cleanup(); }
});

test('buildRosterView：把当天的拍、跑过数、死信都装出来', () => {
    const w = makeRoot();
    try {
        const key = `${DAY}@08:00`;
        openBeat(w.root, 'default', { slotKey: key, slot: '08:00', kind: 'slot', order: ['a', 'b'] });
        recordEntry(w.root, 'default', key, 'a', { status: 'ran', attempts: 1, ap: 8 });
        recordEntry(w.root, 'default', key, 'b', { status: 'dead-letter', attempts: 2, error: 'wake-failed' });
        closeBeat(w.root, 'default', key, { closeReason: 'done' });
        fileDeadLetter(w.root, 'default', { day: DAY, slot: '08:00', agent: 'b', error: 'wake-failed' });
        fileDeadLetter(w.root, 'default', { day: '2026-12-01', slot: '08:00', agent: 'old' });

        const view = buildRosterView({ root: w.root, day: DAY, worlds: ['default'], plannedBeats: 3 });
        const world = view.worlds.default;
        assert.equal(world.beats.length, 1);
        assert.equal(world.ranBeats, 1);
        assert.equal(world.deadLetters.length, 1, '只装当天的死信');
        assert.equal(world.deadLetters[0].agent, 'b');
        assert.ok(world.recentDays.includes(DAY));
    }
    finally { w.cleanup(); }
});

test('buildRosterView：名册没有的旧拍进 legacyBeats，有过的不重复列', () => {
    const w = makeRoot();
    try {
        const legacy = { [`${DAY}@08:00`]: ['old'], [`${DAY}@19:00`]: ['old2'] };
        // 名册里已经记了 08:00 这一拍
        openBeat(w.root, 'default', { slotKey: `${DAY}@08:00`, slot: '08:00', kind: 'slot', order: ['now'] });
        recordEntry(w.root, 'default', `${DAY}@08:00`, 'now', { status: 'ran' });

        const view = buildRosterView({ root: w.root, day: DAY, worlds: ['default'], legacy, plannedBeats: 3 });
        assert.deepEqual(view.worlds.default.legacyBeats, [
            { slotKey: `${DAY}@19:00`, agents: ['old2'] },
        ], '只列名册没有的那一拍');
    }
    finally { w.cleanup(); }
});

test('buildRosterView：多世界各装各的', () => {
    const w = makeRoot();
    try {
        openBeat(w.root, 'default', { slotKey: `${DAY}@08:00`, slot: '08:00', kind: 'slot', order: ['a'] });
        recordEntry(w.root, 'default', `${DAY}@08:00`, 'a', { status: 'ran' });
        const view = buildRosterView({ root: w.root, day: DAY, worlds: ['default', 'frozen'], plannedBeats: 3 });
        assert.equal(view.worlds.default.ranBeats, 1);
        assert.equal(view.worlds.frozen.ranBeats, 0);
        assert.equal(view.worlds.frozen.beats, null);
    }
    finally { w.cleanup(); }
});

test('buildRosterView：空 worlds / 非法 plannedBeats 都安全', () => {
    const w = makeRoot();
    try {
        assert.deepEqual(buildRosterView({ root: w.root, day: DAY, worlds: [] }).worlds, {});
        const view = buildRosterView({ root: w.root, day: DAY, worlds: ['default'], plannedBeats: undefined });
        assert.equal(view.worlds.default.plannedBeats, 0);
    }
    finally { w.cleanup(); }
});

test('countActionBeats：只数 slot / manual，日结不算（房租口径）', () => {
    const beats = [
        { kind: 'slot', entries: { a: { status: 'ran' } } },
        { kind: 'manual', entries: { a: { status: 'ran' } } },
        { kind: 'summary', entries: { a: { status: 'ran' } } },
        { kind: 'slot', entries: { a: { status: 'skipped' } } },
    ];
    assert.equal(countActionBeats(beats), 2, '日结进了名册，但不进房租分子');
    assert.equal(countRanBeats({ beats: {} }), 0);
    assert.equal(countActionBeats([]), 0);
    assert.equal(countActionBeats(undefined), 0);
});

test('buildRosterView：ranBeats 与 actionBeats 分开报（不让人误读房租）', () => {
    const w = makeRoot();
    try {
        for (const [slot, kind] of [['08:00', 'slot'], ['summary', 'summary']]) {
            const key = `${DAY}@${slot}`;
            openBeat(w.root, 'default', { slotKey: key, slot, kind, order: ['a'] });
            recordEntry(w.root, 'default', key, 'a', { status: 'ran' });
            closeBeat(w.root, 'default', key, { closeReason: 'done' });
        }
        const view = buildRosterView({ root: w.root, day: DAY, worlds: ['default'], plannedBeats: 3 });
        assert.equal(view.worlds.default.ranBeats, 2, '总共开了 2 拍');
        assert.equal(view.worlds.default.actionBeats, 1, '其中行动钟 1 拍（房租按这个收）');
    }
    finally { w.cleanup(); }
});

// ---------- 归档（T2.2 的「归档」） ----------

test('rosterArchivePlan：30 天以内留着，更早的归档', () => {
    const plan = rosterArchivePlan({
        days: ['2026-12-06', '2026-11-06', '2026-11-05', '2026-10-01'],
        today: '2026-12-06',
        keepDays: 30,
    });
    assert.deepEqual(plan.keep, ['2026-11-06', '2026-12-06'], '正好第 30 天的还在热目录');
    assert.deepEqual(plan.archive, ['2026-10-01', '2026-11-05']);
});

test('rosterArchivePlan：未来日期不归档（时钟被调过错也别把今天挪走）', () => {
    const plan = rosterArchivePlan({ days: ['2026-12-07', '2026-12-08'], today: '2026-12-06', keepDays: 0 });
    assert.deepEqual(plan.archive, []);
    assert.deepEqual(plan.keep, ['2026-12-07', '2026-12-08']);
});

test('rosterArchivePlan：非法文件名和坏输入都不碰', () => {
    const plan = rosterArchivePlan({
        days: ['别动我.json', '2026-13-99', '', null, undefined, 'notes.txt'],
        today: '2026-12-06',
        keepDays: 1,
    });
    assert.deepEqual(plan.archive, []);
    assert.deepEqual(plan.keep, []);
    assert.deepEqual(rosterArchivePlan({}).archive, []);
    assert.deepEqual(rosterArchivePlan().keep, []);
});

test('rosterArchivePlan：keepDays 是坏值时退回默认 30 天', () => {
    const plan = rosterArchivePlan({ days: ['2026-12-01'], today: '2026-12-06', keepDays: -5 });
    assert.deepEqual(plan.archive, [], '负数不该把所有东西都归档掉');
    assert.deepEqual(plan.keep, ['2026-12-01']);
});

test('archiveOldRosters：真的把文件挪进按年月分的归档目录', () => {
    const w = makeRoot();
    try {
        for (const day of ['2026-12-06', '2026-10-01']) {
            openBeat(w.root, 'default', { slotKey: `${day}@08:00`, slot: '08:00', kind: 'slot', order: ['a'] });
        }
        const result = archiveOldRosters({ root: w.root, keepDays: 30, now: new Date('2026-12-06T12:00:00Z') });
        assert.equal(result.moved.length, 1, '只挪 10-01 那天');
        assert.equal(result.moved[0].day, '2026-10-01');
        assert.equal(result.errors.length, 0);

        assert.equal(existsSync(rosterFile(w.root, 'default', '2026-10-01')), false, '热目录里没了');
        assert.equal(existsSync(rosterArchiveFile(w.root, 'default', '2026-10-01')), true, '归档里有');
        assert.ok(rosterArchiveFile(w.root, 'default', '2026-10-01').includes('roster-archive'));
        assert.ok(rosterArchiveFile(w.root, 'default', '2026-10-01').includes('2026-10'), '按年月分桶');

        assert.equal(existsSync(rosterFile(w.root, 'default', '2026-12-06')), true, '今天的还在热目录');
    }
    finally { w.cleanup(); }
});

test('archiveOldRosters：归档对读的人是透明的', () => {
    const w = makeRoot();
    try {
        openBeat(w.root, 'default', { slotKey: '2026-10-01@08:00', slot: '08:00', kind: 'slot', order: ['a'] });
        recordEntry(w.root, 'default', '2026-10-01@08:00', 'a', { status: 'ran' });
        archiveOldRosters({ root: w.root, keepDays: 30, now: new Date('2026-12-06T12:00:00Z') });

        const roster = loadRoster(w.root, 'default', '2026-10-01');
        assert.equal(roster.beats['2026-10-01@08:00'].entries.a.status, 'ran', '挪走之后照样读得到');
    }
    finally { w.cleanup(); }
});

test('archiveOldRosters：幂等——第二次没有可挪的', () => {
    const w = makeRoot();
    try {
        openBeat(w.root, 'default', { slotKey: '2026-10-01@08:00', slot: '08:00', kind: 'slot', order: ['a'] });
        const now = new Date('2026-12-06T12:00:00Z');
        const first = archiveOldRosters({ root: w.root, keepDays: 30, now });
        const second = archiveOldRosters({ root: w.root, keepDays: 30, now });
        assert.equal(first.moved.length, 1);
        assert.equal(second.moved.length, 0);
        assert.equal(second.errors.length, 0);
    }
    finally { w.cleanup(); }
});

test('archiveOldRosters：没有 root / 没有目录都安全', () => {
    assert.deepEqual(archiveOldRosters({ root: undefined }).moved, []);
    const w = makeRoot();
    try {
        assert.deepEqual(archiveOldRosters({ root: w.root }).moved, [], '连 data/roster 都没有');
    }
    finally { w.cleanup(); }
});

// ---------- 死信链路（T2.5） ----------

test('死信链路：补跑用尽 → 落死信 → 视图里当天看得到', () => {
    const w = makeRoot();
    try {
        // 决策层：同一拍失败两次就是死信，不是继续重试
        assert.equal(nextAction({ attempts: 1, turnOpen: true, maxAttempts: 2 }).action, 'retry');
        assert.equal(nextAction({ attempts: 2, turnOpen: true, maxAttempts: 2 }).action, 'dead-letter');

        // 落盘层
        fileDeadLetter(w.root, 'default', {
            day: DAY, slot: '08:00', slotKey: KEY, agent: 'a', name: '甲',
            attempts: 2, error: 'wake-failed', opened: false,
        });
        const all = loadDeadLetters(w.root, 'default');
        assert.equal(all.length, 1);
        assert.equal(all[0].agent, 'a');
        assert.equal(all[0].attempts, 2);
        assert.ok(all[0].at, '死信自带时间戳');

        // 视图层：当天的死信要能出现在 /roster 里
        const view = buildRosterView({ root: w.root, day: DAY, worlds: ['default'] });
        assert.equal(view.worlds.default.deadLetters.length, 1);
        assert.equal(view.worlds.default.deadLetters[0].error, 'wake-failed');
    }
    finally { w.cleanup(); }
});

// ---------- T51：Runtime 死信面板的聚合口径 ----------

test('T51 buildRosterView：deadLettersRecent 只收最近 24h，deadLettersTotal 是累计条数', () => {
    const w = makeRoot();
    try {
        const now = Date.parse('2026-12-15T12:00:00.000Z');
        const iso = (ms) => new Date(ms).toISOString();
        fileDeadLetter(w.root, 'default', { at: iso(now - 60 * 60 * 1000), day: '2026-12-15', slotKey: 'recent-1h', agent: 'a', error: 'fault-injected' });
        fileDeadLetter(w.root, 'default', { at: iso(now - 24 * 60 * 60 * 1000), day: '2026-12-14', slotKey: 'boundary-24h', agent: 'b', error: 'timeout' });
        fileDeadLetter(w.root, 'default', { at: iso(now - 25 * 60 * 60 * 1000), day: '2026-12-14', slotKey: 'old-25h', agent: 'c', error: 'old' });
        fileDeadLetter(w.root, 'default', { at: iso(now + 1), day: '2026-12-15', slotKey: 'future', agent: 'd', error: 'bad-clock' });
        fileDeadLetter(w.root, 'default', { at: iso(now - 2 * 60 * 60 * 1000), day: '2026-12-15', slotKey: 'recent-2h', agent: 'e', error: 'fault-injected' });

        const world = buildRosterView({ root: w.root, day: '2026-12-15', worlds: ['default'], now }).worlds.default;
        assert.equal(world.deadLettersTotal, 5, '累计包括所有记录（含超过 24h 的旧信）');
        assert.deepEqual(world.deadLettersRecent.map((item) => item.slotKey), ['recent-1h', 'boundary-24h', 'recent-2h'],
            '恰好 24h 的边界算最近，超过 24h 与未来时间不算');
        assert.deepEqual(world.deadLetters.map((item) => item.slotKey), ['recent-1h', 'future', 'recent-2h'], '老的 deadLetters 仍是当天口径，不破坏旧调用方');
        assert.deepEqual(world.deadLettersRecent[0], {
            at: iso(now - 60 * 60 * 1000), day: '2026-12-15', slotKey: 'recent-1h', agent: 'a', error: 'fault-injected',
        }, '列表保留完整记录（含 at/agent/slotKey/error）供面板展开');
    }
    finally { w.cleanup(); }
});

test('T51 buildRosterView：没有死信或坏 at 时 recent 为空、total 仍计条数，不抛', () => {
    const w = makeRoot();
    try {
        let world = buildRosterView({ root: w.root, day: DAY, worlds: ['default'], now: Date.parse('2026-12-15T12:00:00Z') }).worlds.default;
        assert.deepEqual(world.deadLettersRecent, []);
        assert.equal(world.deadLettersTotal, 0);
        fileDeadLetter(w.root, 'default', { at: 'not-a-date', day: DAY, agent: 'bad-clock', slotKey: 'x' });
        world = buildRosterView({ root: w.root, day: DAY, worlds: ['default'], now: Date.parse('2026-12-15T12:00:00Z') }).worlds.default;
        assert.deepEqual(world.deadLettersRecent, [], '坏时间不冒充最近 24h');
        assert.equal(world.deadLettersTotal, 1);
        assert.equal(world.deadLetters.length, 1, '当天口径仍能看到它');
    }
    finally { w.cleanup(); }
});
