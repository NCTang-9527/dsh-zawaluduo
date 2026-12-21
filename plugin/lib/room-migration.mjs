/**
 * T73：世界房间（`shared/room/`）退场迁移。
 *
 * 世界不该有自己的房间：角色的家是 `homes/<id>/`，世界设定是 `shared/lore/`，
 * 公共相册是 `shared/album/`。旧世界里 `shared/room/` 同时当过三样东西，所以迁移分三类：
 *
 *   - 顶层身份文件（`我是谁.md` / `who.md` / `persona.md` / `prompt.md`）：
 *       世界只有一个角色 → 搬进 `homes/<id>/`；
 *       多个角色（归属不明）或没有角色 → 搬进 `shared/lore/旧房间-<name>`，记进 ambiguous 让人处理。
 *   - 其它 `*.md` → `shared/lore/`（嵌套的用 `目录-文件名` 摊平）。
 *   - 图片 → `shared/album/`（保留相对路径）。
 *   - 其它文件不搬，留在 `shared/room/` 并记进 leftover（不删用户的东西）。
 *
 * 幂等：第二次跑时 room 已不存在或为空 → 什么都不做。
 * 冲突：目标已有同名文件——内容相同就去重（删源）；不同就加 `-2` 后缀。
 * 备份：动任何文件之前先把整个 room 拷到 `backupDir`；备份失败就整轮放弃。
 * dryRun：只算不写。
 */

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, relative, sep } from 'node:path';
import { worldPathsFromDir } from './layout.mjs';

export const ROOM_IDENTITY_FILES = Object.freeze(['我是谁.md', 'who.md', 'persona.md', 'prompt.md']);
const IDENTITY_SET = new Set(ROOM_IDENTITY_FILES);
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

function listFiles(dir, base = dir, out = []) {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); }
    catch { return out; }
    for (const entry of entries) {
        if (entry.name.startsWith('.'))
            continue;
        const full = join(dir, entry.name);
        if (entry.isDirectory())
            listFiles(full, base, out);
        else if (entry.isFile())
            out.push(relative(base, full).split(sep).join('/'));
    }
    return out;
}

function sameFile(a, b) {
    try { return readFileSync(a).equals(readFileSync(b)); }
    catch { return false; }
}

function pruneEmptyDirs(dir) {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); }
    catch { return; }
    for (const entry of entries) {
        if (entry.isDirectory())
            pruneEmptyDirs(join(dir, entry.name));
    }
    try {
        if (readdirSync(dir).length === 0)
            rmdirSync(dir);
    }
    catch { /* 删不掉空目录不算错 */ }
}

/**
 * @param {object} options
 * @param {string} options.worldDir  `<root>/worlds/<world>`
 * @param {string[]} [options.homeIds] 角色 id 列表（用来判断身份文件归属）
 * @param {string} [options.backupDir] 迁移前整目录备份到哪（可选）
 * @param {boolean} [options.dryRun]
 * @returns {{changed:boolean,dryRun:boolean,backup:string|null,moved:Array,deduped:Array,ambiguous:Array,leftover:string[],error?:string}}
 */
export function migrateRoomDir({ worldDir, homeIds = [], backupDir, dryRun = false } = {}) {
    const roomDir = join(worldDir, 'shared', 'room');
    const report = { changed: false, dryRun: Boolean(dryRun), backup: null, moved: [], deduped: [], ambiguous: [], leftover: [] };
    if (!existsSync(roomDir))
        return report;
    let info;
    try { info = statSync(roomDir); } catch { return report; }
    if (!info.isDirectory())
        return report;
    const files = listFiles(roomDir);
    if (!files.length) {
        if (!dryRun) {
            try { rmSync(roomDir, { recursive: true, force: true }); report.changed = true; } catch { /* 删不掉就留着 */ }
        }
        return report;
    }
    // 只剩不认识的格式（不搬）：不做无谓的备份，直接报告 leftover。
    const candidates = files.some((rel) => extname(rel).toLowerCase() === '.md' || IMAGE_EXT.has(extname(rel).toLowerCase()));
    if (!candidates) {
        report.leftover.push(...files);
        return report;
    }
    if (backupDir && !dryRun) {
        try {
            mkdirSync(dirname(backupDir), { recursive: true });
            cpSync(roomDir, backupDir, { recursive: true });
            report.backup = backupDir;
        }
        catch (error) {
            report.error = `BACKUP_FAILED: ${String(error?.message ?? error)}`;
            return report;
        }
    }
    const loreDir = join(worldDir, 'shared', 'lore');
    const albumDir = join(worldDir, 'shared', 'album');
    const paths = worldPathsFromDir(worldDir);
    const planned = new Set();
    const allocate = (candidate) => {
        let target = candidate;
        if (existsSync(target) || planned.has(target)) {
            const ext = extname(target);
            const stem = ext ? target.slice(0, -ext.length) : target;
            let i = 2;
            while (existsSync(`${stem}-${i}${ext}`) || planned.has(`${stem}-${i}${ext}`))
                i += 1;
            target = `${stem}-${i}${ext}`;
        }
        planned.add(target);
        return target;
    };
    for (const rel of files) {
        const from = join(roomDir, ...rel.split('/'));
        const name = basename(rel);
        const ext = extname(name).toLowerCase();
        const topLevel = !rel.includes('/');
        let target;
        let kind;
        if (ext === '.md') {
            if (topLevel && IDENTITY_SET.has(name)) {
                if (homeIds.length === 1 && paths) {
                    target = paths.homeFile(homeIds[0], name);
                    if (existsSync(target)) {
                        if (sameFile(from, target)) {
                            report.deduped.push({ from: rel, existing: `homes/${homeIds[0]}/${name}`, kind: 'identity' });
                            report.changed = true;
                            if (!dryRun) {
                                try { rmSync(from, { force: true }); } catch { report.leftover.push(rel); }
                            }
                            continue;
                        }
                        target = allocate(join(loreDir, `旧房间-${name}`));
                        kind = 'identity-conflict';
                    }
                    else {
                        target = allocate(target);
                        kind = 'identity';
                    }
                }
                else {
                    target = allocate(join(loreDir, `旧房间-${name}`));
                    kind = 'identity-ambiguous';
                    report.ambiguous.push({ file: rel, reason: homeIds.length ? 'multiple-agents' : 'no-agent', movedTo: target });
                }
            }
            else {
                const flat = topLevel ? name : `${dirname(rel).replaceAll('/', '-')}-${name}`;
                target = allocate(join(loreDir, flat));
                kind = 'lore';
            }
        }
        else if (IMAGE_EXT.has(ext)) {
            target = allocate(join(albumDir, ...rel.split('/')));
            kind = 'album';
        }
        else {
            report.leftover.push(rel);
            continue;
        }
        if (!dryRun) {
            try {
                mkdirSync(dirname(target), { recursive: true });
                renameSync(from, target);
            }
            catch (error) {
                report.leftover.push(rel);
                planned.delete(target);
                continue;
            }
        }
        report.moved.push({ from: rel, to: target.slice(worldDir.length + 1).split(sep).join('/'), kind });
        report.changed = true;
    }
    if (!dryRun)
        pruneEmptyDirs(roomDir);
    return report;
}
