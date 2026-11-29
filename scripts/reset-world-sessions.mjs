/**
 * 重置世界里所有角色的「会话绑定 + 工作区」。
 *
 * 做三件事（都不删数据，只挪走）：
 *   1. agent.json 里清掉 sessionId / workspaceId / woke / wokeAt / wakeError；
 *   2. 家目录下的 workspace/、.dsh/ 移到 <root>/backup/reset-<时间戳>/<agent>/；
 *   3. 打印被孤立的 DSH 会话 id（插件删不掉 DSH 的会话记录）。
 *
 * 用法：
 *   node scripts/reset-world-sessions.mjs            # 预演
 *   node scripts/reset-world-sessions.mjs --apply    # 执行
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const APPLY = process.argv.includes('--apply');
const ROOT = 'C:/Users/JQGS/.dsh/zawaluduo';
const WORLD = 'default';
const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const backup = join(ROOT, 'backup', `reset-${stamp}`);
const homesDir = join(ROOT, 'worlds', WORLD, 'homes');

const CLEAR_KEYS = ['sessionId', 'workspaceId', 'woke', 'wokeAt', 'wakeError'];
const plan = [];

for (const agent of readdirSync(homesDir)) {
    const home = join(homesDir, agent);
    const metaFile = join(home, 'agent.json');
    if (!existsSync(metaFile))
        continue;
    let meta;
    try {
        meta = JSON.parse(readFileSync(metaFile, 'utf8'));
    }
    catch {
        plan.push({ agent, metaFile, error: 'agent.json 不是合法 JSON，跳过' });
        continue;
    }
    const dirs = ['workspace', '.dsh'].filter((name) => existsSync(join(home, name)));
    plan.push({
        agent, home, metaFile, meta, dirs,
        session: typeof meta.sessionId === 'string' ? meta.sessionId : null,
    });
}

console.log(`${APPLY ? 'APPLIED' : 'DRY RUN'} — backup: ${backup}\n`);
for (const item of plan) {
    if (item.error) {
        console.log(`SKIP ${item.agent}: ${item.error}`);
        continue;
    }
    console.log(`${item.agent}: session=${item.session ?? '(none)'} dirs=${item.dirs.join(',') || '(none)'}`);
    if (!APPLY)
        continue;
    for (const name of item.dirs) {
        const to = join(backup, item.agent, name);
        mkdirSync(join(backup, item.agent), { recursive: true });
        try {
            renameSync(join(item.home, name), to);
            console.log(`  moved ${name} -> ${to}`);
        }
        catch (error) {
            console.log(`  FAILED moving ${name}: ${String(error.message || error)}`);
        }
    }
    const next = { ...item.meta };
    for (const key of CLEAR_KEYS)
        delete next[key];
    writeFileSync(item.metaFile, JSON.stringify(next, null, 2) + '\n', 'utf8');
    console.log('  agent.json cleared');
}

if (APPLY) {
    const sessions = plan.filter((item) => !item.error && item.session).map((item) => `${item.agent}: ${item.session}`);
    if (sessions.length) {
        console.log('\n这些 DSH 会话已经不再是任何角色的会话（插件删不掉 DSH 的记录）：');
        for (const line of sessions) console.log(`  ${line}`);
    }
}
