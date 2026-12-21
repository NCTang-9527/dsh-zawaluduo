/**
 * T72 世界设定分层：五层 ↔ Markdown、旧世界迁移、城主块不被覆盖。纯函数测试。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    WORLD_LAYERS, cleanWorldFields, fieldsFromWorldMarkdown, renderWorldFields, stripCityLordBlock,
} from '../plugin/lib/world-fields.mjs';
import { CITY_LORD_BEGIN, CITY_LORD_END, CITY_LORD_SECTION, cityLordVersion, mergeCityLordSection } from '../plugin/lib/citylord.mjs';

const LEGACY = `# 冻港

一个靠海的小镇，常年有雾。镇上的人不多，彼此都认得。

规矩很简单：各家的门各家的锁；公共的东西大家都能用；说出口的话要算数。

时间按回合走：醒来、做事、把今天记下来。

${CITY_LORD_SECTION}
`;

test('T72 五层：key 与人设表单同构的五个字段；clean 只留五层、截到 16000 字', () => {
    assert.deepEqual(WORLD_LAYERS.map((x) => x.key), ['世界名', '这是什么地方', '城里有什么', '规矩', '补充']);
    const clean = cleanWorldFields({ 世界名: '冻港', 这是什么地方: '靠海小镇', 额外: 'x', 规矩: 'a'.repeat(17000) });
    assert.deepEqual(Object.keys(clean), ['世界名', '这是什么地方', '城里有什么', '规矩', '补充']);
    assert.equal(clean.规矩.length, 16000);
    assert.equal(clean.额外, undefined);
    assert.equal(clean.城里有什么, '');
});

test('T72 渲染：五层 → Markdown；空字段不出空标题；空表单是空串', () => {
    const md = renderWorldFields({
        世界名: '冻港', 这是什么地方: '一个靠海的小镇。', 城里有什么: '码头、粮店。', 规矩: '说话要算数。', 补充: '冬天很长。',
    });
    assert.equal(md, '# 冻港\n\n一个靠海的小镇。\n\n## 城里有什么\n\n码头、粮店。\n\n## 规矩\n\n说话要算数。\n\n## 补充\n\n冬天很长。');
    assert.equal(renderWorldFields({}), '');
    assert.equal(renderWorldFields({ 世界名: '只改名' }), '# 只改名');
});

test('T72 旧世界迁移：冻港原文进字段不丢；城主块剥离；世界名取 # 标题', () => {
    const fields = fieldsFromWorldMarkdown(LEGACY, '默认名');
    assert.equal(fields.世界名, '冻港');
    assert.equal(fields.城里有什么, '');
    assert.equal(fields.规矩, '');
    assert.equal(fields.补充, '');
    assert.match(fields.这是什么地方, /靠海的小镇，常年有雾/);
    assert.match(fields.这是什么地方, /规矩很简单/);
    assert.match(fields.这是什么地方, /时间按回合走/);
    assert.ok(!fields.这是什么地方.includes('城主'));
    assert.ok(!fields.这是什么地方.includes('zawaluduo'));
});

test('T72 迁移边界：没有 world.md → 用 world.json 的 name 兜底；通用 # 世界 标题不算名字', () => {
    assert.equal(fieldsFromWorldMarkdown('', '我的世界').世界名, '我的世界');
    const generic = fieldsFromWorldMarkdown(`# 世界\n\n一段设定。\n\n${CITY_LORD_SECTION}`, '名字兜底');
    assert.equal(generic.世界名, '名字兜底');
    assert.equal(generic.这是什么地方, '一段设定。');
});

test('T72 渲染 → 解析往返一致；合并城主块后仍有且只有一块，版本是当前', () => {
    const fields = { 世界名: '冻港', 这是什么地方: '靠海。', 城里有什么: '码头。\n\n粮店。', 规矩: '说话算数。', 补充: '冬天很长。' };
    const rendered = renderWorldFields(fields);
    assert.deepEqual(fieldsFromWorldMarkdown(rendered, 'x'), cleanWorldFields(fields));
    const merged = mergeCityLordSection(rendered);
    assert.equal((merged.text.match(new RegExp(CITY_LORD_BEGIN, 'g')) || []).length, 1);
    assert.equal((merged.text.match(new RegExp(CITY_LORD_END, 'g')) || []).length, 1);
    assert.equal(cityLordVersion(merged.text), cityLordVersion(CITY_LORD_SECTION));
    assert.ok(merged.text.includes('## 城里有什么'));
    assert.ok(merged.text.includes('码头。\n\n粮店。'));
    // 再解析：城主块不进任何字段
    const back = fieldsFromWorldMarkdown(merged.text, 'x');
    assert.deepEqual(back, cleanWorldFields(fields));
});

test('T72 未知 ## 小标题留在「补充」，原文不丢；再次保存仍是有效 Markdown', () => {
    const legacy = `# 小城\n\n开头。\n\n## 风土\n\n这里风很大。\n\n## 规矩\n\n不赊账。\n`;
    const fields = fieldsFromWorldMarkdown(legacy, 'x');
    assert.equal(fields.世界名, '小城');
    assert.equal(fields.这是什么地方, '开头。');
    assert.equal(fields.规矩, '不赊账。');
    assert.equal(fields.补充, '## 风土\n\n这里风很大。');
    assert.equal(fields.城里有什么, '');
    const again = fieldsFromWorldMarkdown(renderWorldFields(fields), 'x');
    assert.equal(again.补充, fields.补充);
});

test('T72 stripCityLordBlock：无块原样；坏标记不删正文；删后不留多余空行', () => {
    assert.equal(stripCityLordBlock('  hello  '), 'hello');
    assert.equal(stripCityLordBlock('a\n' + CITY_LORD_BEGIN + '\n无结尾'), 'a\n' + CITY_LORD_BEGIN + '\n无结尾');
    const stripped = stripCityLordBlock(`前文\n\n${CITY_LORD_SECTION}\n\n后文`);
    assert.equal(stripped, '前文\n\n后文');
});
