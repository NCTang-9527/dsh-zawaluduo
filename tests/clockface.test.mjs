/**
 * 钟面的单元测试（node:test，零依赖）。
 *
 * T3 的规矩全在「措辞」和「判据」上，而措辞错了模型就会理解错，
 * 判据错了会**每天早晨都把睡一觉说成浓雾**。这两类错单测才抓得住，
 * 真网关跑一遍只能看到「好像有点怪」。
 *
 * 所有用例都显式传 `Asia/Shanghai`：宿主和 VM 的时区不一样，
 * 靠系统时区的断言在两边会得出不同结果。
 *
 * 跑：node --test --test-isolation=none tests/clockface.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
    FOG_THRESHOLD_MS, clockHour, dayKey, describeGap, describeMoment,
    formatWallClock, formatWorldDay, humanizeGap, renderTimeBlock, timeOfDay, worldDayNumber,
} from '../plugin/lib/clockface.mjs';

const TZ = 'Asia/Shanghai';

// ---------- 墙钟 ----------

test('formatWallClock：带星期、24 进制、不带上午下午', () => {
    // 2026-12-06 00:00 UTC = 12-06 08:00 上海，那天是周日
    assert.equal(formatWallClock('2026-12-06T00:00:00Z', TZ), '2026-12-06 周日 08:00');
});

test('formatWallClock：下午也是 24 进制，不会出现「下午 17:00」这种自相矛盾', () => {
    // 09:30 UTC = 17:30 上海
    const text = formatWallClock('2026-12-06T09:30:00Z', TZ);
    assert.equal(text, '2026-12-06 周日 17:30');
    assert.ok(!/上午|下午|AM|PM/i.test(text));
});

test('formatWallClock：坏输入返回空串，调用方就整行不输出', () => {
    assert.equal(formatWallClock(undefined, TZ), '');
    assert.equal(formatWallClock('不是时间', TZ), '');
    assert.equal(formatWallClock(new Date('x'), TZ), '');
});

test('dayKey：和 localDay() 同口径（YYYY-MM-DD）', () => {
    assert.equal(dayKey('2026-12-06T00:00:00Z', TZ), '2026-12-06');
    // 跨零点：UTC 还是 12-05，上海已经是 12-06
    assert.equal(dayKey('2026-12-05T16:30:00Z', TZ), '2026-12-06');
});

// ---------- 世界历 ----------

test('worldDayNumber：建世界那天是第 1 天', () => {
    assert.equal(worldDayNumber('2026-12-06T00:00:00Z', '2026-12-06T10:00:00Z', TZ), 1);
});

test('worldDayNumber：过了 5 个整天就是第 6 天', () => {
    assert.equal(worldDayNumber('2026-12-01T00:00:00Z', '2026-12-06T10:00:00Z', TZ), 6);
});

test('worldDayNumber：按本地日算，不按 24 小时算', () => {
    // createdAt 是 12-06 08:00 本地，now 是 12-07 00:30 本地——只过了 16 小时，但已经是第二天
    assert.equal(worldDayNumber('2026-12-06T00:00:00Z', '2026-12-06T16:30:00Z', TZ), 2);
});

test('worldDayNumber：createdAt 缺失就返回 undefined，不编一个「第 1 天」', () => {
    assert.equal(worldDayNumber(undefined, new Date(), TZ), undefined);
    assert.equal(formatWorldDay(undefined, new Date(), TZ), '');
});

test('formatWorldDay：带「第 N 天」', () => {
    assert.equal(formatWorldDay('2026-12-01T00:00:00Z', '2026-12-06T10:00:00Z', TZ), '第 6 天');
});

// ---------- 时长 ----------

test('humanizeGap：天 + 小时', () => {
    assert.equal(humanizeGap((2 * 24 + 14) * 3600 * 1000), '2 天 14 小时');
});

test('humanizeGap：整天不带小时', () => {
    assert.equal(humanizeGap(3 * 24 * 3600 * 1000), '3 天');
});

test('humanizeGap：小时与分钟', () => {
    assert.equal(humanizeGap(6 * 3600 * 1000), '6 小时');
    assert.equal(humanizeGap(90 * 60 * 1000), '1 小时 30 分钟');
    assert.equal(humanizeGap(45 * 60 * 1000), '45 分钟');
});

test('humanizeGap：一分钟以内和负数都算「一会儿」', () => {
    assert.equal(humanizeGap(30 * 1000), '一会儿');
    assert.equal(humanizeGap(-1), '一会儿');
    assert.equal(humanizeGap(undefined), '一会儿');
});

// ---------- 指一个时刻 ----------

test('describeMoment：今天 / 昨天 / 更早 / 跨年', () => {
    const now = '2026-12-06T06:00:00Z'; // 12-06 14:00 本地
    assert.equal(describeMoment('2026-12-06T04:30:00Z', now, TZ), '今天 12:30');
    assert.equal(describeMoment('2026-12-05T11:00:00Z', now, TZ), '昨天 19:00');
    assert.equal(describeMoment('2026-12-03T11:00:00Z', now, TZ), '12-03 19:00');
    assert.equal(describeMoment('2025-12-30T11:00:00Z', now, TZ), '2025-12-30 19:00');
});

// ---------- 三类间隔（T3.2） ----------

test('describeGap：没有「上一次」就是第一次醒来', () => {
    const gap = describeGap({ now: '2026-12-06T06:00:00Z', timeZone: TZ });
    assert.equal(gap.kind, 'first');
    assert.match(gap.text, /第一次醒来/);
});

test('describeGap：正常——紧接着的下一轮', () => {
    const gap = describeGap({
        now: '2026-12-06T06:00:00Z',
        lastSeenAt: '2026-12-06T04:30:00Z',
        missed: [],
        timeZone: TZ,
    });
    assert.equal(gap.kind, 'normal');
    assert.equal(gap.text, '上一次是今天 12:30。');
});

test('describeGap：被跳过——名册里有这一拍、状态不是 ran', () => {
    const gap = describeGap({
        now: '2026-12-06T06:00:00Z',
        lastSeenAt: '2026-12-06T00:00:00Z',
        missed: [{ at: '2026-12-06T04:30:00Z', slot: '12:30', status: 'skipped', reason: 'no-session' }],
        timeZone: TZ,
    });
    assert.equal(gap.kind, 'skipped');
    assert.equal(gap.text, '今天 12:30 那一轮你没赶上（没有可用的会话）。');
});

test('describeGap：被跳过——不认识的原因也要说人话', () => {
    const gap = describeGap({
        now: '2026-12-06T06:00:00Z',
        lastSeenAt: '2026-12-06T00:00:00Z',
        missed: [{ at: '2026-12-06T04:30:00Z', status: 'failed', reason: 'boom' }],
        timeZone: TZ,
    });
    assert.equal(gap.kind, 'skipped');
    assert.match(gap.text, /原因：boom/);
});

test('describeGap：雾——间隔够长且名册一条记录都没有', () => {
    const gap = describeGap({
        now: '2026-12-06T06:00:00Z', // 12-06 14:00
        lastSeenAt: '2026-12-03T11:00:00Z', // 12-03 19:00
        missed: [
            { at: '2026-12-04T00:00:00Z' },
            { at: '2026-12-05T00:00:00Z' },
            { at: '2026-12-06T00:00:00Z' },
        ],
        timeZone: TZ,
    });
    assert.equal(gap.kind, 'fog');
    assert.match(gap.text, /你上一次醒着是 12-03 19:00/);
    assert.match(gap.text, /2 天 19 小时/);
    assert.match(gap.text, /那段时间你什么都做不了/);
    assert.match(gap.text, /雾是城主散的/);
});

test('describeGap：睡一觉不是雾——中间本来就没有该跑的拍', () => {
    // 12-05 23:59 日结钟跑完，12-06 08:00 再开：间隔 8 小时 ≥ 6 小时，
    // 但这中间没有该跑的拍（missed 为空），所以是「正常」，不是雾。
    const gap = describeGap({
        now: '2026-12-06T00:00:00Z',
        lastSeenAt: '2026-12-05T15:59:00Z',
        missed: [],
        timeZone: TZ,
    });
    assert.equal(gap.kind, 'normal');
    assert.equal(gap.text, '上一次是昨天 23:59。');
});

test('describeGap：间隔短但名册没记录——也不算雾', () => {
    const gap = describeGap({
        now: '2026-12-06T06:00:00Z',
        lastSeenAt: '2026-12-06T02:00:00Z', // 4 小时前
        missed: [{ at: '2026-12-06T04:30:00Z' }],
        timeZone: TZ,
    });
    assert.equal(gap.kind, 'normal');
});

test('describeGap：名册里她自己跑过，就按正常算', () => {
    const gap = describeGap({
        now: '2026-12-06T06:00:00Z',
        lastSeenAt: '2026-12-06T00:00:00Z',
        missed: [{ at: '2026-12-06T04:30:00Z', status: 'ran' }],
        timeZone: TZ,
    });
    assert.equal(gap.kind, 'normal');
});

test('describeGap：阈值可以改，但默认就是 6 小时', () => {
    assert.equal(FOG_THRESHOLD_MS, 6 * 3600 * 1000);
    const short = describeGap({
        now: '2026-12-06T06:00:00Z',
        lastSeenAt: '2026-12-06T03:00:00Z', // 3 小时
        missed: [{ at: '2026-12-06T04:30:00Z' }],
        timeZone: TZ,
    });
    assert.equal(short.kind, 'normal');
    const long = describeGap({
        now: '2026-12-06T06:00:00Z',
        lastSeenAt: '2026-12-06T03:00:00Z',
        missed: [{ at: '2026-12-06T04:30:00Z' }],
        thresholdMs: 2 * 3600 * 1000,
        timeZone: TZ,
    });
    assert.equal(long.kind, 'fog');
});

// ---------- 时段（T4.5b） ----------

test('timeOfDay：七档边界，按 2026-12-07 定稿', () => {
    const table = [
        [23, '深夜'], [0, '深夜'], [4, '深夜'],
        [5, '清晨'], [7, '清晨'],
        [8, '上午'], [10, '上午'],
        [11, '中午'], [12, '中午'],
        [13, '下午'], [16, '下午'],
        [17, '傍晚'], [18, '傍晚'],
        [19, '夜里'], [22, '夜里'],
    ];
    for (const [hour, want] of table)
        assert.equal(timeOfDay(hour), want, `${hour} 点`);
});

test('timeOfDay：坏输入给空串，调用方就整行不输出', () => {
    for (const bad of [-1, 24, 99, NaN, undefined, null, '', false, '傍晚'])
        assert.equal(timeOfDay(bad), '', String(bad));
});

test('clockHour：按给定时区取整点，午夜归一化成 0', () => {
    assert.equal(clockHour('2026-12-06T09:30:00Z', TZ), 17, 'UTC 09:30 = 上海 17:30');
    assert.equal(clockHour('2026-12-05T16:00:00Z', TZ), 0, 'UTC 16:00 = 上海 00:00，不能是 24');
    assert.equal(clockHour(undefined, TZ), undefined);
    assert.equal(clockHour('不是时间', TZ), undefined);
});

test('时段边界：4:59 还是深夜，5:00 就是清晨（按时区算，不按 UTC）', () => {
    // 上海 04:59 = UTC 前一天 20:59；上海 05:00 = UTC 前一天 21:00
    assert.equal(timeOfDay(clockHour('2026-12-05T20:59:00Z', TZ)), '深夜');
    assert.equal(timeOfDay(clockHour('2026-12-05T21:00:00Z', TZ)), '清晨');
    // 上海 07:59 → 清晨；08:00 → 上午
    assert.equal(timeOfDay(clockHour('2026-12-05T23:59:00Z', TZ)), '清晨');
    assert.equal(timeOfDay(clockHour('2026-12-06T00:00:00Z', TZ)), '上午');
    // 上海 17:00 / 18:59 傍晚，19:00 夜里
    assert.equal(timeOfDay(clockHour('2026-12-06T09:00:00Z', TZ)), '傍晚');
    assert.equal(timeOfDay(clockHour('2026-12-06T10:59:00Z', TZ)), '傍晚');
    assert.equal(timeOfDay(clockHour('2026-12-06T11:00:00Z', TZ)), '夜里');
});

test('renderTimeBlock：没有 createdAt 也照样给「此刻」', () => {
    const block = renderTimeBlock({ now: '2026-12-06T09:30:00Z', timeZone: TZ });
    assert.ok(block.text.includes('此刻：傍晚'));
    assert.ok(!block.text.includes('世界：'));
});

// ---------- 整段 ----------

test('renderTimeBlock：三段齐全，间隔句单独一段', () => {
    const block = renderTimeBlock({
        now: '2026-12-06T06:00:00Z',
        createdAt: '2026-12-01T00:00:00Z',
        lastSeenAt: '2026-12-06T04:30:00Z',
        missed: [],
        timeZone: TZ,
    });
    assert.equal(block.kind, 'normal');
    assert.equal(block.text, [
        '【时间】',
        '墙钟：2026-12-06 周日 14:00',
        '世界：第 6 天',
        '此刻：下午',
        '',
        '上一次是今天 12:30。',
    ].join('\n'));
});

test('renderTimeBlock：没有 createdAt 就不写世界历那行', () => {
    const block = renderTimeBlock({ now: '2026-12-06T06:00:00Z', timeZone: TZ });
    assert.ok(!block.text.includes('世界：'));
    assert.match(block.text, /墙钟：2026-12-06 周日 14:00/);
});

test('renderTimeBlock：把雾的判定透传出去，调用方靠它决定记不记编年史', () => {
    const block = renderTimeBlock({
        now: '2026-12-06T06:00:00Z',
        createdAt: '2026-12-01T00:00:00Z',
        lastSeenAt: '2026-12-03T11:00:00Z',
        missed: [{ at: '2026-12-04T00:00:00Z' }],
        timeZone: TZ,
    });
    assert.equal(block.kind, 'fog');
    assert.ok(block.gapMs >= FOG_THRESHOLD_MS);
});
