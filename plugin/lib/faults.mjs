/**
 * 故障登记簿（T31 / D-19）。
 *
 * 为什么要有这个文件：这个项目里最贵的一类 bug 是**静默的**——
 * 「超时那一拍没结算」「抄本没写进去」「编年史生成失败」，全都只往 `console.error`
 * 打一行，重启一次就没了。等到对账对不上时，已经查不出是哪天开始错的。
 *
 * 所以这里定三条：
 *   1. **每个故障一个 `key`**（`turn:close`、`memory:inject`、`chronicle:write`…），
 *      同一个 key 只留最新一条——它回答的是「现在还坏不坏」，不是「历史上坏过几次」；
 *   2. **写到盘上**（`<root>/data/faults.json`），进程重启还在；
 *   3. **`/health` 与 `doctor.mjs` 共用这一份**，不做两套口径。
 *
 * 不记的东西：可以预期的拒绝（`NO_MONEY`、`NOT_HERE`）不是故障，是规则在干活。
 */
import { existsSync } from 'node:fs';

import { readJson, writeJson } from './store.mjs';
import { faultsFile } from './layout.mjs';

/** 最多留多少条：故障是信号，不是日志；50 条足够看出「哪儿坏了」。 */
export const MAX_FAULTS = 50;

function read(root) {
    const raw = readJson(faultsFile(root));
    if (!raw || !Array.isArray(raw.items))
        return { schemaVersion: 1, items: [] };
    return { schemaVersion: 1, ...raw, items: raw.items.filter((item) => item && item.key) };
}

/**
 * 记一条故障。
 *
 * @param {string} root 世界根
 * @param {{key: string, text?: string, at?: string}} fault
 * @returns {{ok: boolean, items: Array<object>}}
 */
export function recordFault(root, { key, text = '', at = new Date().toISOString() } = {}) {
    if (!root || !key)
        return { ok: false, items: [] };
    try {
        const record = read(root);
        const items = record.items.filter((item) => item.key !== key);
        items.push({ key, text: String(text).slice(0, 500), at });
        // 新的排前面：`/health` 第一眼该看到最近坏的
        const next = items.slice(-MAX_FAULTS).reverse();
        writeJson(faultsFile(root), { schemaVersion: 1, items: next });
        return { ok: true, items: next };
    }
    catch {
        // 记故障本身失败时**绝不抛**：它是在错误处理路径上调用的，
        // 在这里抛出去会把「记一笔」变成「再炸一次」。
        return { ok: false, items: [] };
    }
}

/** 读全部故障（最新的在前）。 */
export function readFaults(root) {
    if (!root || !existsSync(faultsFile(root)))
        return [];
    return read(root).items;
}

/** 清掉一条（问题修好时调用，比如对账通过）。 */
export function clearFault(root, key) {
    if (!root || !key)
        return { ok: false, items: [] };
    try {
        const record = read(root);
        const items = record.items.filter((item) => item.key !== key);
        writeJson(faultsFile(root), { schemaVersion: 1, items });
        return { ok: true, items };
    }
    catch {
        return { ok: false, items: [] };
    }
}

/** `/health` 用的形状：`{ ok, faults, checkedAt }`。 */
export function healthFaults(root) {
    const faults = readFaults(root);
    return {
        ok: faults.length === 0,
        checkedAt: new Date().toISOString(),
        faults: faults.map((item) => ({ key: item.key, text: item.text, at: item.at })),
    };
}
