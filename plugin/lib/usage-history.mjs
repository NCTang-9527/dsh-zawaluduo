/**
 * T75 尾巴：token 用量按天留存（`usage.json` 的 `days` 字段）。
 *
 * 以前 `usage.json` 只保留当天，跨天 `readUsage()` 归零时旧的一天就被覆盖了，
 * 所以首页只能画「今天」。这里把每天的一份记录按日期存起来，最多留最近 30 天，
 * 再由 `usageTrend()` 取最近 7 个自然日（缺的天补 0）给首页画趋势。
 *
 * 兼容旧格式：旧文件只有顶层 `day/world/residents/kinds`，没有 `days`。
 * `withUsageDay()` 在写新一天之前会先把旧顶层那天搬进 `days`，不丢历史。
 * 顶层仍保留当天的 world/residents/kinds，`readUsage()` 与 token 闸门口径不变。
 */

export const USAGE_HISTORY_MAX_DAYS = 30;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function isRecord(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function usageRecordOf(raw, day) {
    if (!isRecord(raw))
        return undefined;
    if (raw.day === day) {
        return {
            world: isRecord(raw.world) ? raw.world : {},
            residents: isRecord(raw.residents) ? raw.residents : {},
            kinds: isRecord(raw.kinds) ? raw.kinds : {},
        };
    }
    const stored = isRecord(raw.days) ? raw.days[day] : undefined;
    if (!isRecord(stored))
        return undefined;
    return {
        world: isRecord(stored.world) ? stored.world : {},
        residents: isRecord(stored.residents) ? stored.residents : {},
        kinds: isRecord(stored.kinds) ? stored.kinds : {},
    };
}

/**
 * 写一天的用量：把 `record` 记为 `day` 的当天数据，并把旧顶层的日期先迁进 `days`。
 * 返回要整份写回 `usage.json` 的对象；只保留最近 `USAGE_HISTORY_MAX_DAYS` 天。
 */
export function withUsageDay(raw, day, record) {
    const base = isRecord(raw) ? raw : {};
    const days = {};
    if (isRecord(base.days)) {
        for (const [key, value] of Object.entries(base.days)) {
            if (DAY_RE.test(key) && isRecord(value))
                days[key] = value;
        }
    }
    // 旧格式迁移：以前只有顶层当天，写新一天之前先把它存进历史。
    if (DAY_RE.test(String(base.day)) && base.day !== day && isRecord(base.world) && !days[base.day]) {
        days[base.day] = {
            world: base.world,
            residents: isRecord(base.residents) ? base.residents : {},
            kinds: isRecord(base.kinds) ? base.kinds : {},
        };
    }
    const today = {
        world: isRecord(record?.world) ? record.world : {},
        residents: isRecord(record?.residents) ? record.residents : {},
        kinds: isRecord(record?.kinds) ? record.kinds : {},
    };
    days[day] = today;
    const kept = Object.keys(days).sort().slice(-USAGE_HISTORY_MAX_DAYS);
    const trimmed = {};
    for (const key of kept)
        trimmed[key] = days[key];
    return { day, world: today.world, residents: today.residents, kinds: today.kinds, days: trimmed };
}

function dayStart(day) {
    const match = DAY_RE.test(String(day)) ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(day) : null;
    if (!match)
        return undefined;
    return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

/**
 * 最近 `days` 个自然日（含 `today`，从旧到新）的 token 总量。
 * 没记录的天补 0；总量取 `world.total`（与 `/clock` 的 tokens.used 同源）。
 * @returns {Array<{day:string,total:number}>}
 */
export function usageTrend(raw, today, days = 7) {
    const count = Number.isInteger(days) && days > 0 ? Math.min(days, USAGE_HISTORY_MAX_DAYS) : 7;
    const start = dayStart(today);
    if (start === undefined)
        return [];
    const out = [];
    for (let i = count - 1; i >= 0; i--) {
        const day = new Date(start - i * 86_400_000).toISOString().slice(0, 10);
        const record = usageRecordOf(raw, day);
        const total = Number(record?.world?.total);
        out.push({ day, total: Number.isFinite(total) && total >= 0 ? total : 0 });
    }
    return out;
}
