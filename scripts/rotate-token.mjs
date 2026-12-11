/**
 * 轮换一个居民的网关 token（T02c / D-40）。
 *
 * 为什么是脚本而不是「控制台按钮」：轮换是**低频、要人决定**的动作，
 * 一个能进 crontab、能进验收脚本的命令行比一个按钮更有用；
 * 控制台按钮以后可以包一层，但底层必须是同一段逻辑（`gateway/tokens.mjs`）。
 *
 * 用法：
 *   node scripts/rotate-token.mjs --agent jingjing
 *   node scripts/rotate-token.mjs --agent jingjing --root ~/.dsh/zawaluduo --world default
 *   node scripts/rotate-token.mjs --agent jingjing --grace-minutes 0   # 立即作废旧 token
 *
 * 顺序见 gateway/tokens.mjs：旧值先落 prev（带宽限期）→ 新值写现行 → 新值写角色家。
 * 任何一步失败都会把现行 token 还原，**不会出现两边都不可用**。
 */
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { rotateToken, fingerprint, tightenPermissions } from '../gateway/tokens.mjs';

function arg(name, fallback) {
    const i = process.argv.indexOf('--' + name);
    return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const agent = arg('agent', '');
if (!agent) {
    console.error('用法：node scripts/rotate-token.mjs --agent <id> [--root <root>] [--world <w>] [--grace-minutes 1440]');
    process.exit(2);
}

const root = resolve(arg('root', process.env.DSH_ZAWALUDUO_HOME?.trim() || join(homedir(), '.dsh', 'zawaluduo')));
const world = arg('world', process.env.DSH_ZAWALUDUO_WORLD?.trim() || 'default');
const graceMinutes = Number(arg('grace-minutes', '1440'));

try {
    const result = rotateToken({ root, world, agent, graceMinutes });
    console.log(`已轮换 ${agent}`);
    console.log(`  新 token 指纹：${fingerprint(result.token)}（只打指纹，别把明文写进日志）`);
    console.log(`  网关侧：${result.tokenFile}`);
    console.log(`  角色侧：${result.homeFile}`);
    console.log(`  旧 token 可用到：${new Date(result.graceUntil).toISOString()}（宽限 ${graceMinutes} 分钟）`);
    console.log('  网关每次请求重读 token 目录，不需要重启。');

    // Windows 上 chmod 只动只读位，真正的 ACL 要用 icacls；失败只提示，不当失败
    if (process.platform === 'win32') {
        try {
            execFileSync('icacls', [join(root, 'tokens'), '/inheritance:r', '/grant:r', `${process.env.USERNAME}:(OI)(CI)F`], { stdio: 'ignore' });
            console.log('  已用 icacls 收紧 tokens/ 的继承权限');
        }
        catch {
            console.log('  （icacls 不可用，tokens/ 权限未收紧；POSIX 上 chmod 已生效）');
        }
    }
    else {
        tightenPermissions(join(root, 'tokens'));
    }
}
catch (error) {
    console.error(`轮换失败：${String(error && error.message || error)}`);
    console.error('现行 token 未改动（或已还原），旧 token 仍然有效。');
    process.exit(1);
}
