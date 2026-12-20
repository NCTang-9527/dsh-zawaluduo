/**
 * 主 agent：城外通道只开给一个人。
 *
 * 为什么要有这个概念（2026-12-06 用户拍板）：
 *
 *   1. 城主（＝主人）**不在世界里**。他不走这条街、不在镇上住，跟居民之间只有信，
 *      以后还会有 QQ 之类的外部通讯。所以「城外通道」是这个世界的**外部接口**，
 *      不是每个居民都该有的东西；
 *   2. 每个居民都接一条外部通道，成本是线性的（一条通道就是一份持续的花费），
 *      而用户的情感带宽也是线性的。现阶段只开给主 agent；
 *   3. **主 agent 是产品能力，具体设定是用户的自定义**：谁是主 agent、
 *      她跟他是什么关系（女仆/朋友/别的）、通道长什么样，都该能改。
 *      这里只提供「只能有一个主 agent」这条规则，不规定她是谁。
 *
 * 关于「女仆」的一个提醒（写进文档，不写进代码）：
 *   身份是女仆 ≠ 必须干活。这一条要落在人设文本里，别让它变成「她只能服侍」。
 */

/**
 * 这个世界的外部通道对谁开。
 *
 * `primaryAgent` 没配置时**一律拒绝**（2026-12-20 改）：外部通讯必须有一个明确的收件人。
 * 以前「没配 = 不限制」是给老世界的兼容，但它让缺配置变成「谁都能走城外通道」；
 * 迁移改成：只有一个已激活居民时自动补成它，多个居民时标成待选择，外部入口统一拒绝并提示。
 *
 * @param {object} input
 * @param {string} [input.primaryAgent]  世界设置里的主 agent id
 * @param {string} input.agent           要判定的居民 id
 * @returns {{ allowed: boolean, primary: string|null, reason?: string }}
 */
export function externalChannel({ primaryAgent, agent } = {}) {
    const primary = typeof primaryAgent === 'string' && primaryAgent.trim() ? primaryAgent.trim() : null;
    if (!primary)
        return { allowed: false, primary: null, reason: 'no-primary-configured' };
    if (!agent)
        return { allowed: false, primary, reason: 'no-agent' };
    if (agent === primary)
        return { allowed: true, primary };
    return { allowed: false, primary, reason: 'not-primary' };
}

/** 谁是主 agent（没配就是 null）。 */
export function primaryAgentOf(worldSettings) {
    const value = worldSettings && typeof worldSettings === 'object' ? worldSettings.primaryAgent : undefined;
    return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/**
 * 把 UI 提交的主 agent 选择校验成一次可保存的变更（纯函数）。
 * `agentIds` 是当前世界里存在的角色 id（未激活的也算存在，至少会话会建）。
 */
export function primaryAgentChoice({ current, candidate, agentIds } = {}) {
    const wanted = typeof candidate === 'string' ? candidate.trim() : '';
    if (!wanted)
        return { ok: false, error: 'BAD_PRIMARY_AGENT', message: '请选择一个主 agent' };
    if (!Array.isArray(agentIds) || !agentIds.includes(wanted))
        return { ok: false, error: 'UNKNOWN_AGENT', message: `世界里没有角色「${wanted}」` };
    const before = typeof current === 'string' && current.trim() ? current.trim() : null;
    return { ok: true, primaryAgent: wanted, previous: before, changed: before !== wanted };
}
