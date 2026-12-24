#!/usr/bin/env node
/**
 * QQ 机器人接入助手（C 系列 · 主 agent 主动消息）。
 *
 * 它做三件事：
 *   1. 检查当前 DSH profile 是否装了 `@deepseek-ai/dsh-im-bundle`，并把它加进
 *      `package.json → dsh.profile.bundles`（不加进 bundles 装了也不会加载）；
 *   2. 没装时告诉你（或加 `--apply` 自动跑）安装命令：`dsh plugin --profile <name> add …`；
 *   3. 打印接下来在 WebUI 里的四步：机器人页建 QQ 机器人 → 运行页一键配置 → 私聊第一句自动绑定 → 设置里调主动消息频率。
 *
 * 用法：
 *   node scripts/setup-qq-bot.mjs                 # 只检查、打印步骤（不动任何文件）
 *   node scripts/setup-qq-bot.mjs --apply         # 安装 im-bundle（如果缺）并把 bundle 加进 profile 的 bundles
 *   node scripts/setup-qq-bot.mjs --profile zawaluduo --version 0.3.0-rc.4 --apply
 *
 * 说明：改的是 `$DSH_HOME/profiles/<profile>`（默认 `~/.dsh/profiles/zawaluduo`）。
 * 安装/改 bundles 前会自动备份 `package.json.bak-setup-qq-<时间>`；改完要重启 DSH 才生效。
 * 本脚本不碰机器人凭据、不登录 QQ、不改 access；那些在 WebUI 的「机器人」页里做。
 */
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const has = (name) => args.includes(name);
const value = (name, fallback) => {
    const i = args.indexOf(name);
    return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const PKG = '@deepseek-ai/dsh-im-bundle';
const profile = value('--profile', process.env.DSH_PROFILE || 'zawaluduo');
const home = process.env.DSH_HOME || join(homedir(), '.dsh');
const dir = join(home, 'profiles', profile);
const manifest = join(dir, 'package.json');

function dshVersion() {
    const explicit = value('--version', '');
    if (explicit)
        return explicit;
    try {
        const r = spawnSync(process.platform === 'win32' ? 'dsh.cmd' : 'dsh', ['--version'], { encoding: 'utf8', timeout: 15000 });
        const out = String(r.stdout || '').trim().split(/\s+/).pop();
        return /^\d+\.\d+\.\d+/.test(out || '') ? out : '';
    }
    catch {
        return '';
    }
}

if (!existsSync(manifest)) {
    console.error(`找不到 profile：${manifest}`);
    console.error('请确认 --profile 或 DSH_PROFILE 指向正在用的 DSH profile（例如 zawaluduo）。');
    process.exit(1);
}

let pkg;
try {
    pkg = JSON.parse(readFileSync(manifest, 'utf8').replace(/^\uFEFF/, ''));
}
catch (error) {
    console.error(`读不了 ${manifest}：${error.message}`);
    process.exit(1);
}
const deps = pkg.dependencies || {};
const bundles = pkg.dsh?.profile?.bundles || [];
const installed = Boolean(deps[PKG]);
const listed = bundles.includes(PKG);

console.log(`profile：${profile}（${dir}）`);
console.log(`  ${PKG}：${installed ? '已安装 ' + deps[PKG] : '未安装'}`);
console.log(`  dsh.profile.bundles：${listed ? '已包含' : '未包含'}`);
console.log('');

const version = dshVersion() || '0.3.0-rc.4';
const addArgs = ['plugin', '--profile', profile, 'add', `${PKG}@${version}`];

if (!installed && !has('--apply')) {
    console.log('下一步（复制到终端跑；版本号要跟你的 DSH 一致）：');
    console.log(`  dsh ${addArgs.join(' ')}`);
    console.log(`  node scripts/setup-qq-bot.mjs --profile ${profile} --apply`);
    console.log('');
}

if (has('--apply')) {
    if (!installed) {
        console.log(`正在安装 ${PKG}@${version} …（要联网；耗时可能几分钟）`);
        const r = spawnSync(process.platform === 'win32' ? 'dsh.cmd' : 'dsh', addArgs, { stdio: 'inherit', timeout: 15 * 60 * 1000 });
        if (r.error) {
            console.error(`安装失败：${r.error.message}`);
            process.exit(1);
        }
        if (r.status !== 0) {
            console.error(`dsh plugin add 退出码 ${r.status}；没有改 bundles。`);
            process.exit(1);
        }
        pkg = JSON.parse(readFileSync(manifest, 'utf8').replace(/^\uFEFF/, ''));
    }
    const fresh = JSON.parse(readFileSync(manifest, 'utf8').replace(/^\uFEFF/, ''));
    const freshDeps = fresh.dependencies || {};
    if (!freshDeps[PKG]) {
        console.error('安装命令跑完了，但 profile 的 dependencies 里还是没有 im-bundle；请把上面的输出发给助手看。');
        process.exit(1);
    }
    const freshBundles = fresh.dsh?.profile?.bundles || [];
    if (!freshBundles.includes(PKG)) {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const backup = join(dir, `package.json.bak-setup-qq-${stamp}`);
        copyFileSync(manifest, backup);
        fresh.dsh = fresh.dsh || {};
        fresh.dsh.profile = fresh.dsh.profile || {};
        fresh.dsh.profile.bundles = [...freshBundles, PKG];
        writeFileSync(manifest, JSON.stringify(fresh, null, 2) + '\n', 'utf8');
        console.log(`已把 ${PKG} 加进 dsh.profile.bundles（备份：${backup}）`);
    }
    else {
        console.log('bundles 里已有 im-bundle，不用改。');
    }
    console.log('装好了：请重启 DSH（或重启桌面版）让 im-bundle 生效。');
    console.log('');
}

console.log('接下来在 WebUI 里做（每步都是界面操作）：');
console.log('  1) 重启 DSH 后，左侧栏出现「机器人」→ 添加机器人 → 平台选 QQ → 扫码新建（或填已有 App ID / Secret）→ 保存，应显示在线。');
console.log('  2) 打开 THE WORLD → 运行 → 「对外消息 · IM 中转桥」→ 点「一键配置」。');
console.log('     （它会把机器人 access 收成只有主人、去掉官方 dispatch、打开桥并设自动绑定到该世界主 agent。）');
console.log('  3) 用主人自己的 QQ 给机器人私聊发一句话 → 自动绑定，并收到主 agent 的回信。');
console.log('  4) THE WORLD → 设置 → 「主动消息（给主人发消息）」：启用、每天最多几条、最小间隔、静默时段（北京时间），保存。');
console.log('  5) 想立刻看效果：运行页「主人信箱」；主 agent 在回合里用 tell_owner 发的消息会出现在这里，也会发到绑定的 QQ。');
console.log('');
console.log('排查：若 QQ 收不到主动消息，看「运行」页主人信箱里的投递状态（待投递 / 已发到 QQ/飞书 / 投递失败：…）。');
console.log('      QQ 官方机器人对无入站上下文的主动消息可能有限制；被拒时消息仍留在主人信箱。');
