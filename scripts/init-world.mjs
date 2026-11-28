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
 *       persona.md  prompt.md
 *       private/  public/{album,notes,guestbook}  outbox/
 *       diary/  space/  .dsh/  workspace/
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

function arg(name, fallback) {
    const i = process.argv.indexOf('--' + name);
    return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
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
]) {
    if (!existsSync(file)) writeFileSync(file, text);
}

console.log('已创建：');
console.log('  world ', worldDir);
console.log('  agent ', agentDir);
console.log('  根目录', root);
