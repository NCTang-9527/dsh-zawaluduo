/**
 * T70：可配置的「主人身份」段。
 *
 * 2026-12-18 的 T70 只差这一层：以前「城主 = 主人」只写在 citylord.mjs 的固定散文里，
 * 改不了称呼。这里把 settings.json 的 `owner` 归一成固定形状，再渲染成一小段文本。
 *
 * 设计约束：
 *   - 不传 / 空对象 → `enabled: false`，不渲染任何文本（老世界升级后提示词不变）。
 *   - 一旦启用，至少要有称呼、别名或备注之一，否则没有东西可写。
 *   - 渲染文本每次相同（同样输入 → 同样字符串），才能命中前缀缓存。
 *   - 这段走 `{{zawaluduo_identity}}` 变量（agent 预设的 persona 段是 complete，section 会被压掉），
 *     排在「世界」段之后、「可读 lore」之前。
 */

export const OWNER_DEFAULTS = Object.freeze({ enabled: false, name: '主人', aliases: [], relation: '', note: '' });
const MAX_NAME = 40;
const MAX_ALIASES = 8;
const MAX_TEXT = 300;

function clip(value, max) {
    return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

/** 把 settings.owner（或未配置）归一成固定形状。 */
export function normalizeOwner(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        return { ...OWNER_DEFAULTS, aliases: [] };
    const name = clip(raw.name, MAX_NAME);
    const aliases = [];
    for (const item of Array.isArray(raw.aliases) ? raw.aliases : []) {
        const alias = clip(item, MAX_NAME);
        if (alias && alias !== name && !aliases.includes(alias) && aliases.length < MAX_ALIASES)
            aliases.push(alias);
    }
    const relation = clip(raw.relation, MAX_TEXT);
    const note = clip(raw.note, MAX_TEXT);
    const enabled = raw.enabled === true;
    return { enabled, name: name || OWNER_DEFAULTS.name, aliases, relation, note };
}

/** 是否有可渲染的内容（启用且至少一项非空）。 */
export function hasOwnerContent(owner) {
    return Boolean(owner && owner.enabled && (owner.name || owner.aliases?.length || owner.relation || owner.note));
}

/**
 * 渲染成 system prompt 里的一小段；未启用或无内容 → 空字符串（调用方不 push）。
 * 用居民视角的第二人称说话：她读到的是「你」怎么称呼/看待他。
 */
export function renderOwnerSection(raw) {
    const owner = normalizeOwner(raw);
    if (!hasOwnerContent(owner))
        return '';
    const lines = ['## 你的主人', ''];
    const aliases = owner.aliases.filter(Boolean);
    const who = owner.name || '主人';
    if (aliases.length)
        lines.push(`城里的人叫他「${who}」，有时也叫他：${aliases.map((a) => `「${a}」`).join('、')}——都是同一个人。`);
    else
        lines.push(`城里的人叫他「${who}」。`);
    if (owner.relation)
        lines.push(owner.relation);
    if (owner.note)
        lines.push(owner.note);
    return lines.join('\n');
}
