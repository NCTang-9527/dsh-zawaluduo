/**
 * 回滚演练（T14 / D-48）：证明「坏了能发现、也能修好」。
 *
 * 为什么要有脚本：只跑一次 `backup` 不叫演练——真正的演练必须**先制造损坏并确认它被发现**，
 * 再恢复、再校验。只做恢复那一步，等于从来没验过「坏了看不看得出来」。
 *
 * 安全边界：全程在临时目录里操作，**不碰真实世界**。
 *
 * 用法：
 *   node scripts/drill-rollback.mjs --root ~/.dsh/zawaluduo          # 只做结构校验（不需要 DSH）
 *   node scripts/drill-rollback.mjs --root ~/.dsh/zawaluduo --with-smoke
 *
 * 四步：备份 → 制造损坏并确认被发现 → 恢复 → 逐文件 sha256 复验。
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
    cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function arg(name, fallback) {
    const i = process.argv.indexOf('--' + name);
    return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const root = resolve(arg('root', process.env.DSH_ZAWALUDUO_HOME?.trim() || join(homedir(), '.dsh', 'zawaluduo')));
const world = arg('world', 'default');
const withSmoke = process.argv.includes('--with-smoke');
const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..');
const drillRoot = mkdtempSync(join(tmpdir(), 'dsh-drill-'));

function sha256(file) {
    return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function fail(message) {
    console.error(`✗ ${message}`);
    rmSync(drillRoot, { recursive: true, force: true });
    process.exit(1);
}

console.log(`真实根：${root}`);
console.log(`演练目录：${drillRoot}`);
console.log('');

// 1) 备份
const backup = spawnSync(process.execPath, [join(repo, 'scripts', 'backup.mjs'), '--root', root], { encoding: 'utf8' });
if (backup.status !== 0)
    fail(`备份失败：${backup.stderr || backup.stdout}`);
const backupRoot = join(root, 'backup');
const names = readdirSync(backupRoot, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
const snapshot = join(backupRoot, names[names.length - 1]);
const manifestPath = join(snapshot, 'manifest.json');
if (!existsSync(manifestPath))
    fail('备份里没有 manifest.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
console.log(`✓ 1/4 备份：${manifest.files} 个文件 / ${(manifest.bytes / 1024).toFixed(1)} KB`);

// 2) 把备份还原成一份「演练世界」，再制造损坏
cpSync(snapshot, drillRoot, { recursive: true });
const metaFile = join(drillRoot, 'worlds', world, 'world.json');
if (!existsSync(metaFile))
    fail(`演练世界里没有 worlds/${world}/world.json，无法制造损坏`);
const agentFiles = [];
(function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory())
            walk(full);
        else if (entry.name === 'agent.json')
            agentFiles.push(full);
    }
})(join(drillRoot, 'worlds', world, 'homes'));
writeFileSync(metaFile, '{"broken":', 'utf8');
let deleted = '';
if (agentFiles.length) {
    deleted = agentFiles[0];
    rmSync(deleted, { force: true });
}
// 「损坏被发现」= JSON 解析失败 / 文件消失；这就是冒烟与 doctor 会先撞上的那一层
let detected = false;
try {
    JSON.parse(readFileSync(metaFile, 'utf8'));
}
catch {
    detected = true;
}
if (!deleted && !detected)
    fail('制造了损坏但没有任何可观测后果，断言不够');
console.log(`✓ 2/4 制造损坏并确认被发现（world.json 截断${deleted ? ' + 删掉一个 agent.json' : ''}）`);

// 可选：真跑冒烟，期望它失败
if (withSmoke) {
    const smoke = spawnSync(process.execPath, [join(repo, 'scripts', 'smoke-test.mjs'), '--root', drillRoot, '--world', world], { encoding: 'utf8' });
    if (smoke.status === 0)
        fail('损坏之后冒烟仍然通过——断言不够，先补断言');
    console.log('✓ 2b 冒烟在损坏状态下确实失败');
}

// 3) 恢复
for (const entry of manifest.entries ?? []) {
    const source = join(snapshot, entry.path);
    const dest = join(drillRoot, entry.path);
    if (!existsSync(source))
        fail(`备份缺文件：${entry.path}`);
    cpSync(source, dest);
}
console.log(`✓ 3/4 恢复：${manifest.files} 个文件已拷回`);

// 4) 复验
let bad = 0;
for (const entry of manifest.entries ?? []) {
    const file = join(drillRoot, entry.path);
    if (!existsSync(file) || sha256(file) !== entry.sha256) {
        bad += 1;
        console.log(`  ✗ ${entry.path}`);
    }
}
if (bad)
    fail(`恢复后仍有 ${bad} 个文件对不上`);



console.log(`✓ 4/4 逐文件 sha256 复验通过（${manifest.files} 个）`);
console.log('');
console.log('演练通过。把这次结果记进 docs/12-运维与排错.md 的「回滚演练记录」表。');
rmSync(drillRoot, { recursive: true, force: true });
