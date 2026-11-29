/**
 * 把「角色的东西」从世界房间里搬出去，并让旧路径继续可用。
 *
 * 规则：shared/room 只放世界内容（世界文档、房间场景图、画册）。
 * 角色的身份、日记、三视图、QQ 下载、画图脚本都不属于世界。
 *
 * 目标布局：
 *   <root>/tools/                         画图脚本 + qq-*.mjs
 *   <root>/downloads/...                  不在这里，下载进角色家
 *   worlds/<world>/homes/<agent>/from-room/           我是谁.md / history / 日记 / world-root 旧文件
 *   worlds/<world>/homes/<agent>/public/album/形象/    角色三视图（进角色相册）
 *   worlds/<world>/homes/<agent>/downloads/{图片,文件}/ QQ 下载
 *   worlds/<world>/shared/room/           只剩世界内容；旧路径 F:\DSH-Worlds\room 变成指向它的 junction
 *
 * 用法：
 *   node scripts/split-room-ownership.mjs            # 预演，只打印计划
 *   node scripts/split-room-ownership.mjs --apply    # 执行（每步写日志，不删东西）
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, appendFileSync, cpSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const APPLY = process.argv.includes('--apply');

const ROOT = 'C:/Users/JQGS/.dsh/zawaluduo';
const WORLD = 'default';
const AGENT = 'jingjing';
const LEGACY_ROOM = 'F:/DSH-Worlds/room';

const WORLD_DIR = join(ROOT, 'worlds', WORLD);
const HOME = join(WORLD_DIR, 'homes', AGENT);
const ROOM = join(WORLD_DIR, 'shared', 'room');
const TOOLS = join(ROOT, 'tools');
const STAMP = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const LOG = join(ROOT, 'logs', 'migrations', `room-split-${STAMP}.jsonl`);

const steps = [];
const log = (entry) => {
    steps.push(entry);
    if (APPLY) {
        mkdirSync(dirname(LOG), { recursive: true });
        appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n');
    }
};

function moveItem(from, to, label) {
    if (!existsSync(from)) {
        log({ op: 'skip', label, from, to, why: 'source missing' });
        return;
    }
    if (existsSync(to)) {
        const alt = `${to}.conflict-${STAMP}`;
        log({ op: 'move', label, from, to: alt, why: 'target exists, kept both' });
        if (APPLY) {
            mkdirSync(dirname(alt), { recursive: true });
            try { renameSync(from, alt); }
            catch { cpSync(from, alt, { recursive: true }); rmSync(from, { recursive: true, force: true }); }
        }
        return;
    }
    log({ op: 'move', label, from, to, bytes: statSync(from).isDirectory() ? null : statSync(from).size });
    if (APPLY) {
        mkdirSync(dirname(to), { recursive: true });
        try {
            renameSync(from, to);
        }
        catch {
            // 跨盘：复制后删除原目录
            cpSync(from, to, { recursive: true });
            rmSync(from, { recursive: true, force: true });
        }
    }
}

function replaceInFile(file, pairs, label) {
    if (!existsSync(file)) {
        log({ op: 'skip', label, file, why: 'file missing' });
        return;
    }
    const before = readFileSync(file, 'utf8');
    let after = before;
    const counts = [];
    for (const [from, to] of pairs) {
        const parts = after.split(from);
        counts.push({ from, hits: parts.length - 1 });
        after = parts.join(to);
    }
    const changed = after !== before;
    log({ op: 'rewrite', label, file, changed, counts });
    if (changed && APPLY) {
        writeFileSync(`${file}.bak-${STAMP}`, before, 'utf8');
        writeFileSync(file, after, 'utf8');
    }
}

// 1. 房间里的世界内容与角色内容
moveItem(join(ROOM, '工具'), join(TOOLS, 'room'), '画图脚本 → tools/room');
for (const name of ['qq-image.mjs', 'qq-file.mjs', 'qq-zone.mjs'])
    moveItem(join(ROOM, name), join(TOOLS, name), `${name} → tools/`);
moveItem(join(ROOM, '形象'), join(HOME, 'public', 'album', '形象'), '角色三视图 → 角色相册');
moveItem(join(ROOM, '我是谁.md'), join(HOME, 'from-room', '我是谁.md'), '旧身份文件 → from-room');
moveItem(join(ROOM, '我是谁.history'), join(HOME, 'from-room', '我是谁.history'), '身份历史 → from-room');
moveItem(join(ROOM, '日记'), join(HOME, 'from-room', '日记'), '旧日记副本 → from-room');
moveItem(join(ROOM, '图片'), join(HOME, 'downloads', '图片'), 'QQ 图片下载 → 角色 downloads');
moveItem(join(ROOM, '文件'), join(HOME, 'downloads', '文件'), 'QQ 文件下载 → 角色 downloads');

// 2. 世界根下的旧版角色文件（v1 迁移残留）
for (const name of ['diary', 'persona.md', 'world-prompt.md', 'meta.json'])
    moveItem(join(WORLD_DIR, name), join(HOME, 'from-room', 'world-root', name), `世界根旧文件 ${name} → from-room/world-root`);

// 3. 两份 room 合一：清好的这份留在世界目录，旧路径 F:\DSH-Worlds\room 变成指向它的 junction。
//    这样提示词里的旧绝对路径继续可用，控制台和角色看到的是同一份世界内容。
const legacyBackup = join(ROOT, 'backup', `room-legacy-${STAMP}`);
log({ op: 'junction', from: LEGACY_ROOM, to: ROOM, backup: legacyBackup });
if (APPLY) {
    if (!existsSync(ROOM)) {
        log({ op: 'junction-failed', error: `world room missing: ${ROOM}` });
    }
    else if (existsSync(LEGACY_ROOM)) {
        mkdirSync(dirname(legacyBackup), { recursive: true });
        try {
            renameSync(LEGACY_ROOM, legacyBackup); // 旧副本先留着，随时能还原
            execFileSync('cmd', ['/c', 'mklink', '/J', LEGACY_ROOM, ROOM], { stdio: 'pipe' });
        }
        catch (error) {
            // 失败就把旧目录放回去，别让提示词里的路径失效
            if (!existsSync(LEGACY_ROOM) && existsSync(legacyBackup)) renameSync(legacyBackup, LEGACY_ROOM);
            log({ op: 'junction-failed', error: String(error.message || error) });
        }
    }
}

// 4. 提示词与脚本里的旧绝对路径
const TOOLS_POSIX = TOOLS.replace(/\\/g, '/');
replaceInFile(join(HOME, 'prompt.md'), [
    ['F:\\DSH-Worlds\\room\\qq-', `${TOOLS}\\qq-`],
    ['F:\\DSH-Worlds\\room\\图片\\', `${HOME}\\downloads\\图片\\`],
    ['F:\\DSH-Worlds\\room\\文件\\', `${HOME}\\downloads\\文件\\`],
    ['F:/DSH-Worlds/room/qq-', `${TOOLS_POSIX}/qq-`],
], 'prompt.md 路径改到 tools / downloads');
replaceInFile(join(HOME, 'persona.md'), [
    ['F:\\DSH-Worlds\\room\\形象\\', `${HOME}\\public\\album\\形象\\`],
    ['F:/DSH-Worlds/room/形象/', `${HOME.replace(/\\/g, '/')}/public/album/形象/`],
], 'persona.md 三视图路径改到角色相册');
replaceInFile(join(TOOLS, 'qq-image.mjs'), [
    ["'F:/DSH-Worlds/room/图片'", `'${HOME.replace(/\\/g, '/')}/downloads/图片'`],
], 'qq-image.mjs OUT_DIR');
replaceInFile(join(TOOLS, 'qq-file.mjs'), [
    ["'F:/DSH-Worlds/room/文件'", `'${HOME.replace(/\\/g, '/')}/downloads/文件'`],
], 'qq-file.mjs OUT_DIR');
replaceInFile(join(TOOLS, 'room', '说明.md'), [
    ['工具\\画室.py', `${TOOLS}\\room\\画室.py`],
], '工具/说明.md 里的命令路径');

// 5. 报告
const report = steps.map((step) => {
    if (step.op === 'move') return `MOVE  ${step.label}\n      ${step.from}\n   -> ${step.to}${step.why ? `  (${step.why})` : ''}`;
    if (step.op === 'skip') return `SKIP  ${step.label}${step.why ? `  (${step.why})` : ''}`;
    if (step.op === 'rewrite') return `EDIT  ${step.label}${step.changed ? '' : '  (no change)'}  ${step.counts.map((c) => `${c.hits}×`).join(' ')}`;
    if (step.op === 'junction') return `LINK  ${step.from} -> ${step.to}  (旧副本备份到 ${step.backup})`;
    return `${step.op.toUpperCase()}  ${JSON.stringify(step)}`;
}).join('\n');

const leftover = APPLY && existsSync(ROOM) ? readdirSync(ROOM) : [];
console.log(`${APPLY ? 'APPLIED' : 'DRY RUN'} — log: ${APPLY ? LOG : '(not written)'}\n`);
console.log(report);
if (APPLY && leftover.length) console.log(`\n房间剩余（应只有世界内容）：\n  ${leftover.join('\n  ')}`);
