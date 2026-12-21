/**
 * T72：世界设定的分层字段（`shared/world.json` → 渲染 `shared/world.md`）。
 *
 * 与人设（persona.json → persona.md）同构，但多一条硬约束：
 * **`world.md` 里的「城主」块归 `citylord.mjs` 管，表单保存不能把它覆盖掉。**
 * 所以这里只负责「用户那五层 → Markdown」，拼城主块仍走 `mergeCityLordSection()`，
 * 与 `ensureCityLord()` 用同一套版本合并逻辑（幂等、旧版本才替换）。
 *
 * 旧世界（只有 world.md，没有 world.json）按下面的 `fieldsFromWorldMarkdown()` 猜一次：
 *   - 第一个 `# 标题` → 世界名（`# 世界` 这种通用标题不算）；
 *   - `## 城里有什么` / `## 规矩` 认作对应层；
 *   - 其余正文全部进「这是什么地方」，保证原文不丢；
 *   - 认不出的 `## 小标题` 连同正文放「补充」。
 */

import { CITY_LORD_BEGIN, CITY_LORD_END } from './citylord.mjs';

/** 世界设定五层（key 即 world.json 的字段名）。 */
export const WORLD_LAYERS = Object.freeze([
    { key: '世界名', hint: '这个世界叫什么。渲染成 world.md 的主标题。', rows: 1 },
    { key: '这是什么地方', hint: '一句话：这是一个怎样的地方。', rows: 3 },
    { key: '城里有什么', hint: '地点、店铺、人和日常。', rows: 4 },
    { key: '规矩', hint: '这里默认的规矩、禁忌与约定。', rows: 4 },
    { key: '补充', hint: '其他想让她知道的世界设定。', rows: 3 },
]);

// 与人设的 8000 同量级，但世界设定常常是一整篇介绍，放宽到 16000（与 renderIdentity 的总上限一致）。
const MAX_FIELD = 16000;
const SECTION_KEYS = ['城里有什么', '规矩'];

/** 只保留五层、都是字符串、各自截到 8000 字。 */
export function cleanWorldFields(fields) {
    const out = {};
    for (const layer of WORLD_LAYERS)
        out[layer.key] = String(fields && fields[layer.key] != null ? fields[layer.key] : '').slice(0, MAX_FIELD);
    return out;
}

/** 用户五层 → Markdown（不含城主块；拼块由调用方用 mergeCityLordSection）。 */
export function renderWorldFields(fields) {
    const f = cleanWorldFields(fields);
    const parts = [];
    const name = f.世界名.replace(/\s+/g, ' ').trim();
    if (name)
        parts.push(`# ${name}`);
    const what = f.这是什么地方.trim();
    if (what)
        parts.push(what);
    for (const key of SECTION_KEYS) {
        const body = f[key].trim();
        if (body)
            parts.push(`## ${key}\n\n${body}`);
    }
    const extra = f.补充.trim();
    if (extra)
        parts.push(`## 补充\n\n${extra}`);
    return parts.join('\n\n');
}

/** 去掉插件管理的城主块（begin..end 连同标记）；没有块就原样返回（trim 后）。 */
export function stripCityLordBlock(text) {
    const source = typeof text === 'string' ? text.replace(/\r\n/g, '\n') : '';
    const begin = source.indexOf(CITY_LORD_BEGIN);
    const end = source.indexOf(CITY_LORD_END);
    if (begin < 0 || end < begin)
        return source.trim();
    return `${source.slice(0, begin)}${source.slice(end + CITY_LORD_END.length)}`
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

/**
 * 从旧 world.md（或用户直接改过的 md）猜五层字段。纯函数。
 * @param {string} text world.md 全文（可含城主块）
 * @param {string} fallbackName 没有主标题时用 world.json 的 name 兜底
 */
export function fieldsFromWorldMarkdown(text, fallbackName = '') {
    const fields = cleanWorldFields({});
    const body = stripCityLordBlock(text);
    if (!body) {
        fields.世界名 = String(fallbackName ?? '');
        return fields;
    }
    const lines = body.split('\n');
    let index = 0;
    while (index < lines.length && !lines[index].trim())
        index += 1;
    if (index < lines.length) {
        const heading = /^#\s+(.+?)\s*$/.exec(lines[index]);
        if (heading) {
            if (heading[1] !== '世界')
                fields.世界名 = heading[1];
            index += 1;
        }
    }
    const sections = [];
    let current = { heading: null, lines: [] };
    for (; index < lines.length; index += 1) {
        const match = /^##\s+(.+?)\s*$/.exec(lines[index]);
        if (match) {
            sections.push(current);
            current = { heading: match[1].trim(), lines: [] };
        }
        else {
            current.lines.push(lines[index]);
        }
    }
    sections.push(current);
    const append = (key, value) => {
        if (!value)
            return;
        fields[key] = fields[key] ? `${fields[key]}\n\n${value}` : value;
    };
    for (const section of sections) {
        const content = section.lines.join('\n').trim();
        if (section.heading === null) {
            append('这是什么地方', content);
        }
        else if (section.heading === '城里有什么' || section.heading === '规矩') {
            append(section.heading, content);
        }
        else if (section.heading === '补充') {
            append('补充', content);
        }
        else {
            // 认不出的小标题连同正文一起留在「补充」，不丢用户写的东西。
            append('补充', `## ${section.heading}${content ? `\n\n${content}` : ''}`);
        }
    }
    if (!fields.世界名)
        fields.世界名 = String(fallbackName ?? '');
    return fields;
}
