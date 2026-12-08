/**
 * 承诺与失信的单元测试（node:test，零依赖，用临时目录）。
 *
 * 这一层最贵的错误是**假失信**——她明明做了却被记成没做，或者抽错了话。
 * 所以测试重点不是 CRUD，而是三个判定：
 *   - `due` 的三种写法（today / tomorrow / 绝对日期）与**非法值拒绝**；
 *   - **当天不算过期**（`<` 不是 `<=`）；
 *   - **只记一次**（broken 之后不再扫）。
 *
 * 跑：node --test --test-isolation=none tests/promises.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    MAX_OPEN_PROMISES, MAX_WHAT_CHARS, PROMPT_PROMISE_LIMIT,
    addPromise, closePromise, commitmentsFile, hintShownOn, markHintShown,
    openPromiseCount, openPromises, readPromises, renderDailyPromiseHint,
    renderPromisesForPrompt, resolveDue, sweepPromises,
} from '../gateway/promises.mjs';

const TODAY = '2026-12-06';

function makeHome() {
    const home = mkdtempSync(join(tmpdir(), 'zawaluduo-promise-'));
    return { home, cleanup: () => rmSync(home, { recursive: true, force: true }) };
}

// ---------- due 解析 ----------

test('resolveDue：today / tomorrow / 绝对日期', () => {
    assert.equal(resolveDue('today', TODAY), '2026-12-06');
    assert.equal(resolveDue('tomorrow', TODAY), '2026-12-07');
    assert.equal(resolveDue('2026-12-20', TODAY), '2026-12-20');
});

test('resolveDue：空 = 不过期', () => {
    assert.equal(resolveDue(undefined, TODAY), undefined);
    assert.equal(resolveDue('', TODAY), undefined);
    assert.equal(resolveDue('   ', TODAY), undefined);
});

test('resolveDue：非法日期一律拒绝（形状对不等于日期对）', () => {
    for (const bad of ['2026-13-99', '2026-12-32', '明天', 'next week', '20261206'])
        assert.equal(resolveDue(bad, TODAY), undefined, bad);
});

// ---------- 记一条 ----------

test('addPromise：落盘、编号递增、状态 open', () => {
    const w = makeHome();
    try {
        const first = addPromise(w.home, { to: 'probeagent', what: '去码头', due: 'tomorrow', today: TODAY });
        assert.equal(first.ok, true);
        assert.equal(first.item.id, 'p1');
        assert.equal(first.item.due, '2026-12-07');
        assert.equal(first.item.status, 'open');
        assert.equal(existsSync(commitmentsFile(w.home)), true);

        const second = addPromise(w.home, { to: 'probeagent', what: '修屋顶', today: TODAY });
        assert.equal(second.item.id, 'p2');
        assert.equal('due' in second.item, false, '不过期就不写 due');
        assert.equal(readPromises(w.home).items.length, 2);
    }
    finally { w.cleanup(); }
});

test('addPromise：同一个 (to, what, due) 不重复记', () => {
    const w = makeHome();
    try {
        const a = addPromise(w.home, { to: 'probeagent', what: '去码头', due: 'today', today: TODAY });
        const b = addPromise(w.home, { to: 'probeagent', what: '去码头', due: 'today', today: TODAY });
        assert.equal(b.duplicate, true);
        assert.equal(b.item.id, a.item.id);
        assert.equal(readPromises(w.home).items.length, 1);
    }
    finally { w.cleanup(); }
});

test('addPromise：缺目标、缺内容、坏 due 都拒绝', () => {
    const w = makeHome();
    try {
        assert.equal(addPromise(w.home, { what: '去码头', today: TODAY }).error, 'NO_TARGET');
        assert.equal(addPromise(w.home, { to: 'probeagent', today: TODAY }).error, 'NO_WHAT');
        assert.equal(addPromise(w.home, { to: 'probeagent', what: '去码头', due: '明天', today: TODAY }).error, 'BAD_DUE');
        assert.equal(existsSync(commitmentsFile(w.home)), false, '被拒的不该建文件');
    }
    finally { w.cleanup(); }
});

test('addPromise：内容截断、换行压成空格', () => {
    const w = makeHome();
    try {
        const long = '啊'.repeat(MAX_WHAT_CHARS + 20);
        const result = addPromise(w.home, { to: 'probeagent', what: `${long}\n第二行`, today: TODAY });
        assert.equal(result.item.what.length, MAX_WHAT_CHARS);
        assert.ok(!result.item.what.includes('\n'));
    }
    finally { w.cleanup(); }
});

test('addPromise：未了结超过上限就 TOO_MANY', () => {
    const w = makeHome();
    try {
        for (let i = 0; i < MAX_OPEN_PROMISES; i += 1)
            assert.equal(addPromise(w.home, { to: 'probeagent', what: `第 ${i} 件`, today: TODAY }).ok, true);
        const overflow = addPromise(w.home, { to: 'probeagent', what: '第 99 件', today: TODAY });
        assert.equal(overflow.error, 'TOO_MANY');
        // 了结一条之后又能记
        const first = readPromises(w.home).items[0];
        closePromise(w.home, { id: first.id });
        assert.equal(addPromise(w.home, { to: 'probeagent', what: '第 99 件', today: TODAY }).ok, true);
    }
    finally { w.cleanup(); }
});

// ---------- 了结 ----------

test('closePromise：标 done，重复调用不再改', () => {
    const w = makeHome();
    try {
        const { item } = addPromise(w.home, { to: 'probeagent', what: '去码头', today: TODAY });
        const done = closePromise(w.home, { id: item.id, now: '2026-12-06T10:00:00.000Z' });
        assert.equal(done.item.status, 'done');
        assert.equal(done.item.doneAt, '2026-12-06T10:00:00.000Z');
        const again = closePromise(w.home, { id: item.id, now: '2026-12-07T10:00:00.000Z' });
        assert.equal(again.item.doneAt, '2026-12-06T10:00:00.000Z', '已经了结的不改');
    }
    finally { w.cleanup(); }
});

test('closePromise：没有 id、id 不存在都报错', () => {
    const w = makeHome();
    try {
        assert.equal(closePromise(w.home, {}).error, 'NO_ID');
        assert.equal(closePromise(w.home, { id: 'p9' }).error, 'NO_SUCH_PROMISE');
    }
    finally { w.cleanup(); }
});

// ---------- 到期 ----------

test('sweepPromises：当天不算过期，过了才算', () => {
    const w = makeHome();
    try {
        addPromise(w.home, { to: 'probeagent', what: '今天的事', due: 'today', today: TODAY });
        addPromise(w.home, { to: 'probeagent', what: '明天的事', due: 'tomorrow', today: TODAY });
        assert.deepEqual(sweepPromises(w.home, { today: TODAY }), [], '当天/未来都不算');
        const broken = sweepPromises(w.home, { today: '2026-12-07' });
        assert.equal(broken.length, 1, '「今天」那条到 12-07 才算过期');
        assert.equal(broken[0].what, '今天的事');
        assert.equal(broken[0].status, 'broken');
    }
    finally { w.cleanup(); }
});

test('sweepPromises：只记一次，第二天不再重复记', () => {
    const w = makeHome();
    try {
        addPromise(w.home, { to: 'probeagent', what: '去码头', due: 'today', today: TODAY });
        assert.equal(sweepPromises(w.home, { today: '2026-12-07' }).length, 1);
        assert.equal(sweepPromises(w.home, { today: '2026-12-08' }).length, 0);
    }
    finally { w.cleanup(); }
});

test('sweepPromises：没有 due 的永远不过期', () => {
    const w = makeHome();
    try {
        addPromise(w.home, { to: 'probeagent', what: '有空再说', today: TODAY });
        assert.deepEqual(sweepPromises(w.home, { today: '2027-01-01' }), []);
    }
    finally { w.cleanup(); }
});

test('sweepPromises：坏 today 不动任何东西', () => {
    const w = makeHome();
    try {
        addPromise(w.home, { to: 'probeagent', what: '去码头', due: 'today', today: TODAY });
        assert.deepEqual(sweepPromises(w.home, { today: '明天' }), []);
        assert.deepEqual(sweepPromises(w.home, {}), []);
    }
    finally { w.cleanup(); }
});

// ---------- 给提示词 ----------

test('renderPromisesForPrompt：三条以内，逾期/今天到期要有标记', () => {
    const items = [
        { to: 'probeagent', what: '去码头', due: TODAY },
        { to: 'probeagent', what: '修屋顶', due: '2026-12-07' },
        { to: 'third', what: '还书', due: '2026-12-01' },
        { to: 'third', what: '第四件' },
    ];
    const text = renderPromisesForPrompt(items, { today: TODAY });
    assert.match(text, /^【你答应了什么】/);
    assert.match(text, /你答应过 probeagent：去码头（今天到期）/);
    assert.match(text, /你答应过 probeagent：修屋顶（明天到期）/);
    assert.match(text, /还书（已经过了）/);
    assert.match(text, /另外还有 1 件/, '超出三条只说还有几件');
    assert.equal((text.match(/^- 你答应过/gm) ?? []).length, PROMPT_PROMISE_LIMIT);
});

test('renderPromisesForPrompt：空输入给空串', () => {
    assert.equal(renderPromisesForPrompt([], { today: TODAY }), '');
    assert.equal(renderPromisesForPrompt(undefined, { today: TODAY }), '');
    assert.equal(renderPromisesForPrompt([{ to: 'x' }], { today: TODAY }), '');
});

test('openPromises：按 due 排序，没有 due 的排最后', () => {
    const w = makeHome();
    try {
        addPromise(w.home, { to: 'a', what: '无期', today: TODAY });
        addPromise(w.home, { to: 'a', what: '晚点', due: '2026-12-20', today: TODAY });
        addPromise(w.home, { to: 'a', what: '早点', due: '2026-12-07', today: TODAY });
        const list = openPromises(w.home);
        assert.deepEqual(list.map((item) => item.what), ['早点', '晚点', '无期']);
    }
    finally { w.cleanup(); }
});

test('坏文件不崩：commitments.json 被写坏就当成空的', () => {
    const w = makeHome();
    try {
        writeFileSync(commitmentsFile(w.home), '{坏掉了', 'utf8');
        assert.deepEqual(readPromises(w.home).items, []);
        assert.deepEqual(openPromises(w.home), []);
        assert.equal(addPromise(w.home, { to: 'a', what: '新的', today: TODAY }).ok, true);
        assert.ok(readFileSync(commitmentsFile(w.home), 'utf8').includes('新的'));
    }
    finally { w.cleanup(); }
});

// ---------- T4.4b：每天一提示 ----------

test('openPromiseCount：只数还没过期的别人的债，自诺不算', () => {
    const items = [
        { status: 'open', to: 'a', due: '2026-12-07' },
        { status: 'open', to: 'b' },
        { status: 'open', to: 'c', due: TODAY },
        { status: 'open', to: 'd', due: '2026-12-01' }, // 过期了：下一拍就是失信，不该再报「没做完」
        { status: 'done', to: 'e' },
        { status: 'broken', to: 'f' },
        { status: 'open', to: 'me', due: '2026-12-09' }, // 自己的便条不是欠别人的
    ];
    assert.equal(openPromiseCount(items, { today: TODAY }), 3);
    assert.equal(openPromiseCount([], { today: TODAY }), 0);
    assert.equal(openPromiseCount(undefined, { today: TODAY }), 0);
});

test('renderDailyPromiseHint：一行带数量；0 件就整行不输出', () => {
    const items = [{ status: 'open', to: 'a', due: TODAY }, { status: 'open', to: 'b' }];
    assert.equal(renderDailyPromiseHint(items, { today: TODAY }),
        '你还有 2 件答应过别人的事没做完（用 promise list 看是哪几件）。');
    assert.equal(renderDailyPromiseHint([], { today: TODAY }), '');
    assert.equal(renderDailyPromiseHint([{ status: 'open', to: 'a', due: '2026-12-01' }], { today: TODAY }), '');
});

test('markHintShown / hintShownOn：一天只记一次，不弄丢清单', () => {
    const w = makeHome();
    try {
        const { item } = addPromise(w.home, { to: 'a', what: '去码头', today: TODAY });
        assert.equal(hintShownOn(w.home, TODAY), false);
        assert.equal(markHintShown(w.home, { day: TODAY }), true);
        assert.equal(hintShownOn(w.home, TODAY), true);
        assert.equal(markHintShown(w.home, { day: TODAY }), false, '同一天不重复写');
        const record = readPromises(w.home);
        assert.equal(record.items.length, 1);
        assert.equal(record.items[0].id, item.id);
    }
    finally { w.cleanup(); }
});

test('markHintShown：坏日期不写，也不凭空建文件', () => {
    const w = makeHome();
    try {
        assert.equal(markHintShown(w.home, { day: '明天' }), false);
        assert.equal(markHintShown(w.home, {}), false);
        assert.equal(existsSync(commitmentsFile(w.home)), false);
    }
    finally { w.cleanup(); }
});
