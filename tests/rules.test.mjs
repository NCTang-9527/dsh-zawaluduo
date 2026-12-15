/**
 * T44 规则后果的单元测试（node:test，零依赖）。
 *
 * 钉三件事：
 *   1. shared/rules.md 的插件块：三条规则、带版本、重复合并幂等、块外用户文本不丢；
 *   2. 欠租文案只由 status.money < 0 推出，金额格式正确，不改状态、不算罚息；
 *   3. 与城主设定共用同一套块管理，但两套标记互不干扰。
 *
 * 跑：node --test --test-isolation=none tests/rules.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CITY_LORD_SECTION, mergeCityLordSection } from '../plugin/lib/citylord.mjs';
import {
    RULES_BEGIN, RULES_END, RULES_SECTION, RULES_VERSION, RULES_VERSION_MARK,
    debtLine, hasRulesSection, mergeRulesSection, rulesVersion,
} from '../plugin/lib/rules.mjs';

const OLD_BLOCK = `${RULES_BEGIN}
## 欠租

旧版文案：欠钱不还就会被城主赶出去。
${RULES_END}`;

test('RULES_SECTION：带标记、带版本、三条规则各一节', () => {
    assert.ok(RULES_SECTION.startsWith(RULES_BEGIN));
    assert.ok(RULES_SECTION.endsWith(RULES_END));
    assert.ok(RULES_SECTION.includes(RULES_VERSION_MARK));
    assert.match(RULES_SECTION, /## 欠租/);
    assert.match(RULES_SECTION, /## 失信/);
    assert.match(RULES_SECTION, /## 承诺在身/);
    assert.equal(RULES_VERSION, 1);
});

test('RULES_SECTION：只陈述后果，不写动机或新惩罚', () => {
    assert.match(RULES_SECTION, /余额会变成负数/);
    assert.match(RULES_SECTION, /你欠城主多少/);
    assert.match(RULES_SECTION, /不会自动加罚息/);
    assert.match(RULES_SECTION, /你答应过他的事没做/);
    assert.match(RULES_SECTION, /会记下一次失信/);
    assert.match(RULES_SECTION, /每天会提醒你一次/);
    assert.ok(!/应该|为了|必须|驱逐/.test(RULES_SECTION), '不写动机，也不新增旧方案没有的惩罚');
});

test('rulesVersion：认出当前版本，手写或旧块都算 0', () => {
    assert.equal(rulesVersion(RULES_SECTION), RULES_VERSION);
    assert.equal(rulesVersion(OLD_BLOCK), 0);
    assert.equal(rulesVersion('随便写写'), 0);
    assert.equal(rulesVersion(undefined), 0);
});

test('hasRulesSection：认标记，不认措辞', () => {
    assert.equal(hasRulesSection(''), false);
    assert.equal(hasRulesSection(undefined), false);
    assert.equal(hasRulesSection('# 规则\n\n手写内容'), false);
    assert.equal(hasRulesSection(OLD_BLOCK), true);
});

test('mergeRulesSection：空文件建「# 规则」并写入插件块', () => {
    const merged = mergeRulesSection('');
    assert.equal(merged.changed, true);
    assert.equal(merged.from, 0);
    assert.equal(merged.to, RULES_VERSION);
    assert.ok(merged.text.startsWith('# 规则\n\n'));
    assert.ok(merged.text.includes(RULES_SECTION));
});

test('mergeRulesSection：用户原有文本原样保留，规则块追加在后面', () => {
    const mine = '# 冻港公约\n\n第一条：码头的事在码头说。';
    const merged = mergeRulesSection(mine);
    assert.equal(merged.changed, true);
    assert.ok(merged.text.startsWith(`${mine}\n\n`));
    assert.ok(merged.text.includes(RULES_SECTION));
});

test('mergeRulesSection：版本相同就一个字都不动', () => {
    const once = mergeRulesSection('# 冻港公约\n\n手写条款。').text;
    const twice = mergeRulesSection(once);
    assert.equal(twice.changed, false);
    assert.equal(twice.from, RULES_VERSION);
    assert.equal(twice.text, once);
});

test('mergeRulesSection：旧版本块只替换块内，块前块后的用户文本都保留', () => {
    const mine = `# 冻港公约\n\n块前这一行是我的。\n\n${OLD_BLOCK}\n\n块后这一行也是我的。\n`;
    const merged = mergeRulesSection(mine);
    assert.equal(merged.changed, true);
    assert.equal(merged.from, 0);
    assert.equal(merged.to, RULES_VERSION);
    assert.ok(merged.text.includes('# 冻港公约\n\n块前这一行是我的。'));
    assert.ok(merged.text.includes('块后这一行也是我的。'));
    assert.ok(merged.text.includes(RULES_VERSION_MARK));
    assert.ok(!merged.text.includes('赶出去'), '旧正文被替换');
});

test('mergeRulesSection：反复升级不会叠块，只有一对起止标记', () => {
    const once = mergeRulesSection(`# 规则\n\n${OLD_BLOCK}\n`).text;
    const twice = mergeRulesSection(once);
    assert.equal(twice.changed, false);
    assert.equal((once.match(new RegExp(RULES_BEGIN, 'g')) ?? []).length, 1);
    assert.equal((once.match(new RegExp(RULES_END, 'g')) ?? []).length, 1);
});

test('规则块与城主设定互不干扰：同一文件里各管各的块', () => {
    const both = mergeRulesSection(CITY_LORD_SECTION).text;
    assert.ok(both.includes(CITY_LORD_SECTION));
    assert.ok(both.includes(RULES_SECTION));
    assert.equal(mergeCityLordSection(both).changed, false);
    assert.equal(mergeRulesSection(both).changed, false);
    assert.ok(!RULES_SECTION.includes('city-lord'));
});

test('debtLine：余额为负才说，金额取绝对值，不改传入的 status', () => {
    const status = { money: -3 };
    assert.equal(debtLine(status), '你欠城主 3 元。');
    assert.deepEqual(status, { money: -3 }, '纯文案，不结算、不加罚息');
});

test('debtLine：小数保留到分，去掉无意义尾零', () => {
    assert.equal(debtLine({ money: -12.5 }), '你欠城主 12.5 元。');
    assert.equal(debtLine({ money: -0.1 }), '你欠城主 0.1 元。');
    assert.equal(debtLine({ money: -3.004 }), '你欠城主 3 元。');
    assert.equal(debtLine({ money: -1.236 }), '你欠城主 1.24 元。');
});

test('debtLine：不欠、零、坏数据都不显示', () => {
    assert.equal(debtLine({ money: 0 }), '');
    assert.equal(debtLine({ money: 8 }), '');
    assert.equal(debtLine({}), '');
    assert.equal(debtLine(undefined), '');
    assert.equal(debtLine({ money: 'abc' }), '');
    assert.equal(debtLine({ money: -0.001 }), '', '不足一分不报');
});
