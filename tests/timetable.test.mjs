/**
 * 节拍表的单元测试（node:test，零依赖）。
 *
 * 这个模块只管**决策**：谁上、谁不上、失败了再试几次、这拍还剩多少时间、房租怎么折算。
 * 不碰磁盘、不碰 DSH、不碰模型，所以可以直接断言。`plugin/index.js` 负责把文件读进来、
 * 把结果写回去——那层只能靠真机验，这层必须靠它兜住。
 *
 * 跑：node --test --test-isolation=none tests/timetable.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
    BEAT_CAP_MS, REASON, STATUS,
    addUsage, beatBudgetLeft, beatRan, canManual, clampQuota, clockAllowedWhenOver,
    countManualUses, countRanBeats, hasBeatBudget, isActivated, isOverBudget,
    manualLeft, nextAction, planBeat, plannedBeats, rentFor, slotAgentMeta, tokenGate, tokenUsageOf,
} from '../plugin/lib/timetable.mjs';

// ---------- 激活 ----------

test('激活：显式 true/false 优先，缺字段时看 sessionId', () => {
    assert.equal(isActivated({ activated: false, sessionId: 'session-x' }), false, '显式关掉优先');
    assert.equal(isActivated({ activated: true }), true, '显式开启不要求 sessionId');
    assert.equal(isActivated({ sessionId: 'session-x' }), true, '老数据：有会话就是住进来了');
    assert.equal(isActivated({}), false, '老数据：没会话就是没住进来');
    assert.equal(isActivated({ sessionId: '   ' }), false, '空白 sessionId 不算');
    assert.equal(isActivated(null), false);
    assert.equal(isActivated(undefined), false);
});

// ---------- 排计划 ----------

test('planBeat：未激活的居民不占名额，也不跑', () => {
    const { order, plan } = planBeat({
        agents: [{ id: 'a' }, { id: 'b' }],
        activated: (id) => id === 'a',
    });
    assert.deepEqual(order, ['a', 'b'], '顺序按传进来的来，不重排');
    assert.equal(plan[0].run, true);
    assert.equal(plan[1].run, false);
    assert.equal(plan[1].reason, REASON.NOT_ACTIVATED);
});

test('planBeat：跑过的跳过，failed 的还能再跑', () => {
    const done = new Set(['a']);
    const { plan } = planBeat({ agents: [{ id: 'a' }, { id: 'b' }], done });
    assert.equal(plan[0].reason, REASON.ALREADY_DONE);
    assert.equal(plan[1].run, true, '没跑过的照跑');
});

test('planBeat：越过当日额度时这一拍全员不跑（只在开钟前判）', () => {
    const { plan } = planBeat({ agents: [{ id: 'a' }], overBudget: true });
    assert.equal(plan[0].run, false);
    assert.equal(plan[0].reason, REASON.OVER_BUDGET);
});

test('planBeat：空名单不炸', () => {
    const { order, plan } = planBeat({ agents: [] });
    assert.deepEqual(order, []);
    assert.deepEqual(plan, []);
});

test('planBeat：接受字符串数组', () => {
    const { order, plan } = planBeat({ agents: ['a', 'b'] });
    assert.deepEqual(order, ['a', 'b']);
    assert.equal(plan.length, 2);
});

// ---------- 拍预算 ----------

test('beatBudgetLeft：按开始时间算剩余，封顶 10 分钟', () => {
    const started = new Date('2026-12-05T08:00:00Z').toISOString();
    const tenSecondsIn = Date.parse('2026-12-05T08:00:10Z');
    assert.equal(beatBudgetLeft(started, tenSecondsIn), BEAT_CAP_MS - 10_000);
});

test('beatBudgetLeft：开始时间缺失时当作满额', () => {
    assert.equal(beatBudgetLeft(undefined), BEAT_CAP_MS);
    assert.equal(beatBudgetLeft('not-a-date'), BEAT_CAP_MS);
});

test('beatBudgetLeft：用完就是 0，不会变负', () => {
    const started = new Date('2026-12-05T08:00:00Z').toISOString();
    const wayLater = Date.parse('2026-12-05T09:00:00Z');
    assert.equal(beatBudgetLeft(started, wayLater), 0);
});

test('hasBeatBudget：留不出一次唤醒就不跑了', () => {
    const started = new Date('2026-12-05T08:00:00Z').toISOString();
    // 封顶 10 分钟，还剩 10 秒 → 不够 15 秒，不再开新的
    const at = Date.parse('2026-12-05T08:09:50Z');
    assert.equal(hasBeatBudget(started, at), false);
    // 还剩 30 秒 → 还能开一个
    const early = Date.parse('2026-12-05T08:09:30Z');
    assert.equal(hasBeatBudget(started, early), true);
});

// ---------- 失败与补跑 ----------

test('nextAction：回合还开着 → 补跑，次数用尽 → 死信', () => {
    assert.deepEqual(nextAction({ attempts: 1, turnOpen: true }), { action: 'retry', attempts: 2 });
    assert.deepEqual(nextAction({ attempts: 2, turnOpen: true }), { action: 'dead-letter', attempts: 2 });
});

test('nextAction：回合已关就不能补跑（T1.3 不许重开同一个 slotKey）', () => {
    assert.deepEqual(nextAction({ attempts: 1, turnOpen: false }), { action: 'stop', reason: 'turn-closed' });
});

test('nextAction：maxAttempts 可调，1 表示不补跑', () => {
    assert.deepEqual(nextAction({ attempts: 1, turnOpen: true, maxAttempts: 1 }), { action: 'dead-letter', attempts: 1 });
});

test('nextAction：attempts 缺省按 0 算，不会 NaN 进死信', () => {
    const r = nextAction({ turnOpen: true });
    assert.equal(r.action, 'retry');
    assert.equal(r.attempts, 1);
});

test('nextAction：回合已关优先于次数用尽（先判关没关）', () => {
    // 次数早用尽、回合也关了：应该 stop 而不是 dead-letter——
    // 死信的意思是「补跑过还是没成」，而回合关了根本没机会补跑。
    assert.deepEqual(nextAction({ attempts: 99, turnOpen: false }), { action: 'stop', reason: 'turn-closed' });
});

// ---------- 房租 ----------

test('rentFor：按当日钟数 ÷ 计划钟数折算', () => {
    assert.equal(rentFor({ rentPerDay: 3, ranBeats: 3, plannedBeats: 3 }), 3, '跑满收满');
    assert.equal(rentFor({ rentPerDay: 3, ranBeats: 1, plannedBeats: 3 }), 1, '跑一拍收三分之一');
    assert.equal(rentFor({ rentPerDay: 3, ranBeats: 2, plannedBeats: 3 }), 2);
});

test('rentFor：一拍没跑就不收（今天没开电脑，不该白交一天房租）', () => {
    assert.equal(rentFor({ rentPerDay: 3, ranBeats: 0, plannedBeats: 3 }), 0);
});

test('rentFor：没配节奏 / 没配房租都是 0', () => {
    assert.equal(rentFor({ rentPerDay: 3, ranBeats: 1, plannedBeats: 0 }), 0);
    assert.equal(rentFor({ rentPerDay: 0, ranBeats: 1, plannedBeats: 3 }), 0);
    assert.equal(rentFor({ rentPerDay: undefined, ranBeats: 1, plannedBeats: 3 }), 0);
});

test('rentFor：多跑不乱收（封顶 1 倍）', () => {
    assert.equal(rentFor({ rentPerDay: 3, ranBeats: 5, plannedBeats: 3 }), 3);
});

test('rentFor：保留两位小数', () => {
    assert.equal(rentFor({ rentPerDay: 10, ranBeats: 1, plannedBeats: 3 }), 3.33);
});

// ---------- 跑过几拍 ----------

test('countRanBeats：只数真的开了回合的拍', () => {
    const beats = [
        { entries: { a: { status: STATUS.RAN } } },
        { entries: { a: { status: STATUS.SKIPPED } } },
        { entries: { a: { status: STATUS.FAILED } } },
        { entries: { a: { status: STATUS.SKIPPED, reason: REASON.NOT_ACTIVATED } } },
        { entries: { a: { status: STATUS.DEAD_LETTER } } },
    ];
    assert.equal(countRanBeats(beats), 1);
});

test('countRanBeats：一拍里只要有一个人跑过就算这一拍跑过', () => {
    const beats = [{ entries: { a: { status: STATUS.SKIPPED }, b: { status: STATUS.RAN } } }];
    assert.equal(countRanBeats(beats), 1);
});

test('countRanBeats：空输入安全', () => {
    assert.equal(countRanBeats([]), 0);
    assert.equal(countRanBeats(undefined), 0);
    assert.equal(beatRan(undefined), false);
});

test('plannedBeats：只算合法且去重的钟点', () => {
    assert.equal(plannedBeats(['08:00', '12:30', '19:00']), 3);
    assert.equal(plannedBeats(['08:00', '08:00', '19:00']), 2, '重复只算一个');
    assert.equal(plannedBeats(['08:00', '25:00', 'noon']), 1, '非法值丢掉');
    assert.equal(plannedBeats([]), 0);
    assert.equal(plannedBeats(undefined), 0);
});

// ---------- 额度 ----------

test('isOverBudget：只在开钟前判，达到即超', () => {
    assert.equal(isOverBudget({ spendYuan: 0.5, dailyBudget: 1 }), false);
    assert.equal(isOverBudget({ spendYuan: 1, dailyBudget: 1 }), true);
    assert.equal(isOverBudget({ spendYuan: 2, dailyBudget: 1 }), true);
});

test('isOverBudget：没配额度就永不超', () => {
    assert.equal(isOverBudget({ spendYuan: 999, dailyBudget: undefined }), false);
    assert.equal(isOverBudget({ spendYuan: 999, dailyBudget: 0 }), false);
});

// ---------- 城主小钟（T2.6） ----------

test('clampQuota：默认 3，上限 3，非法值回落默认', () => {
    assert.equal(clampQuota(undefined), 3);
    assert.equal(clampQuota(0), 0, '0 是合法值：允许关掉小钟');
    assert.equal(clampQuota(2), 2);
    assert.equal(clampQuota(99), 3, '再多就不叫「小钟」了');
    assert.equal(clampQuota(-1), 3, '负数回落默认');
    assert.equal(clampQuota('abc'), 3);
    assert.equal(clampQuota(2.7), 2, '取整');
});

test('manualLeft / canManual：按已用次数递减，用完就不能点', () => {
    assert.equal(manualLeft(0, 3), 3);
    assert.equal(manualLeft(2, 3), 1);
    assert.equal(manualLeft(3, 3), 0);
    assert.equal(manualLeft(9, 3), 0, '不会变负');
    assert.equal(canManual(2, 3), true);
    assert.equal(canManual(3, 3), false);
});

test('manualLeft：used 缺省或非法当 0', () => {
    assert.equal(manualLeft(undefined, 3), 3);
    assert.equal(manualLeft(NaN, 3), 3);
    assert.equal(manualLeft(-5, 3), 3);
});

test('manualLeft：配额 0 表示关掉小钟', () => {
    assert.equal(canManual(0, 0), false);
});

test('countManualUses：只数 kind=manual 的拍，按拍不按人', () => {
    const beats = [
        { kind: 'manual', entries: { a: { status: STATUS.RAN } } },
        { kind: 'manual', entries: { a: { status: STATUS.RAN }, b: { status: STATUS.RAN } } },
        { kind: 'slot', entries: { a: { status: STATUS.RAN } } },
        { kind: 'summary', entries: { a: { status: STATUS.RAN } } },
        { entries: {} },
    ];
    assert.equal(countManualUses(beats), 2, '两拍小钟，即便第二拍里有两个人也只算一次');
});

test('countManualUses：空输入安全', () => {
    assert.equal(countManualUses([]), 0);
    assert.equal(countManualUses(undefined), 0);
});

// ---------- Token 阈值（T2.7） ----------

test('tokenUsageOf：三个计数互不重叠，总量是三者之和', () => {
    const used = tokenUsageOf({ inputTokens: 100, cacheReadTokens: 900, outputTokens: 50 });
    assert.equal(used.input, 100);
    assert.equal(used.cacheRead, 900);
    assert.equal(used.output, 50);
    assert.equal(used.total, 1050, '缓存命中的输入也要算进去，漏了就低估');
});

test('tokenUsageOf：reasoningTokens 不重复加（它已包含在 outputTokens 里）', () => {
    const used = tokenUsageOf({ inputTokens: 10, outputTokens: 100, reasoningTokens: 80 });
    assert.equal(used.total, 110, '再加一次 80 就重复计费了');
});

test('tokenUsageOf：缺字段 / 负数 / 非数字一律当 0', () => {
    assert.equal(tokenUsageOf({}).total, 0);
    assert.equal(tokenUsageOf(null).total, 0);
    assert.equal(tokenUsageOf({ inputTokens: -5, outputTokens: 'abc' }).total, 0);
});

test('addUsage：世界账和居民账一起加，互不影响', () => {
    let ledger = { world: { total: 0 }, residents: {} };
    ledger = addUsage(ledger, { inputTokens: 100, outputTokens: 50 }, 'a');
    ledger = addUsage(ledger, { inputTokens: 200, outputTokens: 100 }, 'b');
    ledger = addUsage(ledger, { inputTokens: 10, outputTokens: 5 }, 'a');

    assert.equal(ledger.world.total, 465, '150 + 300 + 15');
    assert.equal(ledger.residents.a.total, 165);
    assert.equal(ledger.residents.b.total, 300);
});

test('addUsage：不传 agent 时只记世界账', () => {
    const ledger = addUsage({ world: { total: 0 }, residents: {} }, { inputTokens: 100 }, undefined);
    assert.equal(ledger.world.total, 100);
    assert.deepEqual(ledger.residents, {});
});

test('addUsage：空账本也能开始记，不崩', () => {
    const ledger = addUsage(undefined, { inputTokens: 7 }, 'a');
    assert.equal(ledger.world.total, 7);
    assert.equal(ledger.residents.a.total, 7);
});

test('tokenGate：世界总额超了就不跑（先判世界）', () => {
    assert.deepEqual(
        tokenGate({ worldTotal: 2_000_000, worldLimit: 2_000_000 }),
        { run: false, reason: 'world-token-limit', scope: 'world' },
    );
    assert.equal(tokenGate({ worldTotal: 1_999_999, worldLimit: 2_000_000 }).run, true);
});

test('tokenGate：单居民超了也不跑', () => {
    assert.deepEqual(
        tokenGate({ worldTotal: 100, agentTotal: 800_000, agentLimit: 800_000 }),
        { run: false, reason: 'agent-token-limit', scope: 'agent' },
    );
});

test('tokenGate：世界总额优先于单居民（两个都超时报世界）', () => {
    assert.equal(
        tokenGate({ worldTotal: 2_000_000, worldLimit: 2_000_000, agentTotal: 800_000, agentLimit: 800_000 }).scope,
        'world',
    );
});

test('tokenGate：不配上限就是不限', () => {
    assert.equal(tokenGate({ worldTotal: 99_999_999 }).run, true);
    assert.equal(tokenGate({ worldTotal: 99_999_999, worldLimit: 0 }).run, true, '0 视为不配');
    assert.equal(tokenGate({ agentTotal: 99_999_999, agentLimit: undefined }).run, true);
});

test('tokenGate：非法数字不误伤', () => {
    assert.equal(tokenGate({ worldTotal: NaN, worldLimit: 100 }).run, true);
    assert.equal(tokenGate({ worldTotal: 100, worldLimit: 'abc' }).run, true);
});

test('clockAllowedWhenOver：超了 token 也要留日结钟', () => {
    assert.deepEqual(clockAllowedWhenOver({ kind: 'summary', overToken: true }), {
        allow: true, note: 'over-token-summary-only',
    });
    assert.deepEqual(clockAllowedWhenOver({ kind: 'slot', overToken: true }), {
        allow: false, reason: 'over-token-limit',
    });
    assert.deepEqual(clockAllowedWhenOver({ kind: 'manual', overToken: true }), {
        allow: false, reason: 'over-token-limit',
    });
});

test('clockAllowedWhenOver：没超就都放行', () => {
    for (const kind of ['slot', 'summary', 'manual'])
        assert.deepEqual(clockAllowedWhenOver({ kind, overToken: false }), { allow: true });
});

test('slotAgentMeta：开拍时把居民 id 字符串传给 layoutHomeFile（不是 agent 对象），缺 meta 回空对象', () => {
    const calls = [];
    const layoutHomeFile = (...args) => { calls.push(args); if (typeof args[2] !== 'string') throw new TypeError('agent id must be string'); return `/root/w1/${args[2]}/agent.json`; };
    const item = { agent: 'alice', name: '阿狸' };
    const meta = slotAgentMeta({ root: '/root', world: 'w1', item, layoutHomeFile, readJsonSafe: () => ({ id: 'alice', name: '阿狸' }) });
    assert.deepEqual(calls, [['/root', 'w1', 'alice', 'agent.json']]);
    assert.deepEqual(meta, { id: 'alice', name: '阿狸' });
    assert.deepEqual(slotAgentMeta({ root: '/root', world: 'w1', item, layoutHomeFile, readJsonSafe: () => undefined }), {});
    assert.throws(() => slotAgentMeta({ root: '/root', world: 'w1', item: { agent: item }, layoutHomeFile, readJsonSafe: () => ({}) }), /agent id must be string/);
});
