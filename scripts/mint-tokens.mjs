/**
 * 补齐居民 token，并检查「三处是否一致」（T12 / D-48）。
 *
 * 为什么坚持**不自动**在启动时补：自动补 token 意味着启动时静默改变凭证——
 * 主人排查 401 时看到的是「token 存在且正常」，而它刚刚被换掉。
 * 缺 token 是一个需要人决定的配置状态，不是可以自动修复的故障。
 *
 * 用法：
 *   node scripts/mint-tokens.mjs                    # 预演：只报告，不写
 *   node scripts/mint-tokens.mjs --apply            # 补缺失的（已有的绝不覆盖）
 *   node scripts/mint-tokens.mjs --agent jingjing --apply
 *   node scripts/mint-tokens.mjs --force --apply    # 连不一致也按网关侧的值对齐（会改凭证）
 *
 * 检查的三件事：
 *   1. gateway.json 的 root 是不是控制台根（不一致 → 网关永远读不到 token）；
 *   2. gateway.json 的 tokenDir（若显式配了）是不是 `<root>/tokens`；
 *   3. `tokens/<id>.token` 与 `homes/<id>/.gateway-token` 是不是同一个值。
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { homeDir, homesDirOf, worldDir } from '../plugin/lib/layout.mjs';
import { tightenPermissions } from '../gateway/tokens.mjs';

function arg(name, fallback) {
    const i = process.argv.indexOf('--' + name);
    return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const APPLY = process.argv.includes('--apply');
const FORCE = process.argv.includes('--force');
const root = resolve(arg('root', process.env.DSH_ZAWALUDUO_HOME?.trim() || join(homedir(), '.dsh', 'zawaluduo')));
const world = arg('world', process.env.DSH_ZAWALUDUO_WORLD?.trim() || 'default');
const only = arg('agent', '');
const tokenDir = join(root, 'tokens');
const gatewayConfig = join(root, 'gateway.json');

function readTrimmed(file) {
    try {
        return readFileSync(file, 'utf8').trim();
    }
    catch {
        return '';
    }
}

/** 世界里的居民：有 `agent.json` 的家目录。 */
function listAgents() {
    const homes = homesDirOf(root, world);
    if (!existsSync(homes))
        return [];
    return readdirSync(homes, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && existsSync(join(homes, entry.name, 'agent.json')))
        .map((entry) => entry.name)
        .filter((id) => !only || id === only)
        .sort();
}

const rows = [];
let changed = 0;

for (const id of listAgents()) {
    const tokenFile = join(tokenDir, `${id}.token`);
    const homeToken = join(homeDir(root, world, id), '.gateway-token');
    const stored = readTrimmed(tokenFile);
    const inHome = readTrimmed(homeToken);

    let action = 'ok';
    if (!stored && !inHome) {
        action = 'create';
    }
    else if (stored && !inHome) {
        action = 'fill-home';
    }
    else if (!stored && inHome) {
        action = 'fill-store';
    }
    else if (stored !== inHome) {
        action = 'mismatch';
    }

    if (action !== 'ok' && APPLY) {
        try {
            let token = stored || inHome || randomBytes(24).toString('hex');
            if (action === 'mismatch') {
                if (!FORCE) {
                    rows.push({ id, action: 'mismatch-skipped', note: '两份不一致；加 --force 才按网关侧对齐' });
                    continue;
                }
                token = stored; // 网关侧是准的
            }
            mkdirSync(tokenDir, { recursive: true });
            writeFileSync(tokenFile, `${token}\n`, { mode: 0o600 });
            writeFileSync(homeToken, `${token}\n`, { mode: 0o600 });
            try {
                chmodSync(tokenFile, 0o600);
                chmodSync(homeToken, 0o600);
            }
            catch { /* Windows 忽略 */ }
            changed += 1;
            action = `${action}-done`;
        }
        catch (error) {
            rows.push({ id, action: 'failed', note: String(error && error.message || error) });
            continue;
        }
    }
    rows.push({ id, action });
}

if (changed)
    tightenPermissions(tokenDir);

// ---- 一致性：网关配置 vs 控制台根 ----
const gatewayNotes = [];
if (!existsSync(gatewayConfig)) {
    gatewayNotes.push('没有 gateway.json（网关还没配过）');
}
else {
    try {
        const raw = JSON.parse(readFileSync(gatewayConfig, 'utf8'));
        const gatewayRoot = raw.root ? resolve(raw.root.startsWith('~') ? join(homedir(), raw.root.slice(1)) : raw.root) : '';
        if (gatewayRoot && gatewayRoot !== root)
            gatewayNotes.push(`gateway.json 的 root（${gatewayRoot}）≠ 控制台根（${root}）——网关永远读不到这里的 token`);
        const configuredDir = raw.tokenDir ? resolve(raw.tokenDir) : '';
        if (configuredDir && configuredDir !== tokenDir)
            gatewayNotes.push(`gateway.json 的 tokenDir（${configuredDir}）≠ ${tokenDir}`);
        if (!gatewayNotes.length)
            gatewayNotes.push('gateway.json 与控制台根一致');
    }
    catch (error) {
        gatewayNotes.push(`gateway.json 读不出来：${String(error && error.message || error)}`);
    }
}

// ---- 输出 ----
console.log(`根：${root}`);
console.log(`世界：${world}${existsSync(worldDir(root, world)) ? '' : '（这个世界的目录不存在）'}`);
console.log('');
if (!rows.length) {
    console.log('没有找到居民（homes/<id>/agent.json）。');
}
else {
    const head = ['居民', '状态'];
    const widths = [Math.max(4, ...rows.map((r) => r.id.length)), 18];
    console.log(head[0].padEnd(widths[0]) + '  ' + head[1]);
    console.log('-'.repeat(widths[0]) + '  ' + '-'.repeat(widths[1]));
    for (const row of rows) {
        const note = row.note ? `  —— ${row.note}` : '';
        console.log(row.id.padEnd(widths[0]) + '  ' + row.action + note);
    }
}
console.log('');
for (const note of gatewayNotes)
    console.log(`· ${note}`);
console.log('');
if (!APPLY && rows.some((r) => r.action !== 'ok'))
    console.log('这是预演。加 --apply 才会写文件（已有的 token 绝不覆盖）。');
else if (changed)
    console.log(`已补 ${changed} 个居民的 token。网关每次请求重读 token 目录，不用重启。`);
else
    console.log('没有需要补的。');
