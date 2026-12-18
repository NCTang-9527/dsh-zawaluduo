/**
 * 会话归档选择的单测（T08 / D-46）。
 *
 * 用假会话列表验四条硬规则：只碰居民工作区、排除当前与上一个、按天数和条数截断。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { archiveReportName, selectArchivable } from '../plugin/lib/session-archive.mjs';

const NOW = Date.parse('2026-12-12T00:20:00Z');
const DAY = 86_400_000;

/** 假的 homeOf：只认 /srv/world/worlds/<w>/homes/<a>/workspace 形状。 */
function homeOf(cwd) {
    const m = /\/worlds\/([\w.-]+)\/homes\/([\w.-]+)\/workspace/.exec(cwd);
    return m ? { world: m[1], agent: m[2] } : undefined;
}

function session(id, agent, daysAgo, extra = {}) {
    return {
        id,
        header: { cwd: `/srv/world/worlds/default/homes/${agent}/workspace` },
        updatedAt: new Date(NOW - daysAgo * DAY).toISOString(),
        ...extra,
    };
}

test('只归档居民工作区下的会话，宿主聊天一条不动', () => {
    const sessions = [
        session('s-old', 'jingjing', 40),
        { id: 'host-1', header: { cwd: 'C:/Users/me/projects' }, updatedAt: new Date(NOW - 400 * DAY).toISOString() },
        { id: 'no-cwd', header: {}, updatedAt: new Date(NOW - 400 * DAY).toISOString() },
    ];
    const picked = selectArchivable({ sessions, homeOf, now: NOW });
    assert.deepEqual(picked.map((p) => p.id), ['s-old']);
});

test('排除当前会话与 previousSessionId', () => {
    const sessions = [session('cur', 'a', 40), session('prev', 'a', 41), session('old', 'a', 42)];
    const picked = selectArchivable({ sessions, homeOf, now: NOW, exclude: new Set(['cur', 'prev']) });
    assert.deepEqual(picked.map((p) => p.id), ['old']);
});

test('只归档超过 keepDays 的；读不出时间的不动', () => {
    const sessions = [
        session('fresh', 'a', 29),
        session('edge', 'a', 31),
        { id: 'no-time', header: { cwd: '/srv/world/worlds/default/homes/a/workspace' } },
    ];
    const picked = selectArchivable({ sessions, homeOf, now: NOW, keepDays: 30 });
    assert.deepEqual(picked.map((p) => p.id), ['edge']);
});

test('最老的先归档，并按 limit 截断', () => {
    const sessions = [session('mid', 'a', 40), session('oldest', 'a', 90), session('newer', 'a', 35)];
    const picked = selectArchivable({ sessions, homeOf, now: NOW, limit: 2 });
    assert.deepEqual(picked.map((p) => p.id), ['oldest', 'mid']);
});

test('keepDays / limit 的默认值能挡住空输入', () => {
    assert.deepEqual(selectArchivable({ sessions: [], homeOf, now: NOW }), []);
    assert.deepEqual(selectArchivable({ now: NOW }), []);
});

test('归档报告按月命名', () => {
    assert.equal(archiveReportName(Date.parse('2026-01-05T00:00:00Z')), '2026-01.json');
    assert.equal(archiveReportName(Date.parse('2026-12-31T00:00:00Z')), '2026-12.json');
});

test('DSH 0.3.0 的 Session 摘要：sessionId + 扁平 cwd + 数字 updatedAt 也能归档', () => {
    // sessionController.list() 在 0.3.0 变成 async、返回 { items }；条目里没有 header：
    // { sessionId, cwd, updatedAt: epoch 毫秒, running, ... }
    const sessions = [
        { sessionId: 's-030-old', cwd: '/srv/world/worlds/default/homes/a/workspace', updatedAt: NOW - 40 * DAY },
        { sessionId: 's-030-fresh', cwd: '/srv/world/worlds/default/homes/a/workspace', updatedAt: NOW - 1 * DAY },
        { sessionId: 's-030-host', cwd: 'C:/Users/me/projects', updatedAt: NOW - 400 * DAY },
    ];
    const picked = selectArchivable({ sessions, homeOf, now: NOW });
    assert.deepEqual(picked.map((p) => p.id), ['s-030-old']);
    assert.equal(picked[0].lastActivityAt, NOW - 40 * DAY);
});
