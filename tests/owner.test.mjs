/**
 * T70 主人身份段：归一、渲染与设置校验。纯函数测试，不碰真实 profile。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasOwnerContent, normalizeOwner, renderOwnerSection } from '../plugin/lib/owner.mjs';

test('T70 owner 未配置/空对象 → 未启用、不渲染任何文本（老世界提示词不变）', () => {
    assert.equal(renderOwnerSection(undefined), '');
    assert.equal(renderOwnerSection({}), '');
    assert.equal(renderOwnerSection({ enabled: false, name: '主人', aliases: ['城主'] }), '');
    assert.equal(hasOwnerContent(normalizeOwner(undefined)), false);
    assert.deepEqual(normalizeOwner(undefined), { enabled: false, name: '主人', aliases: [], relation: '', note: '' });
});

test('T70 owner 启用 → 渲染称呼、别名、关系、备注；同样输入同样输出', () => {
    const raw = { enabled: true, name: '主人', aliases: ['城主', '老板'], relation: '你是她在这个世界之外唯一能说上话的人。', note: '她可以叫你老板。' };
    const text = renderOwnerSection(raw);
    assert.match(text, /^## 你的主人\n\n/);
    assert.match(text, /叫他「主人」/);
    assert.match(text, /「城主」、「老板」——都是同一个人/);
    assert.match(text, /唯一能说上话的人/);
    assert.match(text, /她可以叫你老板/);
    assert.equal(text, renderOwnerSection(raw), '确定性输出，利于前缀缓存');
});

test('T70 owner 归一：去重别名、去空、去掉与主称呼相同的别名、截断过长文本', () => {
    const n = normalizeOwner({ enabled: true, name: ' 主人 ', aliases: ['城主', '城主', ' 主人 ', '', '老板', 'a', 'b', 'c', 'd', 'e', 'f', 'g'], relation: 'x'.repeat(500) });
    assert.equal(n.name, '主人');
    assert.deepEqual(n.aliases, ['城主', '老板', 'a', 'b', 'c', 'd', 'e', 'f']);
    assert.equal(n.relation.length, 300);
    assert.equal(hasOwnerContent(n), true);
    assert.equal(hasOwnerContent(normalizeOwner({ enabled: true })), true, '默认称呼「主人」也算有内容');
    assert.equal(hasOwnerContent(normalizeOwner({ enabled: true, name: '   ' })), true);
    assert.equal(hasOwnerContent(normalizeOwner('garbage')), false);
});

test('T70 owner 没有别名时只说主称呼', () => {
    const text = renderOwnerSection({ enabled: true, name: '阿城', aliases: [] });
    assert.match(text, /叫他「阿城」。/);
    assert.ok(!text.includes('有时也叫他'));
});
