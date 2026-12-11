/**
 * 只读窗户的鉴权小件（T04 / D-42）。
 *
 * 为什么单独一个文件：`server/server.mjs` 是个「跑起来就一直跑」的独立服务，
 * 里面最难测的就是鉴权分支（错口令、缺头、非回环无认证）。把纯逻辑抽出来以后，
 * 这些分支可以在单测里直接打，不用起 HTTP。
 */
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

/** 回环地址：只有这些默认允许「不配认证」。 */
export function isLoopbackHost(host) {
    const value = String(host ?? '').trim().toLowerCase();
    return value === '127.0.0.1' || value === 'localhost' || value === '::1' || value === '[::1]';
}

/** 解析 `Authorization: Basic …`；格式不对返回 undefined。 */
export function parseBasicHeader(header) {
    const text = String(header ?? '').trim();
    const match = /^Basic\s+(.+)$/i.exec(text);
    if (!match)
        return undefined;
    let decoded;
    try {
        decoded = Buffer.from(match[1], 'base64').toString('utf8');
    }
    catch {
        return undefined;
    }
    const index = decoded.indexOf(':');
    if (index < 0)
        return undefined;
    return { user: decoded.slice(0, index), password: decoded.slice(index + 1) };
}

/** 生成一条可写进 `auth-file` 的用户记录（scrypt + 随机盐）。 */
export function makeUserRecord(password) {
    const salt = randomBytes(16).toString('hex');
    const hash = scryptSync(String(password), salt, 64).toString('hex');
    return { salt, hash };
}

/** 校验一条用户记录；参数缺失一律 false。 */
export function verifyUserRecord(record, password) {
    if (!record || typeof record.salt !== 'string' || typeof record.hash !== 'string')
        return false;
    let derived;
    try {
        derived = scryptSync(String(password ?? ''), record.salt, 64);
    }
    catch {
        return false;
    }
    const expected = Buffer.from(record.hash, 'hex');
    if (expected.length !== derived.length)
        return false;
    return timingSafeEqual(expected, derived);
}

/**
 * 校验整个 Basic 头。
 *
 * @param {string} header  Authorization 头的原文
 * @param {Record<string, {salt: string, hash: string}>} users
 * @returns {{ok: true, user: string} | {ok: false, reason: string}}
 */
export function verifyBasic(header, users) {
    const parsed = parseBasicHeader(header);
    if (!parsed)
        return { ok: false, reason: 'malformed' };
    const record = users && users[parsed.user];
    if (!record)
        return { ok: false, reason: 'unknown-user' };
    return verifyUserRecord(record, parsed.password) ? { ok: true, user: parsed.user } : { ok: false, reason: 'bad-password' };
}

/**
 * 启动策略：非回环 + 没配认证 = 拒绝启动。
 *
 * @returns {{ok: boolean, reason?: string}}
 */
export function checkBindPolicy({ host, hasAuth, insecure = false }) {
    if (hasAuth)
        return { ok: true };
    if (isLoopbackHost(host))
        return { ok: true };
    if (insecure)
        return { ok: true, warning: '非回环且没有认证（--insecure）：任何人都能看她的日记' };
    return { ok: false, reason: `绑定 ${host} 却没有认证：加 --auth user:pass / --auth-file，或显式 --insecure` };
}
