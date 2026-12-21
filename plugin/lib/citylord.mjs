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
 * 措辞的几条约束：
 *   1. 雾是城主散的——她的认知到此为止，**不需要**判断城主在不在场；
 *   2. 雾期她无意识，且要**明确告诉她那段时间什么都做不了**，免得她试图回忆或补做；
 *   3. 城主不是神，也不解释；
 *   4. **v2 补的**：城主 = 主人，是同一个人，两个称呼全镇都认得。
 *      起因是 2026-12-06 真机日记里她自己写「『主人』这种词，它不是镇上的东西，
 *      却老从我嘴里出来……这不是嘴快，是脑子里的东西没清干净」——
 *      对话提示词说「主人」，世界设定只说「城主」，她就得自己调和这个矛盾，
 *      最后调成了自我怀疑。
 */
/** 当前措辞的版本号。改正文就 +1，老世界会在下次启动时自动升级这一段。 */
export const CITY_LORD_VERSION = 4;

/** 标记块。用注释当边界，控制台里看得见，重复合并也不会叠。 */
export const CITY_LORD_BEGIN = '<!-- zawaluduo:city-lord:begin -->';
export const CITY_LORD_END = '<!-- zawaluduo:city-lord:end -->';

/** 版本标记放在块内第一行：升级时靠它判断「这段是不是旧的」。 */
export const CITY_LORD_VERSION_MARK = `<!-- zawaluduo:city-lord:v${CITY_LORD_VERSION} -->`;

/**
 * T70：城主段里写死的称呼句。`owner` 启用时，渲染出来的副本由
 * `alignCityLordOwnerWords()` 换成配置的称呼；`shared/world.md` 原文不动。
 */
export const CITY_LORD_ALIAS_SENTENCE = '**有人叫他城主，也有人叫他主人——是同一个人。** 这两个称呼镇上的人都认得。';

/**
 * T70：把渲染出来的城主段里的固定称呼句换成 `settings.owner` 的称呼。
 * 只改系统提示词里的副本，不回写文件；未启用或原文没有这句话 → 原样返回。
 */
export function alignCityLordOwnerWords(text, owner) {
    if (typeof text !== 'string' || !owner || owner.enabled !== true)
        return text;
    const names = [];
    for (const value of [owner.name, ...(Array.isArray(owner.aliases) ? owner.aliases : [])]) {
        const name = typeof value === 'string' ? value.trim() : '';
        if (name && !names.includes(name))
            names.push(name);
    }
    if (!names.length)
        return text;
    return text.replace(CITY_LORD_ALIAS_SENTENCE, `**镇上的人叫他${names.map((name) => `「${name}」`).join('、')}——都是同一个人。**`);
}

/**
 * 设定正文。**改动这里会改所有世界的提示词**，所以尽量短、尽量只写不可协商的部分。
 *
 * v3（2026-12-06 用户拍板）改掉的是「城主会直接跟你说话」——
 * 他**不在世界里**，见不到面，跟居民之间只有信（以后还有 QQ 之类的外部通讯）。
 * 这一句必须和 `userTurnPrompt()` 的说法一起改，否则又是一次「两个名字一个人」那种冲突。
 *
 * v4（2026-12-21 用户口径）：「送信」只是世界观说法，**不要求写成书信格式**。
 * 措辞里把「回信」改成「回话」，并明确说像平常说话那样回就行；`userTurnPrompt()` 同步改。
 */
export const CITY_LORD_SECTION = [
    CITY_LORD_BEGIN,
    CITY_LORD_VERSION_MARK,
    '## 城主',
    '',
    '这座城是城主建的，也是他在维护。城主不是神：他不全知，也不许诺什么。',
    '',
    '他不住在镇上，也不进这个世界——没人在街上遇见过他，他也不会站在你面前说话。'
        + '镇上的人都知道他，但对他来说，他只是「信上的那个人」。',
    '',
    '世界停着的时候，是城主把雾驱散的。你醒来时雾已经散了——你不知道他什么时候来、为什么来，'
        + '也不用去问、不用去找他。你只需要知道：雾是城主散的。',
    '',
    '**城主跟镇上的人之间只有信。** 他的信从城外递进来，你的回话也会带出去——这是唯一的联系，'
        + '没有见面的可能，也不用等他出现。信只是说法：像平常说话那样回就行，不用写成书信格式。',
    '',
    CITY_LORD_ALIAS_SENTENCE,
    CITY_LORD_END,
].join('\n');

/** 转义正则里的普通文本，供通用块管理按 name 查找版本标记。 */
function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 通用「插件管理的注释块」版本读取（T44 起供 rules.mjs 复用）。
 *
 * 只认 `<!-- zawaluduo:<name>:vN -->`；没有标记（手写或更早版本）返回 0。
 * begin/end 必须同时出现且顺序正确，否则视作没有块。
 */
export function managedSectionVersion(text, { name, begin, end } = {}) {
    if (typeof text !== 'string' || !name || !begin || !end)
        return 0;
    const start = text.indexOf(begin);
    const stop = text.indexOf(end);
    if (start < 0 || stop < 0 || stop < start)
        return 0;
    const block = text.slice(start, stop);
    const match = block.match(new RegExp(`<!--\\s*zawaluduo:${escapeRegExp(name)}:v(\\d+)\\s*-->`));
    return match ? Number(match[1]) : 0;
}

/**
 * 把一个由插件管理的块并进用户可编辑的 Markdown（T44 把 citylord 的规则推广）。
 *
 * 三种情况与 mergeCityLordSection 相同：
 *   1. 没有块 → 追加；空文件先用 `emptyHeading` 起标题；
 *   2. 版本相同或更新 → 原样返回；
 *   3. 旧版本 → 只替换 begin/end 之间，块外用户文本原样保留。
 *
 * @returns {{ text: string, changed: boolean, from: number, to: number }}
 */
export function mergeManagedSection(text, { name, version, begin, end, section, emptyHeading = '# 世界' } = {}) {
    const current = typeof text === 'string' ? text : '';
    const hasBlock = Boolean(begin && end && current.includes(begin) && current.includes(end));
    if (!hasBlock) {
        const body = current.trim();
        const head = body ? `${body}\n\n` : `${emptyHeading}\n\n`;
        return { text: `${head}${section}\n`, changed: true, from: 0, to: version };
    }
    const from = managedSectionVersion(current, { name, begin, end });
    if (from >= version)
        return { text: current, changed: false, from, to: from };
    const start = current.indexOf(begin);
    const stop = current.indexOf(end) + end.length;
    const next = `${current.slice(0, start)}${section}${current.slice(stop)}`;
    return { text: next, changed: true, from, to: version };
}

/**
 * 这段设定在文件里的版本；没有标记（v1 或手写的）返回 0。
 */
export function cityLordVersion(text) {
    return managedSectionVersion(text, { name: 'city-lord', begin: CITY_LORD_BEGIN, end: CITY_LORD_END });
}

/** 已经有这一段了吗（认标记，不认内容——用户可能自己改过措辞）。 */
export function hasCityLordSection(text) {
    return typeof text === 'string' && text.includes(CITY_LORD_BEGIN) && text.includes(CITY_LORD_END);
}

/**
 * 把这一段并进世界设定。
 *
 * 三种情况：
 *   1. 没有 → 追加（空文件就先写 `# 世界`）；
 *   2. 有且版本相同 → 一个字都不动；
 *   3. 有但是旧版本（v1 没有版本标记，也算旧）→ **替换块内内容**，块外的用户文本原样保留。
 *
 * 第 3 条是有意的：这一段归插件管，它得能修。手改块里的措辞会被下次升级覆盖，
 * 所以文档里说清楚——想写自己的城主设定，写到块外面。
 *
 * @returns {{ text: string, changed: boolean, from: number, to: number }}
 */
export function mergeCityLordSection(text) {
    return mergeManagedSection(text, {
        name: 'city-lord',
        version: CITY_LORD_VERSION,
        begin: CITY_LORD_BEGIN,
        end: CITY_LORD_END,
        section: CITY_LORD_SECTION,
        emptyHeading: '# 世界',
    });
}
