#!/usr/bin/env node
/**
 * T73：旧世界 `shared/room/` 退场迁移（手动 / 预演）。
 *
 * 插件启动时会对每个世界自动跑一次同样的迁移（幂等、先备份）；这个脚本用于
 * 先 `--dry-run` 看报告，或者对某个世界单独重跑：
 *
 *   node scripts/migrate-room.mjs --root ~/.dsh/zawaluduo --dry-run
 *   node scripts/migrate-room.mjs --root ~/.dsh/zawaluduo
 *   node scripts/migrate-room.mjs --root ~/.dsh/zawaluduo --world default
 *
 * 去向：顶层身份文件（单角色）→ homes/<id>/；其它 md → shared/lore/；图片 → shared/album/；
 * 不认识的格式留在原处并在报告里列出来（不删）。备份在 <root>/backup/room-<world>-<stamp>/。
 */
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { backupDir, homesDirOf, sharedFile, worldDir, worldsDir } from '../plugin/lib/layout.mjs';
import { migrateRoomDir } from '../plugin/lib/room-migration.mjs';

function arg(name, fallback) {
    const i = process.argv.indexOf('--' + name);
    return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback;
}

if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log('用法: node scripts/migrate-room.mjs [--root <世界根>] [--world <id>] [--dry-run]');
    process.exit(0);
}

const root = resolve(arg('root', process.env.DSH_ZAWALUDUO_HOME?.trim() || join(homedir(), '.dsh', 'zawaluduo')));
const only = arg('world', '');
const dryRun = process.argv.includes('--dry-run');
const worldsDirPath = worldsDir(root);
if (!existsSync(worldsDirPath)) {
    console.error(`找不到世界根：${worldsDirPath}`);
    process.exit(2);
}
const worlds = readdirSync(worldsDirPath, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => !only || name === only);
let changed = 0;
for (const world of worlds) {
    if (!existsSync(sharedFile(root, world, 'room'))) {
        console.log(`${world}: 没有 shared/room，跳过`);
        continue;
    }
    const homesDir = homesDirOf(root, world);
    const homeIds = existsSync(homesDir)
        ? readdirSync(homesDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)
        : [];
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const report = migrateRoomDir({
        worldDir: worldDir(root, world),
        homeIds,
        backupDir: backupDir(root, `room-${world}-${stamp}`),
        dryRun,
    });
    if (report.changed)
        changed += 1;
    console.log(`\n${world}: ${dryRun ? '[dry-run] ' : ''}${report.changed ? '需要/已完成迁移' : '无需迁移'}`);
    if (report.error)
        console.log(`  ✗ ${report.error}`);
    if (report.backup)
        console.log(`  备份：${report.backup}`);
    for (const item of report.moved)
        console.log(`  → ${item.from}  ⇒  ${item.to}  (${item.kind})`);
    for (const item of report.deduped)
        console.log(`  = ${item.from} 与 ${item.existing} 相同，去重`);
    for (const item of report.ambiguous)
        console.log(`  ? ${item.file} 归属不明（${item.reason}）→ ${item.movedTo}`);
    for (const item of report.leftover)
        console.log(`  … 留下未搬：${item}`);
}
console.log(`\n完成：${worlds.length} 个世界，${changed} 个${dryRun ? '需要迁移（dry-run 未写盘）' : '已迁移'}。`);
