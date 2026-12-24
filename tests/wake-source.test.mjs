/**
 * 回合提示词的来源（Chat 美化）纯逻辑 + 接线契约。
 * 自动回合用 source.kind='schedule' → DSH Chat 画默认收起的「自动化任务」通知行，
 * 不再画成几千字的 user 气泡；内容（content）一个字不变。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { WAKE_SOURCE_SUMMARY_MAX, userTurnContextSource, wakeSourceFor } from '../plugin/lib/wake-source.mjs';

test('wakeSourceFor：slot/summary/chronicle → schedule；manual → 单独的 zawaluduo-manual；user 不变', () => {
    for (const kind of ['slot', 'summary', 'chronicle']) {
        const src = wakeSourceFor(kind, '鲸鲸 · 08:00');
        assert.equal(src.kind, 'schedule');
        assert.equal(src.form, 'notice');
        assert.equal(src.summary, '鲸鲸 · 08:00');
    }
    assert.equal(wakeSourceFor('manual', '手动小钟').kind, 'zawaluduo-manual');
    assert.equal(wakeSourceFor('user'), undefined);
    assert.equal(wakeSourceFor(undefined), undefined);
    assert.equal(wakeSourceFor('something-else'), undefined);
});

test('wakeSourceFor：summary 单行化并截到 120 字；没摘要就不带 form', () => {
    const long = `  ${'字'.repeat(WAKE_SOURCE_SUMMARY_MAX + 30)}\n换行  `;
    const src = wakeSourceFor('slot', long);
    assert.equal(src.summary.length, WAKE_SOURCE_SUMMARY_MAX);
    assert.ok(!src.summary.includes('\n'));
    assert.deepEqual(wakeSourceFor('slot'), { kind: 'schedule' });
    assert.deepEqual(wakeSourceFor('schedule'), { kind: 'schedule' }, '同名 schedule 也合法');
});

test('接线契约：makeUserMessage 接 source；wakeAgent 把它传给 agent.followup；自动回合都传 schedule', () => {
    const host = readFileSync(join(import.meta.dirname, '..', 'plugin', 'index.js'), 'utf8');
    assert.ok(host.includes('function makeUserMessage(text, source) {'), 'makeUserMessage 要收 source');
    assert.ok(host.includes("source: source && typeof source === 'object' && typeof source.kind === 'string' ? source : { kind: 'user' }"));
    assert.ok(host.includes('async function wakeAgent(ctx, sessionId, text, waitMs = 8000, kind, source, humanText) {'));
    assert.ok(host.includes('agent.followup(makeUserMessage(text, source));'));
    assert.ok(host.includes("wakeSourceFor('summary'"));
    assert.ok(host.includes("wakeSourceFor('chronicle'"));
    assert.ok(host.includes("wakeSourceFor(isManual ? 'manual' : 'slot'"));
    assert.ok(host.includes("wakeAgent(ctx, session.id, text, 0, isManual ? 'manual' : 'slot', source)"));
    // 真人说的 /agent-say / IM 来信：原文仍是 user source（小气泡），上下文拆成注入了。
    assert.ok(host.includes('userTurnContextSource(text), text'));
    assert.ok(host.includes('agent.inject(makeUserMessage(text, source));'));
    assert.ok(host.includes('agent.followup(makeUserMessage(humanText));'));
});

test('userTurnContextSource：非 user 的上下文来源 + notice 摘要，不超 120 字', () => {
    const src = userTurnContextSource('你好，你认识我吗');
    assert.equal(src.kind, 'zawaluduo-context');
    assert.equal(src.form, 'notice');
    assert.equal(src.summary, '城主来信：你好，你认识我吗');
    const one = userTurnContextSource('  第一行\n第二行  ');
    assert.equal(one.summary, '城主来信：第一行 第二行');
    assert.ok(userTurnContextSource('字'.repeat(500)).summary.length <= WAKE_SOURCE_SUMMARY_MAX);
});

test('接线契约：userTurnPrompt 返回 {context, human}；runUserTurn 把 human 原文当 detail.prompt（IM 找本轮用）', () => {
    const host = readFileSync(join(import.meta.dirname, '..', 'plugin', 'index.js'), 'utf8');
    assert.ok(host.includes('return { context: lines.join(\'\\n\'), human: text };'));
    assert.ok(host.includes('const contextText = [memoryBlock, prompt.context]'));
    assert.ok(host.includes('detail = { sessionId: session.id, beforeSeq, prompt: text, context: contextText };'));
});

test('接线契约：轮换后的新会话显式起名（因为自动回合不再是 user，不会触发 session-title 自动取名）', () => {
    const host = readFileSync(join(import.meta.dirname, '..', 'plugin', 'index.js'), 'utf8');
    assert.ok(host.includes("ctx.get?.('sessionTitle')"));
    assert.ok(host.includes('title.rename(liveSession, `${item.name || item.id} · ${String(day).slice(5)}`)'));
});

test('主人说话只是「送信」的世界观：提示词不再要求回信/书信格式', () => {
    const host = readFileSync(join(import.meta.dirname, '..', 'plugin', 'index.js'), 'utf8');
    const start = host.indexOf('function userTurnPrompt(');
    const end = host.indexOf('return { context: lines.join', start);
    assert.ok(start > 0 && end > start, '要能定位 userTurnPrompt 的函数体');
    const fn = host.slice(start, end);
    for (const word of ['回信', '写信', '一封信', '信上写', '寄来的信'])
        assert.ok(!fn.includes(word), `userTurnPrompt 里不该再出现「${word}」（语音/书信格式的要求）`);
    assert.ok(fn.includes('不用写成信、不用书信格式'), '要明确告诉模型：不用写成信、不用书信格式');
    assert.ok(fn.includes('像平常说话那样'));
    // 原有约束不能丢：仍叫城主/主人，这一轮仍不能动世界
    assert.ok(fn.includes('城主') && fn.includes('主人'));
    assert.ok(fn.includes('这一轮只回话'));
    assert.ok(fn.includes('不能出门'));
});

test('回话不是报流水：userTurnPrompt 不再塞账本/当天记录/上一轮摘要，并明确「聊天不是交报告」', () => {
    const host = readFileSync(join(import.meta.dirname, '..', 'plugin', 'index.js'), 'utf8');
    const start = host.indexOf('function userTurnPrompt(');
    const end = host.indexOf('return { context: lines.join', start);
    assert.ok(start > 0 && end > start);
    const fn = host.slice(start, end);
    for (const banned of ['ledgerBriefForAgent', 'dayFactsBlock', 'previousTurnBlock', '你的账本（只含你自己的流水）'])
        assert.ok(!fn.includes(banned), `userTurnPrompt 里不该再出现 ${banned}（2026-12-24 去流水）`);
    assert.ok(fn.includes('回话是聊天，不是交报告'), '要明确告诉她回话是聊天不是交报告');
    assert.ok(fn.includes('你身上：米'), '保留一句简短状态，方便回答「我还有多少钱」这类问题');
});
