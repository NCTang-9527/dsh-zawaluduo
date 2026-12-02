/**
 * 初始化一个 v2 结构的世界（不做旧数据迁移）。
 *
 *   node scripts/init-world.mjs --world demo --agent jingjing --name 鲸鲸
 *
 * 结构：
 *   <root>/worlds/<world>/
 *     world.json
 *     shared/{lore,room,album}
 *     homes/<agent>/
 *       agent.json
 *       persona.md  prompt.md  who.md
 *       private/  public/{album,notes,guestbook}  outbox/
 *       diary/  space/  .dsh/  workspace/
 *       .gateway-token         <- 与 <root>/tokens/<id>.token 同值
 *   <root>/tokens/<id>.token
 *
 * 注意：脚本建的居民必须和「控制台建居民」写出一致的凭据，
 * 否则网关认不出这个居民，agent 的 13 个工具全部 401。
 * 已存在的 token 不会被覆盖（--force-token 可强制轮换）。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

function arg(name, fallback) {
    const i = process.argv.indexOf('--' + name);
    return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function flag(name) {
    return process.argv.includes('--' + name);
}

const home = process.env.DSH_HOME?.trim() || join(homedir(), '.dsh');
const root = process.env.DSH_ZAWALUDUO_HOME?.trim() || join(home, 'zawaluduo');
const worldId = arg('world', 'default');
const agentId = arg('agent', 'jingjing');
const agentName = arg('name', agentId);
const worldName = arg('world-name', worldId === 'default' ? '默认世界' : worldId);

const worldDir = join(root, 'worlds', worldId);
const agentDir = join(worldDir, 'homes', agentId);
const now = new Date().toISOString();

function ensure(dir) {
    mkdirSync(dir, { recursive: true });
}

ensure(join(worldDir, 'shared', 'lore'));
ensure(join(worldDir, 'shared', 'room'));
ensure(join(worldDir, 'shared', 'album'));
ensure(join(agentDir, 'private'));
ensure(join(agentDir, 'public', 'album'));
ensure(join(agentDir, 'public', 'notes'));
ensure(join(agentDir, 'public', 'guestbook'));
ensure(join(agentDir, 'outbox'));
ensure(join(agentDir, 'diary'));
ensure(join(agentDir, 'space'));
ensure(join(agentDir, '.dsh'));
ensure(join(agentDir, 'workspace'));

const worldFile = join(worldDir, 'world.json');
if (!existsSync(worldFile)) {
    writeFileSync(worldFile, JSON.stringify({ schemaVersion: 2, id: worldId, name: worldName, createdAt: now }, null, 2) + '\n');
}

const agentFile = join(agentDir, 'agent.json');
if (!existsSync(agentFile)) {
    writeFileSync(agentFile, JSON.stringify({
        schemaVersion: 2, id: agentId, name: agentName,
        color: '#c9a227', role: 'resident', createdAt: now,
    }, null, 2) + '\n');
}

for (const [file, text] of [
    [join(agentDir, 'persona.md'), `# ${agentName}\n\n（在这里写她是谁。）\n`],
    [join(agentDir, 'prompt.md'), `# 世界\n\n（在这里写她看到的世界。）\n`],
    [join(agentDir, 'who.md'), `# ${agentName}\n\n名字：${agentName}\n称呼：\n一句话：\n`],
]) {
    if (!existsSync(file)) writeFileSync(file, text);
}

// ---- 凭据：与控制台 createAgentLayout 对齐 ----
// 网关从 <root>/tokens/<id>.token 认人，agent 工具从 homes/<id>/.gateway-token 读 token。
// 两处必须同值，缺任何一个这个居民都调不动工具。
const tokenFile = join(root, 'tokens', `${agentId}.token`);
const homeTokenFile = join(agentDir, '.gateway-token');
ensure(join(root, 'tokens'));

function readToken(file) {
    if (!existsSync(file)) return undefined;
    const text = readFileSync(file, 'utf8').trim();
    return text || undefined;
}

const existing = readToken(tokenFile) ?? readToken(homeTokenFile);
let token;
let tokenSource;
if (existing && !flag('force-token')) {
    token = existing;
    tokenSource = '沿用已有';
}
else {
    token = randomBytes(24).toString('hex');
    tokenSource = existing ? '轮换' : '新建';
}
writeFileSync(tokenFile, token + '\n', { mode: 0o600 });
writeFileSync(homeTokenFile, token + '\n', { mode: 0o600 });

console.log('已创建：');
console.log('  world ', worldDir);
console.log('  agent ', agentDir);
console.log('  根目录', root);
console.log(`  token  ${tokenSource}（tokens/${agentId}.token 与 homes/${agentId}/.gateway-token 已同步）`);
