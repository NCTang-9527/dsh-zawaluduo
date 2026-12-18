/**
 * 回合提示词的「来源」（MessageSource）小工具。
 *
 * 为什么单独一个：DSH 的 Chat 界面按 `user/message` 的 `source.kind` 决定怎么画：
 *   - `kind: 'user'` → 普通人发的消息，渲染成一个大文字气泡；
 *   - 其它 kind（`schedule` 等）→ 非人工的轮次触发，渲染成默认收起的
 *     「自动化任务」通知行（展开才看见完整模型可见正文）。
 *
 * 我们以前把「行动钟 / 日结钟 / 观察者编年史」的长提示词也标成 `user`，于是 Chat 里
 * 一条条全是几千字的气泡。这里把**自动跑的**回合改成 `schedule`，让它们按 DSH 自己的
 * 通知样式收录；真人在 `/agent-say` / IM 里说的话仍然走 `user`，照旧是气泡。
 *
 * 还附上 `form: 'notice'` + `summary`：同一条消息若落在非 waking 的 context 行里，
 * 折叠行会显示 summary 那句人话（而不是一整段正文）。这只是给 UI 的提示，不改 content。
 */

export const WAKE_SOURCE_SUMMARY_MAX = 120;

/**
 * @param {'slot'|'summary'|'chronicle'|'manual'|string} kind 回合种类
 * @param {string} [detail] 折叠行的一句摘要
 * @returns {object|undefined} 要传给用户消息的 source；undefined = 保持默认（user）
 */
export function wakeSourceFor(kind, detail = '') {
    const summary = String(detail ?? '').replace(/\s+/g, ' ').trim().slice(0, WAKE_SOURCE_SUMMARY_MAX);
    if (kind === 'slot' || kind === 'summary' || kind === 'chronicle' || kind === 'schedule')
        return { kind: 'schedule', ...(summary ? { form: 'notice', summary } : {}) };
    if (kind === 'manual')
        return { kind: 'zawaluduo-manual', ...(summary ? { form: 'notice', summary } : {}) };
    return undefined;
}

/**
 * 「城主来信」拆成两条时，那条**上下文**消息（非 user source）的 source。
 * 后面紧跟的那条 user 消息只放来信原文——这样 Chat 的气泡就只有人话，几千字的
 * 背景/记忆/规则退到默认收起的「上下文注入」行里。
 */
export function userTurnContextSource(text) {
    const oneLine = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const summary = (oneLine ? `城主来信：${oneLine}` : '城主来信').slice(0, WAKE_SOURCE_SUMMARY_MAX);
    return { kind: 'zawaluduo-context', form: 'notice', summary };
}
