/**
 * 关系投影的单元测试（node:test，零依赖）。
 *
 * 关系是**投影**，不是存储：模型只能通过行动改变它。
 * 所以这里钉的是「怎么从事件推出来」——尤其两个方向：
 *   她到场时别人在（`arrive.witnesses`）、别人到场时她在（别人事件的 witnesses 里有她）。
 * 漏掉其中一个方向，「见过几次」就会少一半。
 *
 * 跑：node --test --test-isolation=none tests/relations.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
    PLACE_HABIT_MIN, RELATION_WINDOW_DAYS, buildRelations, describeRelation, renderRelations,
} from '../plugin/lib/relations.mjs';

const ME = 'jingjing';
const OTHER = 'probeagent';
const AT = (n) => `2026-12-06T0${n}:00:00.000Z`;

test('buildRelations：talk 两个方向都算', () => {
    const rows = buildRelations({
        agent: ME,
        events: [
            { kind: 'talk', from: ME, to: OTHER, place: 'rice-shop', at: AT(1) },
            { kind: 'talk', from: OTHER, to: ME, place: 'dock', at: AT(2) },
        ],
    });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].agent, OTHER);
    assert.equal(rows[0].talked, 2);
    assert.equal(rows[0].lastPlace, 'dock', '最近一次取更晚那条');
});

test('buildRelations：letter 记成「信」，不算「说话」', () => {
    const rows = buildRelations({
        agent: ME,
        events: [{ kind: 'letter', from: ME, to: OTHER, at: AT(3) }],
    });
    assert.equal(rows[0].letters, 1);
    assert.equal(rows[0].talked, 0);
});

test('buildRelations：arrive 两个方向都算「见过」', () => {
    const rows = buildRelations({
        agent: ME,
        events: [
            // 她到场，别人已经在
            { kind: 'arrive', agent: ME, place: 'dock', witnesses: [OTHER], at: AT(4) },
            // 别人到场，她在（在别人的 witnesses 里）
            { kind: 'arrive', agent: OTHER, place: 'rice-shop', witnesses: [ME, 'third'], at: AT(5) },
        ],
    });
    assert.equal(rows[0].met, 2);
    assert.equal(rows[0].agent, OTHER);
});

test('buildRelations：别人的事不关我事', () => {
    const rows = buildRelations({
        agent: ME,
        events: [
            { kind: 'talk', from: 'a', to: 'b', at: AT(1) },
            { kind: 'arrive', agent: 'a', place: 'dock', witnesses: ['b'], at: AT(2) },
        ],
    });
    assert.deepEqual(rows, []);
});

test('buildRelations：自己跟自己不算', () => {
    const rows = buildRelations({ agent: ME, events: [{ kind: 'talk', from: ME, to: ME, at: AT(1) }] });
    assert.deepEqual(rows, []);
});

test('buildRelations：since 之前的不要', () => {
    const since = Date.parse(AT(4));
    const rows = buildRelations({
        agent: ME,
        since,
        events: [
            { kind: 'talk', from: ME, to: OTHER, at: AT(1) },
            { kind: 'talk', from: ME, to: OTHER, at: AT(6) },
            // 窗口外的「见过」也不能进地点分布
            { kind: 'arrive', agent: ME, place: 'studio', witnesses: [OTHER], at: AT(2) },
            { kind: 'arrive', agent: ME, place: 'dock', witnesses: [OTHER], at: AT(6) },
        ],
    });
    assert.equal(rows[0].talked, 1, '只数 since 之后那一次');
    assert.equal(rows[0].met, 1);
    assert.deepEqual(rows[0].places, { dock: 1 });
});

test('buildRelations：坏事件、坏时间都不炸', () => {
    const rows = buildRelations({
        agent: ME,
        events: [null, {}, { kind: 'talk', from: ME, to: OTHER, at: '不是时间' }, { kind: 'arrive', agent: ME }],
    });
    assert.deepEqual(rows, []);
    assert.deepEqual(buildRelations({}), []);
    assert.deepEqual(buildRelations({ events: [], agent: '' }), []);
});

test('buildRelations：说得多的人排前面', () => {
    const rows = buildRelations({
        agent: ME,
        events: [
            { kind: 'talk', from: ME, to: 'a', at: AT(1) },
            { kind: 'talk', from: ME, to: 'b', at: AT(2) },
            { kind: 'talk', from: ME, to: 'b', at: AT(3) },
            { kind: 'letter', from: ME, to: 'b', at: AT(4) },
        ],
    });
    assert.equal(rows[0].agent, 'b');
    assert.equal(rows[1].agent, 'a');
});

test('describeRelation：一句话，说清说过几次、见过几次', () => {
    const text = describeRelation(
        { agent: OTHER, met: 3, talked: 5, letters: 0, lastAt: AT(2), lastPlace: 'rice-shop' },
        { moment: () => '今天 12:30', placeName: (id) => (id === 'rice-shop' ? '粮店' : id) },
    );
    assert.equal(text, '你和 probeagent 说过 5 次话、见过 3 次，最近一次是今天 12:30，在粮店。');
});

test('describeRelation：只有时间或只有地点时不会拼出「12:30在码头」', () => {
    const onlyTime = describeRelation({ agent: OTHER, talked: 1, lastAt: AT(2) }, { moment: () => '今天 12:30' });
    assert.equal(onlyTime, '你和 probeagent 说过 1 次话，最近一次是今天 12:30。');
    const onlyPlace = describeRelation({ agent: OTHER, talked: 1, lastPlace: 'dock' }, { placeName: () => '码头' });
    assert.equal(onlyPlace, '你和 probeagent 说过 1 次话，最近一次在码头。');
});

test('describeRelation：没有来往就空串；单数信有单数说法', () => {
    assert.equal(describeRelation({ agent: OTHER, met: 0, talked: 0, letters: 0 }), '');
    assert.match(describeRelation({ agent: OTHER, letters: 1 }), /通过一封信/);
});

test('renderRelations：最多带几个人，空的不占位', () => {
    const rows = [
        { agent: 'a', talked: 3 },
        { agent: 'b', met: 2 },
        { agent: 'c', letters: 1 },
        { agent: 'd', talked: 1 },
    ];
    const text = renderRelations(rows, { limit: 3 });
    assert.match(text, /^【镇上的人】/);
    assert.ok(text.includes('a') && text.includes('b') && text.includes('c'));
    assert.ok(!text.includes('d'), '第四个不带了');
    assert.equal(renderRelations([]), '');
    assert.equal(renderRelations(undefined), '');
});

test('RELATION_WINDOW_DAYS：默认看两周', () => {
    assert.equal(RELATION_WINDOW_DAYS, 14);
});

// ---------- T4.5a：他人动向（地点分布） ----------

test('buildRelations：places 只数她目击到的到达', () => {
    const rows = buildRelations({
        agent: ME,
        events: [
            // 她到场，他在
            { kind: 'arrive', agent: ME, place: 'dock', witnesses: [OTHER], at: AT(1) },
            // 他到场，她在
            { kind: 'arrive', agent: OTHER, place: 'rice-shop', witnesses: [ME], at: AT(2) },
            // 她没经历：他到场，见证人里没有她
            { kind: 'arrive', agent: OTHER, place: 'studio', witnesses: ['third'], at: AT(3) },
        ],
    });
    assert.equal(rows[0].met, 2);
    assert.deepEqual(rows[0].places, { dock: 1, 'rice-shop': 1 });
});

test('buildRelations：talk 的地点不算「见过的地方」', () => {
    const rows = buildRelations({
        agent: ME,
        events: [{ kind: 'talk', from: ME, to: OTHER, place: 'dock', at: AT(1) }],
    });
    assert.deepEqual(rows[0].places, {}, '没「见过」过，就没有地点分布');
});

test('buildRelations：encounter 不参与投影（见过不双计）', () => {
    const rows = buildRelations({
        agent: ME,
        events: [
            { kind: 'arrive', agent: OTHER, place: 'dock', witnesses: [ME], at: AT(1) },
            { kind: 'encounter', a: OTHER, b: ME, place: 'dock', at: AT(2) },
        ],
    });
    assert.equal(rows[0].met, 1, '同一次到达只能算一次');
    assert.deepEqual(rows[0].places, { dock: 1 });
});

test('describeRelation：多地分布多说半句「大多在」，但不写比例', () => {
    const text = describeRelation({
        agent: OTHER, met: 4, talked: 5, letters: 0,
        places: { dock: 3, 'rice-shop': 1 }, lastAt: AT(2), lastPlace: 'dock',
    }, {
        moment: () => '今天 12:30',
        placeName: (id) => (id === 'dock' ? '码头' : id === 'rice-shop' ? '粮店' : id),
    });
    assert.equal(text, '你和 probeagent 说过 5 次话、见过 4 次，你见到他的时候大多在码头，最近一次是今天 12:30，在码头。');
    assert.ok(!/\d+\s*次里有/.test(text), '不给她第二个可以优化的数字');
});

test('describeRelation：只在一个地方见过就不说「大多」', () => {
    const text = describeRelation({ agent: OTHER, met: 3, places: { dock: 3 } }, { placeName: () => '码头' });
    assert.equal(text, '你和 probeagent 见过 3 次。');
});

test('describeRelation：正好一半、或最常去的地方不到 2 次，都不说「大多」', () => {
    assert.equal(describeRelation({ agent: OTHER, met: 4, places: { dock: 2, 'rice-shop': 2 } }),
        '你和 probeagent 见过 4 次。');
    assert.equal(describeRelation({ agent: OTHER, met: 2, places: { dock: 1, 'rice-shop': 1 } }),
        '你和 probeagent 见过 2 次。');
    assert.equal(PLACE_HABIT_MIN, 2);
});

test('describeRelation：老数据没有 places，就只保留原句', () => {
    const text = describeRelation({ agent: OTHER, met: 2, lastPlace: 'dock' }, { placeName: () => '码头' });
    assert.equal(text, '你和 probeagent 见过 2 次，最近一次在码头。');
});
