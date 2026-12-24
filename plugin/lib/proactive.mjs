/**
 * 主 agent 主动消息（C 系列）的纯逻辑。
 *
 * 口径（用户 2026-12-24 定）：
 *   - 「给用户发消息」不是「回合」：不耗 AP、不 openTurn、不写 turn 事件、不进名册；
 *   - 频率由用户配置：每天最多几条、最小间隔、静默时段；
 *   - 只有该世界的 primaryAgent 能发（网关/插件都校验）；
 *   - 消息落 `homes/<id>/outbox/<day>.jsonl`，`kind: 'owner-message'`；
 *     已有的 `to-lord`（世界里的信，没 kind 字段）不受影响。
 *
 * 本模块只做纯计算与文件读取，不发消息、不写 outbox（写盘在 gateway/server.mjs）。
 */
import { existsSync, readFileSync } from 'node:fs';
import { outboxFile } from './layout.mjs';

/** 默认值：开；每天 3 条；间隔 60 分钟；北京时间 23:00–07:00 静默。 */
export const PROACTIVE_DEFAULTS = Object.freeze({
    enabled: true,
    maxPerDay: 3,
    minIntervalMin: 60,
    quietHours: Object.freeze(['23:00', '07:00']),
});

export const OWNER_MESSAGE_KIND = 'owner-message';
export const OWNER_MESSAGE_MAX_CHARS = 500;

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const clampInt = (value, min, max, fallback) => {
    const n = Number(value);
    if (!Number.isFinite(n))
        return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
};

/** 把 settings.proactive 归一。坏值回默认，永不抛。 */
export function normalizeProactive(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    let quiet = PROACTIVE_DEFAULTS.quietHours;
    const rawQuiet = src.quietHours;
    if (Array.isArray(rawQuiet)) {
        const pair = rawQuiet.map((item) => String(item ?? '').trim());
        if (pair.length === 0)
            quiet = []; // 空数组 = 关闭静默时段
        else
            quiet = pair.length === 2 && pair.every((item) => HHMM.test(item)) ? pair : [...PROACTIVE_DEFAULTS.quietHours];
    }
    else if (typeof rawQuiet === 'string') {
        const pair = rawQuiet.split(/[-~,，\s]+/).map((item) => item.trim()).filter(Boolean);
        quiet = pair.length === 2 && pair.every((item) => HHMM.test(item)) ? pair : [...PROACTIVE_DEFAULTS.quietHours];
    }
    else if (rawQuiet === null) {
        quiet = []; // 显式 null = 关闭静默时段
    }
    return {
        enabled: src.enabled !== false,
        maxPerDay: clampInt(src.maxPerDay, 0, 20, PROACTIVE_DEFAULTS.maxPerDay),
        minIntervalMin: clampInt(src.minIntervalMin, 0, 1440, PROACTIVE_DEFAULTS.minIntervalMin),
        quietHours: quiet,
    };
}

/** 本地日（与 world.mjs 的 today() 同口径：sv-SE → YYYY-MM-DD）。 */
export function localDayOf(now = new Date()) {
    return new Intl.DateTimeFormat('sv-SE').format(now instanceof Date ? now : new Date(now));
}

export function shiftDay(day, delta) {
    const base = Date.parse(`${day}T00:00:00Z`);
    if (!Number.isFinite(base))
        return day;
    return new Date(base + delta * 86400000).toISOString().slice(0, 10);
}

/** 北京时间的 HH:MM（静默时段按主人所在地算；VM 系统时区是 UTC，不能用本地时间）。 */
export function hhmmInShanghai(now = new Date()) {
    const d = now instanceof Date ? now : new Date(now);
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d);
    const hour = parts.find((p) => p.type === 'hour')?.value ?? '00';
    const minute = parts.find((p) => p.type === 'minute')?.value ?? '00';
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/** hhmm 是否落在 [start,end) 里；支持跨午夜（如 23:00–07:00）。 */
export function isQuietHours(hhmm, quietHours) {
    if (!Array.isArray(quietHours) || quietHours.length !== 2)
        return false;
    const [start, end] = quietHours;
    if (!HHMM.test(start) || !HHMM.test(end) || start === end)
        return false;
    if (start < end)
        return hhmm >= start && hhmm < end;
    return hhmm >= start || hhmm < end;
}

/** 新消息的稳定 id（operationId 也用它）。 */
export function newOwnerMessageId(now = new Date(), rand = Math.random) {
    const t = (now instanceof Date ? now : new Date(now)).getTime().toString(36);
    return `om-${t}-${rand().toString(36).slice(2, 8)}`;
}

/** 读某天 outbox 里的 owner-message 记录（坏行跳过）。 */
function readOutboxFile(file) {
    if (!existsSync(file))
        return [];
    const out = [];
    let text = '';
    try {
        text = readFileSync(file, 'utf8');
    }
    catch {
        return [];
    }
    for (const line of text.split('\n')) {
        const raw = line.trim();
        if (!raw)
            continue;
        try {
            const item = JSON.parse(raw);
            if (item && typeof item === 'object' && item.kind === OWNER_MESSAGE_KIND)
                out.push(item);
        }
        catch { /* 坏行跳过 */ }
    }
    return out;
}

/**
 * 读最近几天的主动消息（默认今天 + 昨天，用于每日上限与最小间隔；按 at 升序）。
 * 主人信箱用 daysBack=6 看最近一周。
 */
export function readOwnerMessages(root, world, agent, now = new Date(), daysBack = 1) {
    const day = localDayOf(now);
    const days = [];
    for (let i = Math.max(1, daysBack); i >= 0; i -= 1)
        days.push(shiftDay(day, -i));
    const out = [];
    for (const d of days) {
        for (const item of readOutboxFile(outboxFile(root, world, agent, d)))
            out.push(item);
    }
    return out.filter((item) => typeof item.at === 'string' && Number.isFinite(Date.parse(item.at)))
        .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/**
 * 发之前检查：开没开、今天发了几条、离上一条多久、是不是静默时段。
 * @returns {{ok: true, remaining: number, usedToday: number} | {ok: false, status: number, code: string, message: string}}
 */
export function checkProactive({ settings, messages = [], now = new Date() } = {}) {
    const s = normalizeProactive(settings);
    if (!s.enabled)
        return { ok: false, status: 403, code: 'PROACTIVE_DISABLED', message: '主人关闭了主动消息（控制台 → 设置 → 主动消息）。' };
    const hhmm = hhmmInShanghai(now);
    if (isQuietHours(hhmm, s.quietHours))
        return { ok: false, status: 429, code: 'QUIET_HOURS', message: `现在是主人的静默时段（北京时间 ${s.quietHours[0]}–${s.quietHours[1]}），先别发；可以等到白天。` };
    const today = localDayOf(now);
    const ownerMessages = (messages || []).filter((item) => item && item.kind === OWNER_MESSAGE_KIND && typeof item.at === 'string' && Number.isFinite(Date.parse(item.at)));
    const usedToday = ownerMessages.filter((item) => localDayOf(new Date(item.at)) === today).length;
    if (usedToday >= s.maxPerDay)
        return { ok: false, status: 429, code: 'PROACTIVE_LIMIT', message: `今天已经给主人发了 ${usedToday} 条，达到上限（每天 ${s.maxPerDay} 条）。` };
    if (s.minIntervalMin > 0 && ownerMessages.length) {
        const last = Math.max(...ownerMessages.map((item) => Date.parse(item.at)));
        const elapsed = now.getTime() - last;
        if (elapsed < s.minIntervalMin * 60000) {
            const wait = Math.ceil((s.minIntervalMin * 60000 - elapsed) / 60000);
            return { ok: false, status: 429, code: 'PROACTIVE_COOLDOWN', message: `离上一条主动消息还不到 ${s.minIntervalMin} 分钟，约 ${wait} 分钟后再发。` };
        }
    }
    return { ok: true, remaining: s.maxPerDay - usedToday, usedToday };
}

/** data/owner-inbox.json：已读 + 投递状态（按消息 id）。 */
export function normalizeOwnerInboxState(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const read = {};
    const delivery = {};
    if (src.read && typeof src.read === 'object') {
        for (const [id, value] of Object.entries(src.read)) {
            if (value === true)
                read[id] = true;
        }
    }
    if (src.delivery && typeof src.delivery === 'object') {
        for (const [id, value] of Object.entries(src.delivery)) {
            if (value && typeof value === 'object')
                delivery[id] = value;
        }
    }
    return { version: 1, read, delivery };
}

/** 主人信箱视图：消息 + 已读 + 投递状态（新的在前）。 */
export function inboxView(messages, state) {
    const s = normalizeOwnerInboxState(state);
    return (messages || []).map((item) => ({
        id: item.id,
        at: item.at,
        text: item.text,
        read: s.read[item.id] === true,
        delivery: s.delivery[item.id] || { status: 'pending' },
    })).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** 主 agent 的已绑定私聊（投递目标）。 */
export function ownerChatTargets(config, world, agent) {
    const bindings = Array.isArray(config?.bindings) ? config.bindings : [];
    return [...new Set(bindings
        .filter((b) => b && b.world === world && b.agent === agent && typeof b.chatKey === 'string' && b.chatKey)
        .map((b) => b.chatKey))];
}

/**
 * 给主 agent 的提示词那一句（只在启用了主动消息时加）。
 * 世界内口吻：不写 QQ / 控制台 / 行动值 / 回合 / 上限——那些一进提示词，
 * 模型就会照着说成「中转桥那边收到…不花行动值…」。
 */
export function proactivePromptLine(settings) {
    const s = normalizeProactive(settings);
    if (!s.enabled || s.maxPerDay <= 0)
        return '';
    return '有话想对主人说时，可以用 tell_owner 说一句——像平常说话那样，不用解释这个工具。';
}
