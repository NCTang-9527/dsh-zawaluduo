/**
 * 城主设定的单元测试（node:test，零依赖）。
 *
 * 这个模块碰的是**用户可编辑的文件**，所以三条不变量必须钉住：
 *   1. 幂等——跑多少次都只有一段；
 *   2. 块外的用户文本一个字都不能丢；
 *   3. **块内归插件管**：改措辞就升版本，老世界下次启动自动换成新的。
 *
 * 第 3 条是 2026-12-06 加的：真机日记里她自己写「『主人』这种词，它不是镇上的东西，
 * 却老从我嘴里出来」——因为对话提示词说「主人」，世界设定只说「城主」。
 * 要修这种设定冲突，插件必须能更新已经写进老世界的这一段。
 *
 * 跑：node --test --test-isolation=none tests/citylord.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
    CITY_LORD_BEGIN, CITY_LORD_END, CITY_LORD_SECTION, CITY_LORD_VERSION, CITY_LORD_VERSION_MARK,
    CITY_LORD_ALIAS_SENTENCE, alignCityLordOwnerWords,
    cityLordVersion, hasCityLordSection, mergeCityLordSection,
} from '../plugin/lib/citylord.mjs';

const V1_BLOCK = `${CITY_LORD_BEGIN}
## 城主

这座城是城主建的，也是他在维护。城主不是神。
${CITY_LORD_END}`;

test('CITY_LORD_SECTION：带标记、带版本、讲清四件事', () => {
    assert.ok(CITY_LORD_SECTION.startsWith(CITY_LORD_BEGIN));
    assert.ok(CITY_LORD_SECTION.endsWith(CITY_LORD_END));
    assert.ok(CITY_LORD_SECTION.includes(CITY_LORD_VERSION_MARK));
    assert.match(CITY_LORD_SECTION, /城主不是神/);
    assert.match(CITY_LORD_SECTION, /雾是城主散的/);
    // Q5：不让她去追问城主在不在
    assert.match(CITY_LORD_SECTION, /不用去问/);
});

test('CITY_LORD_SECTION：主人和城主必须说成同一个人（v2 的核心）', () => {
    assert.match(CITY_LORD_SECTION, /有人叫他城主，也有人叫他主人/);
    assert.match(CITY_LORD_SECTION, /是同一个人/);
    // 他没住在镇上，但镇上的人都认得他——所以「镇上没这个人」是错的回答
    assert.match(CITY_LORD_SECTION, /镇上的人都知道他|镇上的人都认得/);
});

test('CITY_LORD_SECTION：城主不在世界里，只通信（v3 的核心）', () => {
    assert.match(CITY_LORD_SECTION, /不进这个世界/);
    assert.match(CITY_LORD_SECTION, /只有信/);
    // 反过来盯一句：绝不能再出现「他直接跟你说话」——那样对话提示词就没法自洽
    assert.ok(!/直接跟你说话/.test(CITY_LORD_SECTION), 'v3 删掉了「城主直接跟你说话」');
});

test('CITY_LORD_SECTION：送信只是说法，不要求书信格式（v4）', () => {
    assert.match(CITY_LORD_SECTION, /不用写成书信格式/);
    assert.match(CITY_LORD_SECTION, /像平常说话那样/);
    assert.ok(!CITY_LORD_SECTION.includes('回信'), '不再用「回信」这种要求书信格式的说法');
});

test('CITY_LORD_SECTION：够短——它在 system prompt 里，每个请求都带着', () => {
    assert.ok(CITY_LORD_SECTION.length < 600, `实际 ${CITY_LORD_SECTION.length} 字`);
});

test('cityLordVersion：认出 v2，v1 与手写的都算 0', () => {
    assert.equal(cityLordVersion(CITY_LORD_SECTION), CITY_LORD_VERSION);
    assert.equal(cityLordVersion(V1_BLOCK), 0, 'v1 没有版本标记');
    assert.equal(cityLordVersion('随便写写'), 0);
    assert.equal(cityLordVersion(undefined), 0);
});

test('hasCityLordSection：认标记，不认措辞', () => {
    assert.equal(hasCityLordSection(''), false);
    assert.equal(hasCityLordSection(undefined), false);
    assert.equal(hasCityLordSection('# 世界\n\n随便写写'), false);
    assert.equal(hasCityLordSection(V1_BLOCK), true);
});

test('mergeCityLordSection：空文件 → 建一个「# 世界」再加这一段', () => {
    const merged = mergeCityLordSection('');
    assert.equal(merged.changed, true);
    assert.equal(merged.from, 0);
    assert.equal(merged.to, CITY_LORD_VERSION);
    assert.ok(merged.text.startsWith('# 世界\n'));
    assert.ok(merged.text.includes(CITY_LORD_SECTION));
});

test('mergeCityLordSection：没有这段时追加在用户文本后面，一个字不丢', () => {
    const mine = '# 世界\n\n这里有一条河，河边有座粮店。';
    const merged = mergeCityLordSection(mine);
    assert.equal(merged.changed, true);
    assert.ok(merged.text.startsWith(mine));
    assert.ok(merged.text.includes(CITY_LORD_SECTION));
});

test('mergeCityLordSection：已经是 v2 就一个字都不动', () => {
    const once = mergeCityLordSection('# 世界\n\n河与粮店。').text;
    const twice = mergeCityLordSection(once);
    assert.equal(twice.changed, false);
    assert.equal(twice.text, once);
});

test('mergeCityLordSection：旧版本（v1）自动升级，块外内容保留', () => {
    const mine = `# 冻港\n\n一个靠海的小镇。\n\n${V1_BLOCK}\n\n后面这行是我的。\n`;
    const merged = mergeCityLordSection(mine);
    assert.equal(merged.changed, true);
    assert.equal(merged.from, 0);
    assert.equal(merged.to, CITY_LORD_VERSION);
    assert.ok(merged.text.includes('# 冻港\n\n一个靠海的小镇。'), '块前的内容要留着');
    assert.ok(merged.text.includes('后面这行是我的。'), '块后的内容要留着');
    assert.ok(merged.text.includes(CITY_LORD_VERSION_MARK), '换成了新版本');
    assert.ok(!merged.text.includes('城主不是神。'), '旧的正文被换掉了');
});

test('mergeCityLordSection：升级之后不会再叠一段', () => {
    const mine = `# 世界\n\n${V1_BLOCK}\n`;
    const once = mergeCityLordSection(mine).text;
    const twice = mergeCityLordSection(once);
    assert.equal(twice.changed, false);
    assert.equal((once.match(new RegExp(CITY_LORD_BEGIN, 'g')) ?? []).length, 1);
    assert.equal((once.match(new RegExp(CITY_LORD_END, 'g')) ?? []).length, 1);
});

test('mergeCityLordSection：v3 旧块（还写着「回信」）自动升到 v4，块外文本保留', () => {
    const v3 = `${CITY_LORD_BEGIN}\n<!-- zawaluduo:city-lord:v3 -->\n## 城主\n\n旧措辞：回信再递出去。\n${CITY_LORD_END}`;
    const mine = `# 世界\n\n我的开头。\n\n${v3}\n\n我的结尾。\n`;
    const merged = mergeCityLordSection(mine);
    assert.equal(merged.changed, true);
    assert.equal(merged.from, 3);
    assert.equal(merged.to, CITY_LORD_VERSION);
    assert.ok(merged.text.includes('我的开头。'));
    assert.ok(merged.text.includes('我的结尾。'));
    assert.ok(merged.text.includes('不用写成书信格式'));
    assert.ok(!merged.text.includes('旧措辞：回信再递出去。'));
});

test('T70 owner 启用时只改渲染副本的称呼句：不改 world.md 原文，未启用原样返回', () => {
    const owner = { enabled: true, name: '阿城', aliases: ['城主'] };
    const adapted = alignCityLordOwnerWords(CITY_LORD_SECTION, owner);
    assert.ok(!adapted.includes(CITY_LORD_ALIAS_SENTENCE), '旧的固定称呼句被替换');
    assert.ok(adapted.includes('镇上的人叫他「阿城」、「城主」——都是同一个人。'));
    assert.ok(adapted.includes('不用写成书信格式'), '其它措辞不动');
    assert.equal(alignCityLordOwnerWords(CITY_LORD_SECTION, { ...owner, enabled: false }), CITY_LORD_SECTION);
    assert.equal(alignCityLordOwnerWords(CITY_LORD_SECTION, undefined), CITY_LORD_SECTION);
    assert.equal(alignCityLordOwnerWords('没有那句话的文本', owner), '没有那句话的文本');
    assert.equal(CITY_LORD_SECTION.includes(CITY_LORD_ALIAS_SENTENCE), true, '模板本身仍含默认句（world.md 不被改写）');
});
