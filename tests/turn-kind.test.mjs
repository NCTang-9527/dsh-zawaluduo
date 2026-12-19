/**
 * 回合类型标记 T06 / T70 的纯逻辑 + 接线契约。
 *
 * 之前两个缺口：runUserTurn 没传 kind='user'（user 回合的工具裁剪从未生效）；
 * wakeAgent 写入的 __dshZawaluduoTurnKind 也从来没清过（日结的窄表会留给下一轮）。
 * 这组测试不依赖 DSH：直接用假 store 测 Map 的读写清，再用源码契约钉住接线。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { bindTurnKind, clearTurnKind, currentTurnKind, TURN_KIND_KEY, turnKindMap } from '../plugin/lib/turn-kind.mjs';

test('turnKindMap：没有就建 Map，已有 Map 复用；奇怪的旧值不覆盖也不抛', () => {
    const store = {};
    const map = turnKindMap(store);
    assert.ok(map instanceof Map);
    assert.equal(store[TURN_KIND_KEY], map);
    assert.equal(turnKindMap(store), map);
    const weird = { get: 'not-a-map' };
    const weirdStore = { [TURN_KIND_KEY]: weird };
    assert.equal(turnKindMap(weirdStore), undefined);
    assert.equal(weirdStore[TURN_KIND_KEY], weird, '奇怪的旧值不覆盖');
});

test('bindTurnKind → currentTurnKind → clearTurnKind：按 sessionId / agent.id 两个键写、读、清', () => {
    const store = {};
    assert.equal(bindTurnKind('summary', ['sess-1', 'sess-1'], store), true);
    assert.equal(currentTurnKind('sess-1', store), 'summary');
    assert.equal(turnKindMap(store).size, 1, '重复 id 只留一个键');
    assert.equal(bindTurnKind('user', ['sess-2'], store), true);
    assert.equal(currentTurnKind('sess-2', store), 'user');
    assert.equal(clearTurnKind(['sess-1'], store), true);
    assert.equal(currentTurnKind('sess-1', store), undefined);
    assert.equal(currentTurnKind('sess-2', store), 'user', '清一个不影响另一个');
    assert.equal(clearTurnKind(['sess-1'], store), false, '已经清了再清返回 false');
    assert.equal(clearTurnKind(['sess-2'], store), true);
    assert.equal(turnKindMap(store).size, 0);
});

test('bindTurnKind：空 kind / 无 id 不写；非字符串条目不算数；currentTurnKind 永远返回字符串或 undefined', () => {
    const store = {};
    assert.equal(bindTurnKind('', ['x'], store), false);
    assert.equal(bindTurnKind('summary', [], store), false);
    assert.equal(bindTurnKind('summary', [null, '', 42], store), false);
    assert.equal(turnKindMap(store).size, 0);
    turnKindMap(store).set('x', 123);
    assert.equal(currentTurnKind('x', store), undefined);
    assert.equal(currentTurnKind('missing', store), undefined);
    assert.equal(currentTurnKind(undefined, store), undefined);
});

test('接线契约：wakeAgent 用 helper 写标记；turn/end、error、agent/disposed、没发出去的 wake 都清', () => {
    const host = readFileSync(join(import.meta.dirname, '..', 'plugin', 'index.js'), 'utf8');
    assert.ok(host.includes("import { bindTurnKind, clearTurnKind } from './lib/turn-kind.mjs';"));
    assert.ok(host.includes('bindTurnKind(kind, [sessionId, agent && agent.id]);'));
    assert.ok(!host.includes('globalThis.__dshZawaluduoTurnKind = map'), '不再直接写全局 map');
    assert.ok(host.includes('clearTurnKind([id]);'), 'turn/end / error 的 session/event 清理');
    assert.ok(host.includes('clearTurnKind([payload && payload.agent && payload.agent.id]);'), 'agent/disposed 清理');
    assert.match(host, /if \(via !== 'followup'\)\s+clearTurnKind\(\[sessionId\]\);/, '没发出去的 wake 也要清');
});

test('接线契约：runUserTurn 必须传 kind=user（否则 TURN_PROFILES.user 从没生效）', () => {
    const host = readFileSync(join(import.meta.dirname, '..', 'plugin', 'index.js'), 'utf8');
    assert.ok(host.includes("wakeAgent(ctx, session.id, contextText, options.waitMs ?? 0, 'user', userTurnContextSource(text), text)"));
    assert.ok(!host.includes('contextText, options.waitMs ?? 0, undefined, userTurnContextSource(text)'));
    // other kinds still passed: slot/manual, summary, chronicle, manual routes
    assert.ok(host.includes("wakeAgent(ctx, session.id, text, 0, isManual ? 'manual' : 'slot', source)"));
    assert.ok(host.includes("wakeAgent(ctx, status.id, text, 0, 'summary'"));
});

test('联动：日结 summary 绑定 → 本轮结束清掉 → 下一轮 null 时放行全量（allowsInTurn 的回退语义）', async () => {
    const { allowsInTurn } = await import('../agent/isolation.mjs');
    const store = {};
    bindTurnKind('summary', ['sess-9'], store);
    assert.equal(allowsInTurn('world', currentTurnKind('sess-9', store)), false);
    clearTurnKind(['sess-9'], store);
    assert.equal(allowsInTurn('world', currentTurnKind('sess-9', store)), true);
    bindTurnKind('user', ['sess-9'], store);
    assert.equal(allowsInTurn('world', currentTurnKind('sess-9', store)), false);
    assert.equal(allowsInTurn('read_file', currentTurnKind('sess-9', store)), true);
});
