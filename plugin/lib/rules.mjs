/**
 * 规则后果（T44 / D-71）：把已经存在的三条判据写成居民读得到的话。
 *
 * 这里**只补文案，不改判据**：
 *   - 欠租：结算后余额为负 → 下一次行动回合提示「你欠城主 N 元」；
 *   - 失信：`broken-promise` 事件 → 失信者的关系行多半句「你答应过他的事没做」；
 *   - 承诺在身：原有 `commitments.json` 每日提醒，保持不动。
 *
 * 规则正文放在 `<world>/shared/rules.md`。它和城主设定一样由插件管一个注释块：
 * 块内归插件（带版本、可升级），块外是用户文本（一个字不动），重复合并幂等。
 * 措辞只陈述后果，不写「应该」「为了」之类的动机。
 */
import { mergeManagedSection, managedSectionVersion } from './citylord.mjs';

/** 当前规则措辞版本。改正文就 +1，老世界下次启动时自动升级这一段。 */
export const RULES_VERSION = 1;

/** 标记块。用注释当边界，重复合并不会叠。 */
export const RULES_BEGIN = '<!-- zawaluduo:rules:begin -->';
export const RULES_END = '<!-- zawaluduo:rules:end -->';
export const RULES_VERSION_MARK = `<!-- zawaluduo:rules:v${RULES_VERSION} -->`;

/** 三条规则各一节：只说判据对应的后果，不解释为什么。 */
export const RULES_SECTION = [
    RULES_BEGIN,
    RULES_VERSION_MARK,
    '## 欠租',
    '',
    '房租每天结算。钱不够时照样扣，余额会变成负数：你欠城主多少，余额就是负多少。欠款不会自动免除，也不会自动加罚息。',
    '',
    '## 失信',
    '',
    '答应别人的事，到期没做到，会记下一次失信。对那个人，你的关系行里会出现半句：你答应过他的事没做。',
    '',
    '## 承诺在身',
    '',
    '答应别人的事可以记进承诺清单。清单里还没了结的事，每天会提醒你一次；到期没做到的，会记下一次失信。',
    RULES_END,
].join('\n');

/** 规则块的版本；没有标记（手写或更早版本）返回 0。 */
export function rulesVersion(text) {
    return managedSectionVersion(text, { name: 'rules', begin: RULES_BEGIN, end: RULES_END });
}

/** 已经有插件管理的规则块了吗（认标记，不认措辞）。 */
export function hasRulesSection(text) {
    return typeof text === 'string' && text.includes(RULES_BEGIN) && text.includes(RULES_END);
}

/**
 * 把规则块并进 `<world>/shared/rules.md` 的现有文本。
 * 复用 citylord 的块管理：块外保留、版本升级只替换块内、重复合并幂等。
 *
 * @returns {{ text: string, changed: boolean, from: number, to: number }}
 */
export function mergeRulesSection(text) {
    return mergeManagedSection(text, {
        name: 'rules',
        version: RULES_VERSION,
        begin: RULES_BEGIN,
        end: RULES_END,
        section: RULES_SECTION,
        emptyHeading: '# 规则',
    });
}

/**
 * 欠租提示（T44）：只在下一次行动回合的 `turnPrompt` 里出现。
 *
 * 判据完全复用现有结算：`settleDaily` 在钱不够交房租时把 `status.money` 压成负数。
 * 这里不追加罚息、不改余额、不做任何动作，只是把负数说出来。
 * 正数/零/坏数据一律不显示；金额最多保留到分，去掉无意义尾零。
 *
 * @param {{money?: number}} status `homes/<id>/status.json`
 * @returns {string} 空串表示不欠租
 */
export function debtLine(status) {
    const money = Number(status?.money);
    if (!Number.isFinite(money) || money >= 0)
        return '';
    const owed = Math.round(Math.abs(money) * 100) / 100;
    if (!(owed > 0))
        return '';
    return `你欠城主 ${owed} 元。`;
}
