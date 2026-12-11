/**
 * 居民 token 的读写与轮换（T02c / D-40）。
 *
 * 为什么单独一个文件：token 是「认人」的唯一依据，而轮换要同时改**两份**文件
 * （网关看的 `tokens/<id>.token`、agent 看的 `homes/<id>/.gateway-token`）——
 * 两份不一致的症状是「一直 401」，而两份文件都长得正常，最难查。
 * 所以顺序、原子写、失败回滚都收在这里，网关和脚本共用同一段逻辑。
 *
 * 轮换顺序（每一步崩溃都不会把人锁在门外）：
 *   1. 旧值写成 `<id>.token.prev`，并在 `rotation.json` 记 graceUntil（旧 token 继续可用）；
 *   2. 新值原子写进 `<id>.token`（网关立刻认新的）；
 *   3. 新值原子写进 `homes/<id>/.gateway-token`（agent 下次调用就用新的）。
 * 崩在第 1 步：什么都没变。崩在第 2 步：新旧都可用。崩在第 3 步：新旧都可用，重跑一次即可。
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
    existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync, chmodSync, unlinkSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { homeDir } from '../plugin/lib/layout.mjs';

/** 常量时间比较：长度不同直接 false（timingSafeEqual 要求等长）。 */
export function sameToken(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string')
        return false;
    const left = Buffer.from(a, 'utf8');
    const right = Buffer.from(b, 'utf8');
    if (left.length !== right.length)
        return false;
    return timingSafeEqual(left, right);
}

/** token 文件名的形状：`<id>.token` / `<id>.token.prev`。 */
const CURRENT = /^(.+)\.token$/;
const PREVIOUS = /^(.+)\.token\.prev$/;

function readTrimmed(file) {
    try {
        return readFileSync(file, 'utf8').trim();
    }
    catch {
        return '';
    }
}

/** `rotation.json`：`{ "<id>": { rotatedAt, graceUntil } }`；坏了就当没有。 */
export function readRotation(tokenDir) {
    try {
        const raw = JSON.parse(readFileSync(join(tokenDir, 'rotation.json'), 'utf8'));
        return raw && typeof raw === 'object' ? raw : {};
    }
    catch {
        return {};
    }
}

/**
 * 把 token 目录读成 `token → agent id` 的表。
 *
 * 现行 token 一定收；`.prev` 只在宽限期内收（宽限期过了就不认，文件由 sweep 删）。
 *
 * @param {{tokenDir: string, now?: () => number}} options
 * @returns {Map<string, string>}
 */
export function readTokenStore({ tokenDir, now = () => Date.now() }) {
    const map = new Map();
    if (!existsSync(tokenDir))
        return map;
    const rotation = readRotation(tokenDir);
    let names = [];
    try {
        names = readdirSync(tokenDir);
    }
    catch {
        return map;
    }
    const at = now();
    for (const name of names) {
        const current = CURRENT.exec(name);
        if (current) {
            const value = readTrimmed(join(tokenDir, name));
            if (value)
                map.set(value, current[1]);
            continue;
        }
        const previous = PREVIOUS.exec(name);
        if (previous) {
            const grace = rotation[previous[1]]?.graceUntil;
            if (!(typeof grace === 'number' && grace > at))
                continue;
            const value = readTrimmed(join(tokenDir, name));
            if (value)
                map.set(value, previous[1]);
        }
    }
    return map;
}

/** 原子写 + 权限收紧；同目录临时文件再 rename（跨卷才需要复制）。 */
function writeAtomic(file, text, mode) {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.tmp-${process.pid}`;
    writeFileSync(tmp, text, { mode });
    try {
        chmodSync(tmp, mode);
    }
    catch { /* Windows 上 chmod 只动只读位，忽略 */ }
    renameSync(tmp, file);
}

/** 尽力把目录收紧到 0700、文件 0600；Windows 需要 `icacls`，见 docs/06 §4。 */
export function tightenPermissions(tokenDir) {
    try {
        chmodSync(tokenDir, 0o700);
    }
    catch { /* 忽略 */ }
    try {
        for (const name of readdirSync(tokenDir))
            chmodSync(join(tokenDir, name), 0o600);
    }
    catch { /* 忽略 */ }
}

/**
 * 轮换一个居民的 token。
 *
 * @param {object} options
 * @param {string} options.root          世界根
 * @param {string} options.world         世界 id
 * @param {string} options.agent         居民 id
 * @param {number} [options.graceMinutes] 旧 token 的宽限分钟数，默认 1440（24h）
 * @param {() => number} [options.now]
 * @returns {{ok: true, agent: string, token: string, tokenFile: string, homeFile: string, graceUntil: number}}
 */
export function rotateToken({ root, world, agent, graceMinutes = 1440, now = () => Date.now() }) {
    const tokenDir = join(root, 'tokens');
    const tokenFile = join(tokenDir, `${agent}.token`);
    const prevFile = join(tokenDir, `${agent}.token.prev`);
    const homeToken = join(homeDir(root, world, agent), '.gateway-token');
    const old = readTrimmed(tokenFile);
    const next = randomBytes(24).toString('hex');
    const at = now();
    const graceUntil = at + Math.max(0, graceMinutes) * 60_000;

    mkdirSync(tokenDir, { recursive: true });

    // 1) 旧值进 prev（带宽限期），失败就整体放弃——此时还没动现行 token
    if (old) {
        writeAtomic(prevFile, `${old}\n`, 0o600);
        const rotation = readRotation(tokenDir);
        rotation[agent] = { rotatedAt: new Date(at).toISOString(), graceUntil };
        writeAtomic(join(tokenDir, 'rotation.json'), `${JSON.stringify(rotation, null, 2)}\n`, 0o600);
    }

    // 2) 现行 token
    try {
        writeAtomic(tokenFile, `${next}\n`, 0o600);
    }
    catch (error) {
        // 回到旧值（旧值还在 prev 里，但现行文件不能留半截）
        if (old)
            writeAtomic(tokenFile, `${old}\n`, 0o600);
        throw error;
    }

    // 3) agent 侧
    try {
        writeAtomic(homeToken, `${next}\n`, 0o600);
    }
    catch (error) {
        // agent 侧失败：把现行 token 还原，旧值继续有效，调用方看到明确的错误
        if (old)
            writeAtomic(tokenFile, `${old}\n`, 0o600);
        throw error;
    }

    tightenPermissions(tokenDir);
    return { ok: true, agent, token: next, tokenFile, homeFile: homeToken, graceUntil };
}

/**
 * 清掉过期宽限的 `.prev`，并返回删了几个。
 * 启动时跑一次即可；运行中不认过期 prev（readTokenStore 按 graceUntil 判）。
 */
export function sweepExpiredTokens({ tokenDir, now = () => Date.now() }) {
    if (!existsSync(tokenDir))
        return 0;
    const rotation = readRotation(tokenDir);
    const at = now();
    let removed = 0;
    for (const name of readdirSync(tokenDir)) {
        const previous = PREVIOUS.exec(name);
        if (!previous)
            continue;
        const grace = rotation[previous[1]]?.graceUntil;
        if (typeof grace === 'number' && grace > at)
            continue;
        try {
            unlinkSync(join(tokenDir, name));
            delete rotation[previous[1]];
            removed += 1;
        }
        catch { /* 删不掉就算了，下次再来 */ }
    }
    if (removed) {
        try {
            writeAtomic(join(tokenDir, 'rotation.json'), `${JSON.stringify(rotation, null, 2)}\n`, 0o600);
        }
        catch { /* 忽略 */ }
    }
    return removed;
}

/** 只给诊断用：token 的短指纹，日志里别打明文。 */
export function fingerprint(token) {
    return createHash('sha256').update(String(token)).digest('hex').slice(0, 8);
}
