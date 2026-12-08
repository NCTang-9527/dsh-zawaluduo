/**
 * 检查点模块的单元测试（node:test，零依赖）。
 *
 * 检查点的价值全在「不依赖模型」：事实摘要必须能从磁盘**确定性地**算出来。
 * 所以这里每个断言都对着真文件，而不是 mock。
 *
 * 跑：node --test --test-isolation=none tests/checkpoint.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    activeDays, buildFacts, checkpointDays, checkpointFile, hasCheckpoint,
    readCheckpoint, readDiary, relativeDayWord, renderFacts, renderFactsForAgent,
    shouldCheckpointOnPressure, staleCheckpoints, turnsOfDay, writeCheckpoint,
} from '../plugin/lib/checkpoint.mjs';

const DAY = '2026-12-05';
/** 本地时区：测试要造 `at` 时间戳，得和模块用同一套日历日。 */
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

/** 造一个 `at` 落在 DAY 的记录时间戳。 */
function atOnDay(day, hour = 12) {
    // 用本地时间构造，再转成 UTC ISO——这样 dayOf() 解析回来一定是同一天
    const [y, m, d] = day.split('-').map(Number);
    return new Date(y, m - 1, d, hour, 0, 0).toISOString();
}

function makeWorld() {
    const root = mkdtempSync(join(tmpdir(), 'zawaluduo-ck-'));
    const worldDir = join(root, 'worlds', 'default');
    mkdirSync(join(worldDir, 'homes', 'a', 'diary'), { recursive: true });
    mkdirSync(join(worldDir, 'homes', 'b', 'diary'), { recursive: true });
    mkdirSync(join(worldDir, 'turns'), { recursive: true });
    return { root, worldDir, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

function writeEvents(worldDir, records) {
    writeFileSync(join(worldDir, 'events.jsonl'), records.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
}

function writeLedger(worldDir, records) {
    writeFileSync(join(worldDir, 'ledger.jsonl'), records.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
}

function writeTurn(worldDir, id, turn) {
    writeFileSync(join(worldDir, 'turns', `${id}.json`), JSON.stringify(turn), 'utf8');
}

// ---------- 事实摘要 ----------

test('buildFacts：从事件里数出行动、走动、说话、寄信、挨饿', () => {
    const w = makeWorld();
    try {
        writeEvents(w.worldDir, [
            { at: atOnDay(DAY, 8), kind: 'turn/open', agent: 'a', place: 'home-a', ap: 10, turnKind: 'slot' },
            { at: atOnDay(DAY, 9), kind: 'arrive', agent: 'a', place: 'rice-shop' },
            { at: atOnDay(DAY, 9), kind: 'talk', from: 'a', to: 'b', agent: 'b' },
            { at: atOnDay(DAY, 10), kind: 'letter', from: 'b', to: 'a' },
            { at: atOnDay(DAY, 11), kind: 'hungry', agent: 'b' },
            { at: atOnDay(DAY, 12), kind: 'turn/open', agent: 'b', place: 'home-b', ap: 10, turnKind: 'slot' },
        ]);
        const facts = buildFacts({ worldDir: w.worldDir, day: DAY, agents: ['a', 'b'], timeZone: TZ });
        assert.deepEqual(facts.acted, ['a', 'b'], '开过回合的才算行动过');
        assert.deepEqual(facts.moves, [{ agent: 'a', place: 'rice-shop' }]);
        assert.equal(facts.talks.length, 1);
        assert.equal(facts.letters.length, 1);
        assert.deepEqual(facts.hungry, ['b']);
        assert.equal(facts.factsConfidence, 'from-events');
        assert.deepEqual(facts.agents, ['a', 'b']);
    }
    finally { w.cleanup(); }
});

test('buildFacts：只算当天，别把别的事件混进来', () => {
    const w = makeWorld();
    try {
        writeEvents(w.worldDir, [
            { at: atOnDay('2026-12-04', 9), kind: 'arrive', agent: 'a', place: 'dock' },
            { at: atOnDay(DAY, 9), kind: 'arrive', agent: 'a', place: 'studio' },
        ]);
        const facts = buildFacts({ worldDir: w.worldDir, day: DAY, timeZone: TZ });
        assert.deepEqual(facts.moves, [{ agent: 'a', place: 'studio' }], '前一天的走动不算今天的');
        assert.equal(facts.events, 1);
    }
    finally { w.cleanup(); }
});

test('buildFacts：钱按 kind 分桶，不把零花和消费混成一个数', () => {
    const w = makeWorld();
    try {
        writeLedger(w.worldDir, [
            { at: atOnDay(DAY, 8), kind: 'allowance', agent: 'a', amount: 10, days: 1 },
            { at: atOnDay(DAY, 9), kind: 'buy', agent: 'a', item: 'rice', qty: 2, cost: 10 },
            { at: atOnDay(DAY, 10), kind: 'buy', agent: 'a', item: 'stamp', qty: 1, cost: 2 },
        ]);
        const facts = buildFacts({ worldDir: w.worldDir, day: DAY, timeZone: TZ });
        assert.equal(facts.spent, 12, '两笔 buy 加起来');
        assert.equal(facts.earned, 10, '零花单独算');
        assert.equal(facts.money.buy.count, 2);
        assert.equal(facts.money.allowance.count, 1);
    }
    finally { w.cleanup(); }
});

test('buildFacts：没走完的回合要记下来（重启补写最有用的信息）', () => {
    const w = makeWorld();
    try {
        writeTurn(w.worldDir, 'a', { id: 'a', day: DAY, kind: 'slot', ap: 7, openedAt: atOnDay(DAY, 8) });
        writeTurn(w.worldDir, 'b', {
            id: 'b', day: DAY, kind: 'slot', ap: 3,
            openedAt: atOnDay(DAY, 8), closedAt: atOnDay(DAY, 8), closeReason: 'model',
        });
        const facts = buildFacts({ worldDir: w.worldDir, day: DAY, timeZone: TZ });
        assert.deepEqual(facts.turns.open, ['a'], '没有 closedAt 的就是没收尾');
        assert.equal(facts.turns.total, 2);
        assert.equal(facts.turns.closed, 1);
    }
    finally { w.cleanup(); }
});

test('buildFacts：异常收尾单独列（超时 / 僵尸 / 报错），正常的 end/wait 不算', () => {
    const w = makeWorld();
    try {
        writeEvents(w.worldDir, [
            { at: atOnDay(DAY, 9), kind: 'turn/close', agent: 'a', reason: 'timeout' },
            { at: atOnDay(DAY, 10), kind: 'turn/close', agent: 'b', reason: 'model' },
            { at: atOnDay(DAY, 11), kind: 'turn/close', agent: 'a', reason: 'wait' },
            { at: atOnDay(DAY, 12), kind: 'turn/close', agent: 'b', reason: 'stale' },
        ]);
        const facts = buildFacts({ worldDir: w.worldDir, day: DAY, timeZone: TZ });
        assert.deepEqual(facts.turns.badCloses, [
            { agent: 'a', reason: 'timeout' },
            { agent: 'b', reason: 'stale' },
        ]);
    }
    finally { w.cleanup(); }
});

test('buildFacts：空世界不崩，confidence 标 empty', () => {
    const w = makeWorld();
    try {
        const facts = buildFacts({ worldDir: w.worldDir, day: DAY, timeZone: TZ });
        assert.equal(facts.events, 0);
        assert.deepEqual(facts.acted, []);
        assert.equal(facts.spent, 0);
        assert.equal(facts.factsConfidence, 'empty');
        assert.ok(renderFacts(facts).includes('没有记录'));
    }
    finally { w.cleanup(); }
});

test('turnsOfDay：只取当天开的回合，旧的不算', () => {
    const w = makeWorld();
    try {
        writeTurn(w.worldDir, 'a', { id: 'a', day: '2026-12-04', closedAt: atOnDay('2026-12-04') });
        writeTurn(w.worldDir, 'a2', { id: 'a2', day: DAY });
        const turns = turnsOfDay(w.worldDir, DAY);
        assert.equal(turns.length, 1);
        assert.equal(turns[0].id, 'a2');
    }
    finally { w.cleanup(); }
});

test('buildFacts：只有回合文件、没有 turn/open 事件时，也要算进「行动」', () => {
    // 2026-12-06 端到端实测抓到的真 bug：
    // 调度器**先写好 turns/<id>.json 再叫醒**，引擎 openTurn() 读到已存在的回合就直接返回，
    // 不会再记一条 `turn/open`。只数那条事件的话，摘要会永远说「行动：没有人」。
    const w = makeWorld();
    try {
        writeTurn(w.worldDir, 'a', {
            id: 'a', day: DAY, kind: 'slot', ap: 7, openedAt: atOnDay(DAY, 8), closedAt: atOnDay(DAY, 8),
        });
        writeTurn(w.worldDir, 'b', {
            id: 'b', day: DAY, kind: 'manual', ap: 10, openedAt: atOnDay(DAY, 9),
        });
        // 事件里只有 arrive / turn/close，一条 turn/open 都没有
        writeEvents(w.worldDir, [
            { at: atOnDay(DAY, 9), kind: 'arrive', agent: 'a', place: 'rice-shop' },
            { at: atOnDay(DAY, 9), kind: 'turn/close', agent: 'a', reason: 'model' },
        ]);

        const facts = buildFacts({ worldDir: w.worldDir, day: DAY, timeZone: TZ });
        assert.deepEqual(facts.acted, ['a', 'b'], '回合文件是权威，事件只作补充');
        assert.ok(renderFacts(facts).includes('行动：a、b'), '摘要里要真的写出人名');
    }
    finally { w.cleanup(); }
});

test('buildFacts：纯聊天的 user 回合不算「行动过」', () => {
    const w = makeWorld();
    try {
        writeTurn(w.worldDir, 'a', { id: 'a', day: DAY, kind: 'user', ap: 0, openedAt: atOnDay(DAY, 10) });
        const facts = buildFacts({ worldDir: w.worldDir, day: DAY, timeZone: TZ });
        assert.deepEqual(facts.acted, [], 'user 只是说话，不是过日子');
    }
    finally { w.cleanup(); }
});

test('buildFacts：回合文件被覆盖、只剩 turn/close 事件时仍算行动过', () => {
    const w = makeWorld();
    try {
        // turns/ 里是后来那一拍的 user 回合（覆盖掉了世界回合）
        writeTurn(w.worldDir, 'a', { id: 'a', day: DAY, kind: 'user', ap: 0, openedAt: atOnDay(DAY, 20) });
        writeEvents(w.worldDir, [
            { at: atOnDay(DAY, 8), kind: 'turn/close', agent: 'a', reason: 'model' },
        ]);
        const facts = buildFacts({ worldDir: w.worldDir, day: DAY, timeZone: TZ });
        assert.ok(facts.acted.includes('a'), 'close 事件兜住「文件被覆盖」的情况');
    }
    finally { w.cleanup(); }
});

// ---------- 渲染 ----------

test('renderFacts：短、可读、有金额与异常', () => {
    const w = makeWorld();
    try {
        writeEvents(w.worldDir, [
            { at: atOnDay(DAY, 8), kind: 'turn/open', agent: 'a' },
            { at: atOnDay(DAY, 9), kind: 'arrive', agent: 'a', place: 'rice-shop' },
            { at: atOnDay(DAY, 9), kind: 'turn/close', agent: 'a', reason: 'timeout' },
        ]);
        writeLedger(w.worldDir, [{ at: atOnDay(DAY, 9), kind: 'buy', agent: 'a', item: 'rice', qty: 1, cost: 5 }]);
        const text = renderFacts(buildFacts({ worldDir: w.worldDir, day: DAY, timeZone: TZ }));
        assert.ok(text.includes('行动：a'));
        assert.ok(text.includes('a→rice-shop'));
        assert.ok(text.includes('花 5 元'));
        assert.ok(text.includes('a(timeout)'));
    }
    finally { w.cleanup(); }
});

test('renderFacts：null 不崩', () => {
    assert.equal(renderFacts(null), '');
    assert.equal(renderFacts(undefined), '');
});

// ---------- 落盘 ----------

test('writeCheckpoint：事实与她写的日记分开存', () => {
    const w = makeWorld();
    try {
        const facts = buildFacts({ worldDir: w.worldDir, day: DAY, timeZone: TZ });
        const record = writeCheckpoint(w.worldDir, { day: DAY, facts, diary: '今天我去了粮店。', source: 'summary' });
        assert.equal(record.source, 'summary');
        assert.ok(record.factsText, '渲染好的摘要也留一份，方便直接看');
        assert.equal(record.diary, '今天我去了粮店。');
        assert.ok(existsSync(checkpointFile(w.worldDir, DAY)));
    }
    finally { w.cleanup(); }
});

test('writeCheckpoint：同一天再写一次，保留已写下的日记（重启补写不能把它抹掉）', () => {
    const w = makeWorld();
    try {
        writeCheckpoint(w.worldDir, { day: DAY, facts: { day: DAY }, diary: '她写的原文', source: 'summary' });
        const again = writeCheckpoint(w.worldDir, { day: DAY, facts: { day: DAY, events: 3 }, source: 'resume' });
        assert.equal(again.diary, '她写的原文', 'diary 不该被空值覆盖');
        assert.equal(again.source, 'resume', 'source 记为最后触发的那个');
        assert.equal(again.facts.events, 3, '事实按新算的更新');
        assert.ok(again.createdAt);
    }
    finally { w.cleanup(); }
});

test('writeCheckpoint：新日记能覆盖旧日记（她后来补写了）', () => {
    const w = makeWorld();
    try {
        writeCheckpoint(w.worldDir, { day: DAY, diary: '旧' });
        const next = writeCheckpoint(w.worldDir, { day: DAY, diary: '新补的' });
        assert.equal(next.diary, '新补的');
    }
    finally { w.cleanup(); }
});

test('readCheckpoint / hasCheckpoint / checkpointDays：读写与列表', () => {
    const w = makeWorld();
    try {
        assert.equal(hasCheckpoint(w.worldDir, DAY), false);
        assert.equal(readCheckpoint(w.worldDir, DAY), undefined);

        writeCheckpoint(w.worldDir, { day: '2026-12-04', diary: 'x' });
        writeCheckpoint(w.worldDir, { day: DAY, diary: 'y' });

        assert.equal(hasCheckpoint(w.worldDir, DAY), true);
        assert.equal(readCheckpoint(w.worldDir, DAY).diary, 'y');
        assert.deepEqual(checkpointDays(w.worldDir), ['2026-12-05', '2026-12-04'], '新的在前');
        assert.deepEqual(checkpointDays(w.worldDir, 1), ['2026-12-05']);
    }
    finally { w.cleanup(); }
});

test('readDiary：读她写的那份，没有就 undefined', () => {
    const w = makeWorld();
    try {
        assert.equal(readDiary(w.worldDir, 'a', DAY), undefined);
        writeFileSync(join(w.worldDir, 'homes', 'a', 'diary', `${DAY}.md`), '# 今天\n\n去了粮店。\n', 'utf8');
        assert.match(readDiary(w.worldDir, 'a', DAY), /去了粮店/);
    }
    finally { w.cleanup(); }
});

// ---------- 重启补写 ----------

test('staleCheckpoints：找有活动但没检查点的日子，跳过今天', () => {
    const out = staleCheckpoints({
        daysWithActivity: ['2026-12-01', '2026-12-03', DAY, '2026-12-02'],
        has: (day) => day === '2026-12-03',
        today: DAY,
    });
    assert.deepEqual(out, ['2026-12-02', '2026-12-01'], '新的在前；12-03 已有、今天不补');
});

test('staleCheckpoints：中途停了几天，要补的是停之前那个日子，不是日历昨天', () => {
    // 12-01 跑过，之后一直关机，12-05 才启动
    const out = staleCheckpoints({
        daysWithActivity: ['2026-12-01'],
        has: () => false,
        today: DAY,
    });
    assert.deepEqual(out, ['2026-12-01'], '补的是有活动的最后一天');
});

test('staleCheckpoints：空输入与脏日期安全', () => {
    assert.deepEqual(staleCheckpoints({ daysWithActivity: [], has: () => false, today: DAY }), []);
    assert.deepEqual(staleCheckpoints({ daysWithActivity: ['nope', '', null], has: () => false, today: DAY }), []);
});

test('activeDays：从事件里抽出出现过的日子', () => {
    const w = makeWorld();
    try {
        writeEvents(w.worldDir, [
            { at: atOnDay('2026-12-03', 9), kind: 'arrive', agent: 'a', place: 'dock' },
            { at: atOnDay(DAY, 9), kind: 'arrive', agent: 'a', place: 'studio' },
            { at: atOnDay(DAY, 10), kind: 'arrive', agent: 'b', place: 'dock' },
        ]);
        assert.deepEqual(activeDays(w.worldDir, TZ), ['2026-12-03', '2026-12-05']);
    }
    finally { w.cleanup(); }
});

// ---------- 上下文阈值 ----------

test('shouldCheckpointOnPressure：按窗口比例判，默认 70%', () => {
    assert.equal(shouldCheckpointOnPressure({ pressureTokens: 100_000, contextWindow: 200_000 }), false, '50% 不触发');
    assert.equal(shouldCheckpointOnPressure({ pressureTokens: 140_000, contextWindow: 200_000 }), true, '70% 正好触发');
    assert.equal(shouldCheckpointOnPressure({ pressureTokens: 150_000, contextWindow: 200_000 }), true);
});

test('shouldCheckpointOnPressure：阈值可调', () => {
    assert.equal(shouldCheckpointOnPressure({ pressureTokens: 90_000, contextWindow: 200_000, ratio: 0.4 }), true);
    assert.equal(shouldCheckpointOnPressure({ pressureTokens: 90_000, contextWindow: 200_000, ratio: 0.5 }), false);
});

test('shouldCheckpointOnPressure：非法输入一律不触发', () => {
    assert.equal(shouldCheckpointOnPressure({ pressureTokens: undefined, contextWindow: 200_000 }), false);
    assert.equal(shouldCheckpointOnPressure({ pressureTokens: 100, contextWindow: 0 }), false);
    assert.equal(shouldCheckpointOnPressure({ pressureTokens: 100, contextWindow: 100, ratio: 0 }), false);
    assert.equal(shouldCheckpointOnPressure({ pressureTokens: 100, contextWindow: 100, ratio: 2 }), false);
});

// ---------- T4.3：按人过滤的事实 ----------

const SHARED_FACTS = {
    day: '2026-12-06',
    acted: ['jingjing', 'probeagent'],
    moves: [
        { agent: 'jingjing', place: 'rice-shop' },
        { agent: 'jingjing', place: 'dock' },
        { agent: 'probeagent', place: 'dock' },
    ],
    talks: [
        { from: 'jingjing', to: 'probeagent' },
        { from: 'probeagent', to: 'jingjing' },
        { from: 'probeagent', to: 'third' },
    ],
    letters: [{ from: 'jingjing', to: 'probeagent' }, { from: 'third', to: 'probeagent' }],
    hungry: ['probeagent'],
    saidBy: { jingjing: 2 },
};

test('renderFactsForAgent：只留她自己的，别人的动作一个字都不出现', () => {
    const text = renderFactsForAgent(SHARED_FACTS, 'jingjing', {
        placeName: (id) => (id === 'rice-shop' ? '粮店' : id),
    });
    assert.match(text, /你走到：粮店、dock/);
    assert.match(text, /你跟他们说了话：probeagent（2 次）/);
    assert.match(text, /你收到或寄出了 1 封信/, '只数牵涉她的那封');
    assert.match(text, /城主来找过你：2 次/);
    assert.ok(!text.includes('third'), '跟她无关的人不出现');
    assert.ok(!text.includes('饿过'), '别人饿过不该让她知道');
});

test('renderFactsForAgent：没她的事就是空串（调用方据此跳过）', () => {
    const facts = {
        moves: [{ agent: 'probeagent', place: 'dock' }],
        talks: [], letters: [], hungry: ['probeagent'], saidBy: {},
    };
    assert.equal(renderFactsForAgent(facts, 'jingjing'), '');
});

test('renderFactsForAgent：坏输入不崩', () => {
    assert.equal(renderFactsForAgent(undefined, 'jingjing'), '');
    assert.equal(renderFactsForAgent({}, ''), '');
    assert.equal(renderFactsForAgent({
        moves: null, talks: null, letters: null, hungry: null, saidBy: null,
    }, 'x'), '');
});

test('renderFacts 与 renderFactsForAgent 是两份：世界档案不因为按人过滤而变短', () => {
    const world = renderFacts(SHARED_FACTS);
    assert.match(world, /行动：jingjing、probeagent/);
    assert.match(world, /probeagent→dock/);
});

// ---------- T4.4：失信进事实 ----------

test('renderFacts：失信单独一行', () => {
    const text = renderFacts({
        acted: ['jingjing'],
        brokenPromises: [{ agent: 'jingjing', to: 'probeagent', what: '去码头' }],
    });
    assert.match(text, /失信：1 次（jingjing→probeagent）/);
});

test('renderFactsForAgent：只说她自己的失信', () => {
    const facts = {
        acted: ['jingjing'],
        brokenPromises: [
            { agent: 'jingjing', to: 'probeagent', what: '去码头' },
            { agent: 'probeagent', to: 'jingjing', what: '还书' },
        ],
    };
    const mine = renderFactsForAgent(facts, 'jingjing');
    assert.match(mine, /你答应了没做到：1 次/);
    assert.ok(!renderFactsForAgent({ brokenPromises: [{ agent: 'probeagent', to: 'a' }] }, 'jingjing').includes('做不到'));
});

// ---------- T4.5c：偶遇进检查点 ----------

test('buildFacts：encounter 进事实，只算当天', () => {
    const w = makeWorld();
    try {
        writeEvents(w.worldDir, [
            { at: atOnDay(DAY, 9), kind: 'arrive', agent: 'a', place: 'dock', witnesses: ['b'] },
            { at: atOnDay(DAY, 9), kind: 'encounter', a: 'a', b: 'b', place: 'dock' },
            { at: atOnDay('2026-12-04', 9), kind: 'encounter', a: 'a', b: 'b', place: 'studio' },
        ]);
        const facts = buildFacts({ worldDir: w.worldDir, day: DAY, timeZone: TZ });
        assert.deepEqual(facts.encounters, [{ a: 'a', b: 'b', place: 'dock' }], '前一天的偶遇不算今天的');
    }
    finally { w.cleanup(); }
});

test('renderFactsForAgent：偶遇只说给先在场的人，措辞带日期词，同人同地去重', () => {
    const facts = {
        encounters: [
            { a: 'probeagent', b: 'jingjing', place: 'dock' },
            { a: 'third', b: 'probeagent', place: 'dock' },
            { a: 'probeagent', b: 'jingjing', place: 'dock' },
        ],
    };
    const mine = renderFactsForAgent(facts, 'jingjing', {
        placeName: (id) => (id === 'dock' ? '码头' : id),
        dayWord: '昨天',
    });
    assert.equal(mine, '- 昨天，你在码头时，probeagent 来过');
    assert.ok(!mine.includes('third'), '别人的偶遇不关她的事');
    assert.equal(renderFactsForAgent(facts, 'jingjing', { includeEncounters: false }), '',
        '对话回合不带偶遇（T4.5c 的注入边界）');
    assert.match(renderFactsForAgent(facts, 'probeagent', { placeName: () => '码头' }), /你在码头时，third 来过/);
});

test('renderFactsForAgent：老检查点没有 encounters 也不崩', () => {
    assert.equal(renderFactsForAgent({ moves: [], encounters: null }, 'jingjing'), '');
    assert.equal(renderFactsForAgent({ encounters: [{ a: 'a', b: 'jingjing' }] }, 'jingjing'), '', '没有地点就不编一句');
});

test('relativeDayWord：今天 / 昨天 / 更早 / 坏输入', () => {
    assert.equal(relativeDayWord('2026-12-06', '2026-12-06'), '今天');
    assert.equal(relativeDayWord('2026-12-05', '2026-12-06'), '昨天');
    assert.equal(relativeDayWord('2026-12-01', '2026-12-06'), '2026-12-01');
    assert.equal(relativeDayWord('2026-12-06'), '2026-12-06');
    assert.equal(relativeDayWord(undefined, '2026-12-06'), '');
    assert.equal(relativeDayWord('不是日期', '2026-12-06'), '');
});
