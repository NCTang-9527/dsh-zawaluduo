/**
 * 扁平世界 → v2 多角色布局（T11 / D-48）。
 *
 * 旧布局（一个人、一个房间）：
 *   <root>/room/我是谁.md      <root>/room/日记/*.md      <root>/space/posts.jsonl
 * 新布局：
 *   worlds/<w>/homes/<id>/{who.md,diary/,space/posts.jsonl}
 *   worlds/<w>/shared/room/     ← 世界内容（世界文档、图）
 *
 * 三条硬规则：
 *   1. **默认只预演**，`--apply` 才动盘；
 *   2. **默认复制不移动**，`--move` 才删原件（迁移脚本是唯一会动老数据的工具，必须能后悔）；
 *   3. **幂等**：目标已存在就跳过；同名冲突写 `.conflict-<stamp>`，两条都留。
 *
 * 用法：
 *   node scripts/migrate-v2.mjs --root <root> --agent jingjing
 *   node scripts/migrate-v2.mjs --root <root> --agent jingjing --apply
 *   node scripts/migrate-v2.mjs --root <root> --agent jingjing --apply --move
 */
import {
    appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';

import { homeDir, sharedDir, worldDir } from '../plugin/lib/layout.mjs';

function arg(name, fallback) {
    const i = process.argv.indexOf('--' + name);
    return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const APPLY = process.argv.includes('--apply');
const MOVE = process.argv.includes('--move');
const FORCE = process.argv.includes('--force');
const root = resolve(arg('root', process.env.DSH_ZAWALUDUO_HOME?.trim() || join(process.env.HOME || process.env.USERPROFILE || '.', '.dsh', 'zawaluduo')));
const world = arg('world', 'default');
const agent = arg('agent', '');
const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15);
const logFile = join(root, 'logs', 'migrations', `flat-to-v2-${stamp}.jsonl`);
const steps = [];

if (!agent) {
    console.error('用法：node scripts/migrate-v2.mjs --root <root> --agent <id> [--world default] [--apply] [--move]');
    process.exit(2);
}
if (!existsSync(root)) {
    console.error(`世界根不存在：${root}`);
    process.exit(2);
}

const home = homeDir(root, world, agent);
const sharedRoom = join(sharedDir(root, world), 'room');

function log(entry) {
    steps.push(entry);
    if (!APPLY)
        return;
    try {
        mkdirSync(dirname(logFile), { recursive: true });
        appendFileSync(logFile, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
    }
    catch { /* 日志写不了不影响迁移 */ }
}

/** 目标已存在就写 conflict 副本，两条都留。 */
function targetFor(target) {
    if (!existsSync(target))
        return target;
    return `${target}.conflict-${stamp}`;
}

/** 两个文件内容完全一样（用来让「重跑迁移」变成纯跳过）。 */
function sameContent(a, b) {
    try {
        if (statSync(a).size !== statSync(b).size)
            return false;
        return readFileSync(a).equals(readFileSync(b));
    }
    catch {
        return false;
    }
}

function transfer(source, target, label) {
    if (!existsSync(source)) {
        log({ op: 'skip', label, why: 'source-missing', source });
        return;
    }
    if (existsSync(target)) {
        // 重跑迁移必须是纯跳过：内容一样就什么都不做；内容不一样也默认不动，
        // 只有显式 --force 才写 .conflict 副本（迁移工具宁可少做，不可多做）。
        if (sameContent(source, target) || !FORCE) {
            log({ op: 'skip', label, why: sameContent(source, target) ? 'identical' : 'target-exists', to: target });
            return;
        }
    }
    const dest = targetFor(target);
    log({ op: existsSync(target) ? 'copy-conflict' : 'copy', label, from: source, to: dest });
    if (!APPLY)
        return;
    mkdirSync(dirname(dest), { recursive: true });
    try {
        if (MOVE && dest === target) {
            try {
                renameSync(source, dest);
            }
            catch {
                copyFileSync(source, dest);
                rmSync(source, { force: true });
            }
        }
        else {
            copyFileSync(source, dest);
        }
    }
    catch (error) {
        log({ op: 'failed', label, error: String(error && error.message || error) });
    }
}

function transferDir(sourceDir, targetDir, label) {
    if (!existsSync(sourceDir)) {
        log({ op: 'skip', label, why: 'source-missing', source: sourceDir });
        return;
    }
    for (const name of readdirSync(sourceDir)) {
        const source = join(sourceDir, name);
        if (statSync(source).isDirectory())
            continue; // 只搬顶层文件；子目录各自按需处理
        transfer(source, join(targetDir, name), `${label}/${name}`);
    }
}

// ---- 计划 ----
const flatRoom = join(root, 'room');
const flatDiary = join(root, 'diary');
const flatSpace = join(root, 'space');

transfer(join(flatRoom, '我是谁.md'), join(home, 'who.md'), 'who');
transfer(join(flatRoom, '我的房间.md'), join(home, 'room.md'), 'room-doc');
transferDir(join(flatRoom, '日记'), join(home, 'diary'), 'diary-room');
transferDir(flatDiary, join(home, 'diary'), 'diary');
transfer(join(flatSpace, 'posts.jsonl'), join(home, 'space', 'posts.jsonl'), 'posts');
// 剩下的房间内容属于世界
for (const name of existsSync(flatRoom) ? readdirSync(flatRoom) : []) {
    const source = join(flatRoom, name);
    if (statSync(source).isDirectory())
        continue;
    if (name === '我是谁.md' || name === '我的房间.md')
        continue;
    transfer(source, join(sharedRoom, name), `shared/${name}`);
}

// agent.json / world.json
const agentMeta = join(home, 'agent.json');
if (!existsSync(agentMeta)) {
    log({ op: 'write', label: 'agent.json', to: agentMeta });
    if (APPLY) {
        mkdirSync(home, { recursive: true });
        writeFileSync(agentMeta, `${JSON.stringify({ schemaVersion: 2, id: agent, name: agent, createdAt: new Date().toISOString() }, null, 2)}\n`, 'utf8');
    }
}
const worldMeta = join(worldDir(root, world), 'world.json');
if (!existsSync(worldMeta)) {
    log({ op: 'write', label: 'world.json', to: worldMeta });
    if (APPLY) {
        mkdirSync(worldDir(root, world), { recursive: true });
        writeFileSync(worldMeta, `${JSON.stringify({ schemaVersion: 2, id: world, name: world, createdAt: new Date().toISOString() }, null, 2)}\n`, 'utf8');
    }
}

// ---- 输出 ----
console.log(`根：${root}`);
console.log(`世界：${world}  角色：${agent}`);
console.log(`模式：${APPLY ? '执行' : '预演'}${MOVE ? ' + 移动（删原件）' : '（复制，不删原件）'}`);
console.log('');
if (!steps.length) {
    console.log('没有可迁移的东西（可能已经是 v2 布局）。');
}
else {
    for (const step of steps) {
        const note = step.error ? `  ✗ ${step.error}` : step.why ? `  (${step.why})` : '';
        console.log(`  ${step.op.padEnd(14)} ${step.label}${note}`);
    }
    console.log('');
    const conflicts = steps.filter((step) => step.op === 'copy-conflict').length;
    if (conflicts)
        console.log(`有 ${conflicts} 个同名目标，已写 .conflict-${stamp}，需要人工合并。`);
    if (!APPLY)
        console.log('这是预演。加 --apply 才会写文件。');
    else
        console.log(`已执行，日志：${relative(root, logFile)}`);
}
