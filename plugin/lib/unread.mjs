/**
 * 未读留言的渲染（T22 / D-55）。
 *
 * 为什么抽出来：这段文字有两个地方用（定时回合 / 对话回合），而且它有一条
 * **容易写错的口径**——只显示最后 3 条，但必须告诉她「总共有多少」。
 * 以前只显示 3 条，未读就会在她眼里永久停在 3，堆到 20 条她也不知道（二阶 §0-9）。
 *
 * 仍然是**只显示、不消费**：她读过才算读过（D 系列既有口径，不做自动已读）。
 */

/** 最多列几条。 */
export const UNREAD_LIMIT = 3;
/** 每条最多多少字。 */
export const UNREAD_CHARS = 200;

/**
 * @param {Array<{from?: string, kind?: string, text?: string}>} messages 未读留言（时间正序）
 * @param {{limit?: number, chars?: number, header?: (count: number) => string, rest?: (count: number) => string}} [options]
 * @returns {string[]} 要拼进提示词的行；没有未读时返回空数组
 */
export function renderUnreadLines(messages, options = {}) {
    const list = Array.isArray(messages) ? messages.filter(Boolean) : [];
    if (!list.length)
        return [];
    const limit = Math.max(1, Number(options.limit) || UNREAD_LIMIT);
    const chars = Math.max(1, Number(options.chars) || UNREAD_CHARS);
    const header = options.header ?? ((count) => `你有 ${count} 条没看：`);
    const restLine = options.rest ?? ((count) => `另外还有 ${count} 条没看（用 mail 一次看完）。`);
    const lines = [header(list.length)];
    for (const message of list.slice(-limit)) {
        const kind = message.kind === 'letter' ? '信' : '当面';
        lines.push(`- ${message.from ?? '某人'}（${kind}）：${String(message.text ?? '').slice(0, chars)}`);
    }
    const rest = list.length - Math.min(list.length, limit);
    if (rest > 0)
        lines.push(restLine(rest));
    return lines;
}
