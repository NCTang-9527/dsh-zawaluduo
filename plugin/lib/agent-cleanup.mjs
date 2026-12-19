/**
 * 删除角色时的“外围清理”（T68）。
 *
 * 删角色不只是把 `homes/<id>` 移进 trash：DSH 里还挂着
 *   - 工作区注册（workspaceRegistry）里的一条记录；
 *   - 这条记录上的会话成员（sessionIds）；
 *   - 这些会话本身的“已归档”状态。
 *
 * 这里把选择记录、收集会话 id、按顺序 release（detach → archive → delete）
 * 做成可脱离 DSH 测试的纯逻辑；真正的 fs 移动仍留在 index.js。
 *
 * 顺序按 15-后续计划 T68：detachSession → archiveSession → 注销工作区注册 → 移 trash → 删 token。
 * 任何一步失败都记进 skipped，不阻断后面的清理；删除接口返回 cleaned/skipped 供人工核对。
 */

/** 按规范化路径找 workspace 记录；找不到返回 undefined。 */
export function workspaceRecordFor(records, workspacePath, resolvePath = (value) => value) {
    if (!Array.isArray(records) || typeof workspacePath !== 'string' || !workspacePath)
        return undefined;
    let target;
    try {
        target = resolvePath(workspacePath);
    }
    catch {
        return undefined;
    }
    for (const record of records) {
        if (!record || typeof record.path !== 'string')
            continue;
        try {
            if (resolvePath(record.path) === target)
                return record;
        }
        catch { /* 坏路径跳过 */ }
    }
    return undefined;
}

/** 当前/上一代会话 + 工作区成员，去重后保持顺序。 */
export function sessionIdsFor(meta, record) {
    const out = [];
    const seen = new Set();
    const push = (id) => {
        if (typeof id !== 'string' || !id || seen.has(id))
            return;
        seen.add(id);
        out.push(id);
    };
    if (meta && typeof meta === 'object') {
        push(meta.sessionId);
        push(meta.previousSessionId);
    }
    if (record && Array.isArray(record.sessionIds))
        for (const id of record.sessionIds)
            push(id);
    return out;
}

/**
 * 释放一条工作区记录与它的会话。
 *
 * @param {object} options
 * @param {any} options.registry workspaceRegistry（可缺）
 * @param {any} options.record 记录实体（可缺；缺了仍会尝试 archive 已知会话）
 * @param {string[]} options.sessionIds 要去挂/归档的会话
 * @returns {Promise<{cleaned:{detached:string[],archived:string[],workspace:string|null},skipped:Array<{step:string,id?:string,error:string}>}>}
 */
export async function releaseWorkspace({ registry, record, sessionIds } = {}) {
    const cleaned = { detached: [], archived: [], workspace: null };
    const skipped = [];
    const fail = (step, id, error) => {
        skipped.push({ step, ...(id ? { id } : {}), error: String(error && error.message || error) });
    };

    for (const sessionId of Array.isArray(sessionIds) ? sessionIds : []) {
        if (!record || typeof record.detachSession !== 'function')
            break;
        try {
            await record.detachSession(sessionId);
            cleaned.detached.push(sessionId);
        }
        catch (error) {
            fail('detachSession', sessionId, error);
        }
    }

    for (const sessionId of Array.isArray(sessionIds) ? sessionIds : []) {
        if (!registry || typeof registry.archiveSession !== 'function') {
            fail('archiveSession', sessionId, 'workspaceRegistry.archiveSession 不可用');
            continue;
        }
        try {
            await registry.archiveSession(sessionId, { stopActivity: true });
            cleaned.archived.push(sessionId);
        }
        catch (error) {
            fail('archiveSession', sessionId, error);
        }
    }

    if (record && registry && typeof registry.delete === 'function') {
        try {
            await registry.delete(record.id);
            cleaned.workspace = record.id;
        }
        catch (error) {
            fail('deleteWorkspace', record.id, error);
        }
    }
    else if (record) {
        fail('deleteWorkspace', record.id, 'workspaceRegistry.delete 不可用');
    }

    return { cleaned, skipped };
}
