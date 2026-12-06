/**
 * 城主设定的单元测试（node:test，零依赖）。
 *
 * 这个模块只做一件事：把「城主不是神 / 雾是城主散的」这段并进 `shared/world.md`。
 * 但它碰的是**用户可编辑的文件**，所以两条不变量必须钉住：
 *   1. 幂等——跑多少次都只有一段；
 *   2. 不覆盖——用户手写的内容一个字都不能丢。
 *
 * 跑：node --test --test-isolation=none tests/citylord.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
    CITY_LORD_BEGIN, CITY_LORD_END, CITY_LORD_SECTION,
    hasCityLordSection, mergeCityLordSection,
} from '../plugin/lib/citylord.mjs';

test('CITY_LORD_SECTION：带标记、讲清三件事', () => {
    assert.ok(CITY_LORD_SECTION.startsWith(CITY_LORD_BEGIN));
    assert.ok(CITY_LORD_SECTION.endsWith(CITY_LORD_END));
    assert.match(CITY_LORD_SECTION, /城主不是神/);
    assert.match(CITY_LORD_SECTION, /雾是城主散的/);
    // Q5：不让她去追问城主在不在
    assert.match(CITY_LORD_SECTION, /不用去问/);
});

test('CITY_LORD_SECTION：够短——它在 system prompt 里，每个请求都带着', () => {
    // 缓存命中那档是 0.02 元/M，长度不是钱的问题；但太长的设定会挤掉真正的人设。
    assert.ok(CITY_LORD_SECTION.length < 400, `实际 ${CITY_LORD_SECTION.length} 字`);
});

test('hasCityLordSection：认标记，不认措辞', () => {
    assert.equal(hasCityLordSection(''), false);
    assert.equal(hasCityLordSection(undefined), false);
    assert.equal(hasCityLordSection('# 世界\n\n随便写写'), false);
    // 用户自己改过正文，但标记还在——照样算「已经有」
    assert.equal(hasCityLordSection(`${CITY_LORD_BEGIN}\n我自己写的城主\n${CITY_LORD_END}`), true);
});

test('mergeCityLordSection：空文件 → 建一个「# 世界」再加这一段', () => {
    const merged = mergeCityLordSection('');
    assert.equal(merged.changed, true);
    assert.ok(merged.text.startsWith('# 世界\n'));
    assert.ok(merged.text.includes(CITY_LORD_SECTION));
});

test('mergeCityLordSection：已有内容 → 追加在后面，一个字不丢', () => {
    const mine = '# 世界\n\n这里有一条河，河边有座粮店。';
    const merged = mergeCityLordSection(mine);
    assert.equal(merged.changed, true);
    assert.ok(merged.text.startsWith(mine));
    assert.ok(merged.text.includes(CITY_LORD_SECTION));
});

test('mergeCityLordSection：幂等——跑两次结果一样', () => {
    const once = mergeCityLordSection('# 世界\n\n河与粮店。').text;
    const twice = mergeCityLordSection(once);
    assert.equal(twice.changed, false);
    assert.equal(twice.text, once);
});

test('mergeCityLordSection：已经手改过措辞就不动它', () => {
    const custom = `# 世界\n\n${CITY_LORD_BEGIN}\n## 城主\n\n他是个木匠。\n${CITY_LORD_END}\n`;
    const merged = mergeCityLordSection(custom);
    assert.equal(merged.changed, false);
    assert.equal(merged.text, custom);
});
