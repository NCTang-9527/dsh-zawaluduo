/**
 * 插件侧审计（T2.8）：把「能动世界根基的操作」记下来。
 *
 * 为什么要有：网关那边早就有审计（`gateway/server.mjs` 的 `audit()`），
 * 但**控制台**这一侧没有——建世界、删角色、改上限、手动开钟、调额度，
 * 这些是「创世」级别的动作，一旦做错，账对不上也查不出是谁改的。
 *
 * 尤其是「恢复只能改上限」（T2.8）：世界跑不动时唯一被允许的救援动作就是把
 * 额度调高，那它必须留痕——否则「谁把额度从 3 调到 300」永远查不到。
 *
 * 格式刻意和网关的审计一致（`audit/YYYY-MM-DD.jsonl`，每行一条 JSON，带 `at`），
 * 这样排错时只需要看一个目录，不用记两套格式。
 *
 * 零依赖、纯函数 + 一次追加。
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

// T11.5：审计目录（`<root>/audit/<day>.jsonl`）归 layout 管，网关读的是同一个目录
import { auditDir as layoutAuditDir, auditFile as layoutAuditFile } from './layout.mjs';

/**
 * 哪些动作算「创世」级别，必须审计。
 *
 * 判断标准：**做错了要么不可逆，要么改了世界的规则**。
 * 普通的读写文件、发说说、点小钟这些不进——否则审计会被噪声淹掉，
 * 真出事时反而找不到关键那条。
 */
export const GENESIS_ACTIONS = new Set([
    'world.create',        // 建世界（含首个居民）
    'world.delete',        // 删世界
    'agent.create',        // 建角色
    'agent.delete',        // 删角色（不可逆：家、日记、相册一起走）
    'agent.model',         // 改角色模型（改了就是换了个「她」）
    'budget.raise',        // 调高额度（T2.8：世界跑不动时唯一被允许的救援动作）
    'budget.set',          // 设额度
    'clock.run',           // 手动开钟（会真花钱）
    'schedule.run',        // 城主小钟（会真花钱）
    'token.limit',         // 改 token 上限
    'reconnect.toggle',    // 开关自动续接（会自动花钱）
    'world.start',         // 启动世界（会起服务）
    'world.stop',          // 停止世界
    // T34 升格：把一条编年史永久搬进 `shared/lore/`。写进去就是世界设定，
    // 会进之后所有居民的提示词；以前 `auditGenesis` 因为不在清单里而静默丢弃。
    'chronicle.promote',
]);

/** 这个动作要不要审计。 */
export function needsAudit(action) {
    return GENESIS_ACTIONS.has(action);
}

export function auditDir(root) {
    return layoutAuditDir(root);
}

export function auditFile(root, day) {
    return layoutAuditFile(root, day);
}

/**
 * 追加一条审计。
 *
 * @param {string} root
 * @param {object} entry  `{ action, world?, agent?, by?, before?, after?, note? }`
 * @returns 写入的记录，或 undefined（根目录没配）
 */
export function audit(root, entry) {
    if (!root || !entry || !entry.action)
        return undefined;
    const at = new Date().toISOString();
    const record = { at, kind: 'plugin', ...entry };
    const file = auditFile(root, at.slice(0, 10));
    try {
        mkdirSync(dirname(file), { recursive: true });
        appendFileSync(file, `${JSON.stringify(record)}\n`, 'utf8');
    }
    catch {
        return undefined; // 审计失败不影响主流程，和网关一致
    }
    return record;
}

/** 读某天的审计。 */
export function readAudit(root, day) {
    try {
        const text = readFileSync(auditFile(root, day), 'utf8');
        const out = [];
        for (const line of text.split('\n')) {
            const raw = line.trim();
            if (!raw)
                continue;
            try {
                out.push(JSON.parse(raw));
            }
            catch { /* 坏行跳过 */ }
        }
        return out;
    }
    catch {
        return [];
    }
}

/** 有审计的日子，新的在前。 */
export function auditDays(root, limit = 30) {
    try {
        return readdirSync(auditDir(root))
            .filter((name) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name))
            .map((name) => name.slice(0, -6))
            .sort()
            .reverse()
            .slice(0, limit);
    }
    catch {
        return [];
    }
}

/**
 * 额度变动的审计条目（T2.8 「恢复只能改上限」）。
 *
 * 单独一个函数是因为它是**唯一**被允许的救援动作，值得把它记清楚：
 * 改之前多少、改之后多少、有没有说是为了救场。
 */
export function budgetAudit({ world, field, before, after, reason }) {
    const raised = Number(after) > Number(before);
    return {
        action: raised ? 'budget.raise' : 'budget.set',
        world,
        field,
        before: before ?? null,
        after: after ?? null,
        ...(reason ? { note: reason } : {}),
    };
}
