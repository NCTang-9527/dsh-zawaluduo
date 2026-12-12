/**
 * 提示词与控制台共用的经济文案（T16 / T19）。
 *
 * 为什么单独一个文件：这两句文案都有「算错就是骗人」的性质——
 * 「米缸空了」说错了她会以为自己还有饭；结余预览算错了主人会照着错的数配经济。
 * 所以它们是**纯函数**，由单测钉住，而不是散在 `index.js` 的字符串拼接里。
 */

/**
 * 肚子那一行（T19 / D-53）。
 *
 * 口径（这是唯一会真的出现的一种读法）：`mealsPerTurn` 默认 1，
 * 所以「0 < 米 < 1」永远不成立。这里按「最多只够这一顿」判 `rice <= mealsPerTurn`，
 * 否则这行提示永远不会出现，等于白写。
 *
 * - 米 0：**事实**——「米缸空了」；
 * - 0 < 米 ≤ 一顿：「还剩 N 袋」——预警，吃完这顿就没了；
 * - 够吃：**什么都不说**。每天三拍都念一遍「你还剩 3 袋米」是噪声，不是压力。
 *
 * 不进 `userTurnPrompt`：对话回合不该加生存压力（D-53）。
 *
 * @param {{rice?: number}} status  `status.json`
 * @param {{mealsPerTurn?: number}} economy 生效中的经济参数
 * @returns {string} 空串表示不显示
 */
export function hungerLine(status, economy = {}) {
    const rice = Math.max(0, Number(status?.rice) || 0);
    const perTurn = Math.max(1, Math.round(Number(economy?.mealsPerTurn) || 1));
    if (rice <= 0)
        return '【肚子】米缸空了。';
    if (rice <= perTurn)
        return `【肚子】还剩 ${rice} 袋米。`;
    return '';
}

/**
 * 控制台「设置 → 商店与经济」下面那一行预览（T16）。
 *
 * ```
 * 按当前设置：一天 3 拍，吃 3 袋（¥15），房租 ¥3，零花 ¥50，结余约 ¥32
 * ```
 *
 * 「结余」= 零花 − 饭钱 − 房租。它是**按天**的稳态估算，不含买邮票、送礼这些
 * 一次性支出——预览只回答「这个配置能不能活下去」。
 */
export function economyPreview(economy = {}, { beatsPerDay = 3 } = {}) {
    const beats = Math.max(1, Math.round(Number(beatsPerDay) || 1));
    const mealsPerTurn = Math.max(0, Math.round(Number(economy?.mealsPerTurn) || 0));
    const ricePrice = Number(economy?.ricePrice) || 0;
    const rentPerDay = Number(economy?.rentPerDay) || 0;
    const allowance = Number(economy?.allowance) || 0;
    const bags = beats * mealsPerTurn;
    const mealCost = Math.round(bags * ricePrice * 100) / 100;
    const balance = Math.round((allowance - mealCost - rentPerDay) * 100) / 100;
    const sign = balance >= 0 ? '结余约' : '缺口约';
    return `按当前设置：一天 ${beats} 拍，吃 ${bags} 袋（¥${mealCost}），房租 ¥${rentPerDay}，零花 ¥${allowance}，${sign} ¥${Math.abs(balance)}`;
}
