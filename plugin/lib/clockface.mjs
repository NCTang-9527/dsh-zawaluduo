/**
 * 钟面：她每次醒来时看到的「现在几点、世界第几天、上一次是什么时候」。
 *
 * 为什么单独一个模块：这三样东西全是**字符串生成 + 一个判据**，不需要读写文件，
 * 于是可以拿纯函数单测覆盖（`tests/clockface.test.mjs`）。
 * 放在 `index.js` 里就只能靠真网关跑一遍才知道措辞对不对。
 *
 * 三条定下来的规矩（31 · T3 已定，2026-12-06 用户拍板）：
 *
 *   1. **两层时间**：墙钟（真实日期）+ 世界历（第 N 天）。不再有第三层「经历次数」——
 *      数字会被模型当成目标去研究，和「关系数值面板」是同一个坑（Q2）。
 *   2. **墙钟带星期、不带上午下午**：时间本身是 24 进制，写出「上午 17:00」这种
 *      自相矛盾的组合只是给模型添乱。
 *   3. **间隔分三类**：正常 / 被跳过 / 雾。判据不靠额外记账，靠名册——
 *      调度器每跑一拍就写名册，世界停着时压根没写（Q3）。
 *
 * 关于「雾」的判据，这里比 31 原文多了一条约束，因为原文的写法会把**每天夜里**都判成雾：
 * 日结钟 23:59 跑完、第二天 08:00 再开，间隔 8 小时 ≥ 6 小时，可那不是雾，是她睡了一觉。
 * 所以雾还要求「中间**本来该跑**的拍，名册里一条记录都没有」——
 * 世界停着才会这样；世界在跑、她没上场，那是「被跳过」。
 */

/** 雾的阈值：间隔 ≥ 6 小时才算「不是紧接着的下一轮」。 */
export const FOG_THRESHOLD_MS = 6 * 60 * 60 * 1000;

const WEEKDAYS = {
    Sun: '周日', Mon: '周一', Tue: '周二', Wed: '周三',
    Thu: '周四', Fri: '周五', Sat: '周六',
};

/** 系统时区；拿不到就退回 UTC（和 `index.js` 的 `systemZone()` 同口径）。 */
export function systemZone() {
    try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    }
    catch {
        return 'UTC';
    }
}

function toDate(value) {
    if (value instanceof Date)
        return Number.isNaN(value.getTime()) ? undefined : value;
    if (typeof value === 'number' && Number.isFinite(value))
        return new Date(value);
    if (typeof value === 'string' && value) {
        const at = Date.parse(value);
        return Number.isNaN(at) ? undefined : new Date(at);
    }
    return undefined;
}

/** 拆成时区里的年月日时分与星期。`sv-SE` 的日期格式就是 `YYYY-MM-DD`，省得自己拼。 */
function partsOf(date, timeZone) {
    const zone = timeZone || systemZone();
    const stamp = new Intl.DateTimeFormat('sv-SE', {
        timeZone: zone,
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hour12: false,
    }).format(date);
    // stamp: "2026-12-06 08:00"
    const [dayPart, timePart] = stamp.split(' ');
    const [y, m, d] = dayPart.split('-');
    const [hh, mm] = (timePart || '00:00').split(':');
    const weekday = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short' }).format(date);
    return { y, m, d, hh, mm, day: dayPart, weekday: WEEKDAYS[weekday] || '' };
}

/** 墙钟：`2026-12-06 周六 08:00`。带星期、不带上午下午。 */
export function formatWallClock(date, timeZone) {
    const at = toDate(date);
    if (!at)
        return '';
    const p = partsOf(at, timeZone);
    return `${p.day} ${p.weekday} ${p.hh}:${p.mm}`;
}

/** 时区里的日期键 `YYYY-MM-DD`，和 `index.js` 的 `localDay()` 同口径。 */
export function dayKey(date, timeZone) {
    const at = toDate(date);
    return at ? partsOf(at, timeZone).day : '';
}

/**
 * 世界历：从 `world.json.createdAt` 算「第 N 天」，建世界那天算第 1 天。
 *
 * 为什么不用「经历了多少回合」：Q2 已经否掉——她会去研究那个数字。
 * 天数则不然，它只回答「过了多久」，没有可刷的余地。
 * `createdAt` 缺失或坏掉时返回 `undefined`，调用方就整行不输出，
 * 不要编一个「第 1 天」出来。
 */
export function worldDayNumber(createdAt, now = new Date(), timeZone) {
    const start = toDate(createdAt);
    const at = toDate(now);
    if (!start || !at)
        return undefined;
    const from = Date.parse(`${dayKey(start, timeZone)}T00:00:00Z`);
    const to = Date.parse(`${dayKey(at, timeZone)}T00:00:00Z`);
    if (!Number.isFinite(from) || !Number.isFinite(to))
        return undefined;
    return Math.floor((to - from) / 86400000) + 1;
}

/** 世界历那一行；建世界当天就是「第 1 天」。 */
export function formatWorldDay(createdAt, now = new Date(), timeZone) {
    const day = worldDayNumber(createdAt, now, timeZone);
    return day === undefined ? '' : `第 ${day} 天`;
}

/**
 * 时段（T4.5b）：一天走到哪了。
 *
 * 七档，边界按用户 2026-12-07 的定稿：清晨 5–7、上午 8–10、中午 11–12、
 * 下午 13–16、傍晚 17–18、夜里 19–22、深夜 23–4。
 *
 * 为什么不用 12 小时制前缀：T3 已经否掉「上午 17:00」这种自相矛盾。
 * 为什么单独一行而不是贴在钟点上：时段与钟点是两套粒度，混在一行之后，
 * 将来改边界（17 点算不算傍晚）就得动被 T3 锁过的时间格式。
 *
 * 只接受 0–23 的整点；坏输入返回空串，调用方就整行不输出。
 */
export function timeOfDay(hour) {
    // `Number(null)` 和 `Number('')` 都是 0——会把「没时间」说成「深夜」，先挡掉。
    if (hour === null || hour === undefined || typeof hour === 'boolean' || (typeof hour === 'string' && !hour.trim()))
        return '';
    const n = Number(hour);
    if (!Number.isFinite(n))
        return '';
    const h = Math.floor(n);
    if (h < 0 || h > 23)
        return '';
    if (h >= 5 && h <= 7)
        return '清晨';
    if (h >= 8 && h <= 10)
        return '上午';
    if (h >= 11 && h <= 12)
        return '中午';
    if (h >= 13 && h <= 16)
        return '下午';
    if (h >= 17 && h <= 18)
        return '傍晚';
    if (h >= 19 && h <= 22)
        return '夜里';
    return '深夜';
}

/** 时区里的整点（0–23）。拿不到就 undefined——不要编一个「此刻」。 */
export function clockHour(date, timeZone) {
    const at = toDate(date);
    if (!at)
        return undefined;
    const hh = Number(partsOf(at, timeZone).hh);
    if (!Number.isFinite(hh))
        return undefined;
    // 少数 ICU 在 hour12:false 下把午夜给成 24；归一化到 0，别让「24:00」掉到时段外。
    return hh % 24;
}

/**
 * 人话时长：`2 天 14 小时`。
 *
 * 用户明确要求用这种相对表述而不是「12-03 到 12-06」——
 * 每次唤醒本来就带着当前时间，再给一段区间只是重复。
 */
export function humanizeGap(ms) {
    if (!Number.isFinite(ms) || ms <= 0)
        return '一会儿';
    // 向下取整：30 秒说成「1 分钟」会显得世界刚停过一分钟，其实只是一眨眼。
    const minutes = Math.floor(ms / 60000);
    if (minutes < 1)
        return '一会儿';
    if (minutes < 60)
        return `${minutes} 分钟`;
    const hours = Math.floor(minutes / 60);
    const restMinutes = minutes % 60;
    if (hours < 24)
        return restMinutes ? `${hours} 小时 ${restMinutes} 分钟` : `${hours} 小时`;
    const days = Math.floor(hours / 24);
    const restHours = hours % 24;
    return restHours ? `${days} 天 ${restHours} 小时` : `${days} 天`;
}

/** 指一个时刻：`今天 12:30` / `昨天 19:00` / `12-03 19:00`（跨年就带上年份）。 */
export function describeMoment(date, now = new Date(), timeZone) {
    const at = toDate(date);
    const ref = toDate(now);
    if (!at)
        return '';
    const p = partsOf(at, timeZone);
    const r = partsOf(ref || at, timeZone);
    const clock = `${p.hh}:${p.mm}`;
    if (p.day === r.day)
        return `今天 ${clock}`;
    const yesterday = new Date(Date.parse(`${r.day}T00:00:00Z`) - 86400000);
    if (p.day === dayKey(yesterday, 'UTC'))
        return `昨天 ${clock}`;
    if (p.y === r.y)
        return `${p.m}-${p.d} ${clock}`;
    return `${p.y}-${p.m}-${p.d} ${clock}`;
}

const REASON_TEXT = {
    'no-session': '没有可用的会话',
    'not-activated': '你还没被唤醒过',
    'already-done': '那一拍已经跑过了',
    'wake-failed': '没叫醒',
    'slot-done': '那一拍已经跑过了',
    'token-limit': '那天的额度用完了',
    'manual-quota': '城主今天点的次数用完了',
};

function reasonText(reason) {
    const key = String(reason ?? '').toLowerCase();
    return REASON_TEXT[key] ?? (key ? `原因：${reason}` : '没有可用的会话');
}

/**
 * 三类间隔的判据（31 · T3.2）。
 *
 * @param {object} input
 * @param {Date|string|number} input.now           现在
 * @param {Date|string|number} [input.lastSeenAt]  上一次**真的有过回合**的时刻（Q3：不按 slot 算，日结钟也算）
 * @param {Array} [input.missed]  `lastSeenAt` 到 `now` 之间**本来该跑**的拍，每条
 *                                `{ at, slot, status?, reason? }`；`status` 是名册里这一拍对她的记录，
 *                                名册里没有这条就留空
 * @param {string} [input.timeZone]
 * @param {number} [input.thresholdMs]
 * @returns {{ kind: 'first'|'normal'|'skipped'|'fog', gapMs: number, text: string, since?: string }}
 */
export function describeGap(input = {}) {
    const { now = new Date(), lastSeenAt, timeZone } = input;
    const thresholdMs = Number.isFinite(input.thresholdMs) ? input.thresholdMs : FOG_THRESHOLD_MS;
    const missed = Array.isArray(input.missed) ? input.missed.filter(Boolean) : [];
    const at = toDate(now) ?? new Date();
    const last = toDate(lastSeenAt);

    if (!last) {
        return { kind: 'first', gapMs: 0, text: '这是你第一次醒来。' };
    }

    const gapMs = Math.max(0, at.getTime() - last.getTime());
    const since = describeMoment(last, at, timeZone);

    // 名册里**有**这一拍 → 世界在跑，是她没上场。
    const traced = missed.filter((item) => item.status);
    if (traced.length) {
        const latest = traced[traced.length - 1];
        if (latest.status === 'ran')
            return { kind: 'normal', gapMs, since, text: `上一次是${since}。` };
        const when = latest.at ? describeMoment(latest.at, at, timeZone) : since;
        return {
            kind: 'skipped',
            gapMs,
            since,
            text: `${when} 那一轮你没赶上（${reasonText(latest.reason)}）。`,
        };
    }

    // 名册里**一条都没有**，而且中间确实有该跑的拍、间隔也够长 → 雾。
    // 没有 `missed` 就说明「这中间本来就没有拍」，那是睡了一觉，不是雾。
    if (missed.length && gapMs >= thresholdMs) {
        return {
            kind: 'fog',
            gapMs,
            since,
            text: `你上一次醒着是 ${since}。之后 ${humanizeGap(gapMs)}，浓雾盖住了世界——`
                + '那段时间你什么都做不了，也没发生任何事，不算你过的日子。雾是城主散的。',
        };
    }

    return { kind: 'normal', gapMs, since, text: `上一次是${since}。` };
}

/**
 * 一整个「【时间】」段。
 *
 * 恒定的东西（世界历格式、星期）在这里一次成型，变的东西（墙钟、间隔）每轮重算。
 * 拼出来大概 3 行、60 字，进 user message 而不是 system prompt——
 * 它每轮都变，塞进 system prompt 反而会让缓存失效（13 §4.1 的分层原则）。
 */
export function renderTimeBlock({ now = new Date(), createdAt, lastSeenAt, missed, timeZone } = {}) {
    const lines = ['【时间】'];
    const wall = formatWallClock(now, timeZone);
    if (wall)
        lines.push(`墙钟：${wall}`);
    const worldDay = formatWorldDay(createdAt, now, timeZone);
    if (worldDay)
        lines.push(`世界：${worldDay}`);
    // T4.5b：一天走到哪了。单独一行，粒度与钟点分开（见 `timeOfDay()` 的注释）。
    const part = timeOfDay(clockHour(now, timeZone));
    if (part)
        lines.push(`此刻：${part}`);
    const gap = describeGap({ now, lastSeenAt, missed, timeZone });
    lines.push('');
    lines.push(gap.text);
    return { text: lines.join('\n'), kind: gap.kind, gapMs: gap.gapMs };
}
