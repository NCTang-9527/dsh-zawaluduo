/**
 * 巡检（T05 / D-43）：十条「现在会不会出事」的检查，跑一遍就知道世界健不健康。
 *
 * 用法：node scripts/doctor.mjs [--root <root>] [--world default]
 * 退出码：0 = 全绿或有警告；1 = 有失败项（可直接进 CI / 定时任务）。
 *
 * 只读：不写世界文件（第 2 项会写一个临时文件再删掉，用来验可写）。
 */
import { existsSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { auditSize, listAuditDays } from '../gateway/audit-store.mjs';
import { homeDir, worldDir } from '../plugin/lib/layout.mjs';

function arg(name, fallback) {
    const i = process.argv.indexOf('--' + name);
    return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const root = resolve(arg('root', process.env.DSH_ZAWALUDUO_HOME?.trim() || join(homedir(), '.dsh', 'zawaluduo')));
const world = arg('world', process.env.DSH_ZAWALUDUO_WORLD?.trim() || 'default');
const tokenDir = join(root, 'tokens');

const rows = [];
function record(name, status, note = '') {
    rows.push({ name, status, note });
}
const ok = (name, note) => record(name, 'ok', note);
const warn = (name, note) => record(name, 'warn', note);
const fail = (name, note) => record(name, 'fail', note);

function readTrimmed(file) {
    try {
        return readFileSync(file, 'utf8').trim();
    }
    catch {
        return '';
    }
}

// 1. 世界根
if (!existsSync(root))
    fail('世界根存在', root);
else
    ok('世界根存在', root);

// 2. 可写（写一个临时文件再删）
if (existsSync(root)) {
    const probe = join(root, `.doctor-${process.pid}`);
    try {
        writeFileSync(probe, 'ok');
        unlinkSync(probe);
        ok('世界根可写');
    }
    catch (error) {
        fail('世界根可写', String(error && error.message || error));
    }
}

// 3. gateway.json 与控制台根一致
const gatewayFile = join(root, 'gateway.json');
if (!existsSync(gatewayFile)) {
    warn('gateway.json', '没有（网关还没配过）');
}
else {
    try {
        const raw = JSON.parse(readFileSync(gatewayFile, 'utf8'));
        const gatewayRoot = raw.root
            ? resolve(raw.root.startsWith('~') ? join(homedir(), raw.root.slice(1)) : raw.root)
            : '';
        if (gatewayRoot && gatewayRoot !== root)
            fail('gateway.json 的 root', `≠ 控制台根：${gatewayRoot}`);
        else
            ok('gateway.json 的 root');
        const configuredDir = raw.tokenDir ? resolve(raw.tokenDir) : '';
        if (configuredDir && configuredDir !== tokenDir)
            fail('gateway.json 的 tokenDir', `≠ ${tokenDir}`);
        else
            ok('gateway.json 的 tokenDir');
    }
    catch (error) {
        fail('gateway.json 可解析', String(error && error.message || error));
    }
}

// 4. 每个居民的 token 两处一致
const homesDir = join(worldDir(root, world), 'homes');
let agents = [];
if (existsSync(homesDir)) {
    agents = readdirSync(homesDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && existsSync(join(homesDir, entry.name, 'agent.json')))
        .map((entry) => entry.name)
        .sort();
}
if (!agents.length) {
    warn('居民 token', '这个世界还没有居民');
}
else {
    const problems = [];
    for (const id of agents) {
        const stored = readTrimmed(join(tokenDir, `${id}.token`));
        const inHome = readTrimmed(join(homeDir(root, world, id), '.gateway-token'));
        if (!stored && !inHome)
            problems.push(`${id}: 两份都缺`);
        else if (stored !== inHome)
            problems.push(`${id}: 两份不一致`);
    }
    if (problems.length)
        fail('居民 token 一致', problems.join('; '));
    else
        ok('居民 token 一致', `${agents.length} 人`);
}

// 5. tokens/ 权限（POSIX）
if (process.platform !== 'win32' && existsSync(tokenDir)) {
    const mode = statSync(tokenDir).mode & 0o777;
    if (mode !== 0o700)
        warn('tokens/ 权限', `是 ${mode.toString(8)}，建议 700`);
    else
        ok('tokens/ 权限', '700');
}

// 6. 审计
const auditDir = join(root, 'audit');
const days = listAuditDays(auditDir);
if (!days.length) {
    warn('审计日志', '还没有');
}
else {
    const size = auditSize(auditDir);
    ok('审计日志', `${days.length} 天 / ${(size / 1024).toFixed(0)} KB，最早 ${days[0]}`);
    if (days.length > 120)
        warn('审计保留期', `已经 ${days.length} 天，检查是否该压归档`);
}

// 7. 磁盘余量
try {
    const stats = statSync(root);
    if (typeof stats === 'object' && existsSync(root)) {
        // Node 18.15+ 才有 statfsSync；拿不到就跳过，不当失败
        const fs = await import('node:fs');
        if (typeof fs.statfsSync === 'function') {
            const info = fs.statfsSync(root);
            const freeGb = (info.bavail * info.bsize) / 1024 ** 3;
            if (freeGb < 1)
                fail('磁盘余量', `只剩 ${freeGb.toFixed(1)} GB`);
            else if (freeGb < 5)
                warn('磁盘余量', `${freeGb.toFixed(1)} GB`);
            else
                ok('磁盘余量', `${freeGb.toFixed(1)} GB`);
        }
        else {
            ok('磁盘余量', '跳过（Node 没有 statfsSync）');
        }
    }
}
catch {
    ok('磁盘余量', '跳过（读不到文件系统信息）');
}

// 8. 世界文件
const meta = join(worldDir(root, world), 'world.json');
if (!existsSync(meta))
    fail('世界 world.json', meta);
else
    ok('世界 world.json');

// 9. 上次日结
let lastClock;
try {
    lastClock = JSON.parse(readFileSync(join(root, 'settings.json'), 'utf8')).lastClockDay;
}
catch { /* 没配置过 */ }
if (!lastClock) {
    warn('上次日结', '没有记录（世界可能还没跑过）');
}
else {
    const daysSince = Math.floor((Date.now() - Date.parse(`${lastClock}T23:59:59`)) / 86_400_000);
    if (daysSince > 2)
        warn('上次日结', `${lastClock}（${daysSince} 天前）`);
    else
        ok('上次日结', lastClock);
}

// 10. 死信
const deadFile = join(root, 'data', 'deadletter', world, 'dead.jsonl');
if (!existsSync(deadFile)) {
    ok('死信', '没有');
}
else {
    const lines = readFileSync(deadFile, 'utf8').split('\n').filter(Boolean).length;
    if (lines > 0)
        warn('死信', `${lines} 条（看 /roster 与控制台）`);
    else
        ok('死信', '没有');
}

// ---- 输出 ----
const icon = { ok: '✓', warn: '!', fail: '✗' };
const width = Math.max(...rows.map((row) => row.name.length));
console.log(`根：${root}`);
console.log(`世界：${world}`);
console.log('');
for (const row of rows)
    console.log(`${icon[row.status]} ${row.name.padEnd(width)}  ${row.note ?? ''}`);

const fails = rows.filter((row) => row.status === 'fail').length;
const warns = rows.filter((row) => row.status === 'warn').length;
console.log('');
console.log(`${rows.length - fails - warns} 项正常，${warns} 项警告，${fails} 项失败`);
process.exit(fails ? 1 : 0);
