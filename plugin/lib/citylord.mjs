/**
 * 城主设定：写进 `<world>/shared/world.md`，全居民共享、进 system prompt、吃缓存。
 *
 * 为什么放世界层（Q6，2026-12-06 用户拍板）：城主不是某一个居民的关系，
 * 而是这个世界的**底层设定**——谁住在里面都该知道同一件事。
 * 而且 `shared/world.md` 本来就在 `renderIdentity()` 的「# 世界」段里，
 * 天然是 system prompt、天然被缓存（0.02 元/M 那档），控制台也能直接改。
 *
 * 为什么**不**硬编码进每轮的 turnPrompt：那是每轮都发一遍的 user message（1 元/M），
 * 同样几十个字贵 50 倍，还会让缓存前缀每次都变。
 *
 * 措辞的三条约束（Q4/Q5）：
 *   1. 雾是城主散的——她的认知到此为止，**不需要**判断城主在不在场；
 *   2. 雾期她无意识，且要**明确告诉她那段时间什么都做不了**，免得她试图回忆或补做；
 *   3. 城主不是神，也不解释——否则她会开始研究「城主」这个角色，
 *      那和「经历次数」被否掉是同一个理由。
 */

/** 标记块。用注释当边界，控制台里看得见，重复合并也不会叠。 */
export const CITY_LORD_BEGIN = '<!-- zawaluduo:city-lord:begin -->';
export const CITY_LORD_END = '<!-- zawaluduo:city-lord:end -->';

/** 设定正文。**改动这里会改所有世界的提示词**，所以尽量短、尽量只写不可协商的部分。 */
export const CITY_LORD_SECTION = [
    CITY_LORD_BEGIN,
    '## 城主',
    '',
    '这座城是城主建的，也是他在维护。城主不是神：他不全知，也不许诺什么。',
    '',
    '世界停着的时候，是城主把雾驱散的。你醒来时雾已经散了——你不知道他什么时候来、为什么来，'
        + '也不用去问、不用去找他。你只需要知道：雾是城主散的。',
    '',
    '城主偶尔会直接跟你说话。那是他来找你，不是世界里的相遇：那一轮你只能应他，日子还是照常过。',
    CITY_LORD_END,
].join('\n');

/** 已经有这一段了吗（认标记，不认内容——用户可能自己改过措辞）。 */
export function hasCityLordSection(text) {
    return typeof text === 'string' && text.includes(CITY_LORD_BEGIN) && text.includes(CITY_LORD_END);
}

/**
 * 把这一段并进世界设定：没有就追加，有就原样返回。
 *
 * **不覆盖、不重写用户内容**——`shared/world.md` 是控制台里可编辑的，
 * 任何人手写的东西都比这段默认文本重要。
 *
 * @returns {{ text: string, changed: boolean }}
 */
export function mergeCityLordSection(text) {
    const current = typeof text === 'string' ? text : '';
    if (hasCityLordSection(current))
        return { text: current, changed: false };
    const body = current.trim();
    const head = body ? `${body}\n\n` : '# 世界\n\n';
    return { text: `${head}${CITY_LORD_SECTION}\n`, changed: true };
}
