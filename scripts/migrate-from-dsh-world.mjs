/**
 * 从 dsh-world 的旧目录迁移到 THE WORLD 自己的根目录。
 *
 *   ~/.dsh/worlds/<world>/        （旧，dsh-world 的）
 *   ~/.dsh/zawaluduo/worlds/<world>/   （新，我们自己的）
 *
 * 只搬世界内容：人设、世界提示词、说说、日记、房间。
 * 不搬 world.json / life.json —— 那是 dsh-world 的运行时状态，我们不用。
 *
 * 用法：node scripts/migrate-from-dsh-world.mjs [--dry-run]
 */
import { cpSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const dryRun = process.argv.includes('--dry-run');
const home = process.env.DSH_HOME?.trim() || join(homedir(), '.dsh');
const legacyRoot = join(home, 'worlds');
const newRoot = join(process.env.DSH_ZAWALUDUO_HOME?.trim() || join(home, 'zawaluduo'), 'worlds');

function copy(src, dst) {
    if (!existsSync(src)) return false;
    if (dryRun) {
        console.log('would copy', src, '->', dst);
        return true;
    }
    mkdirSync(join(dst, '..'), { recursive: true });
    cpSync(src, dst, { recursive: true, dereference: true });
    console.log('copied', src, '->', dst);
    return true;
}

if (!existsSync(legacyRoot)) {
    console.log('没有旧目录，跳过：', legacyRoot);
    process.exit(0);
}

const worlds = readdirSync(legacyRoot, { withFileTypes: true })
    .filter((e) => e.isDirectory() || e.isSymbolicLink())
    .map((e) => e.name);

for (const world of worlds) {
    const src = join(legacyRoot, world);
    const dst = join(newRoot, world);
    if (existsSync(join(dst, 'meta.json'))) {
        console.log('已存在，跳过：', dst);
        continue;
    }
    console.log(`\n== 世界 ${world} ==`);
    copy(join(src, 'persona.md'), join(dst, 'persona.md'));
    copy(join(src, 'world-prompt.md'), join(dst, 'world-prompt.md'));
    copy(join(src, 'space', 'posts.jsonl'), join(dst, 'space', 'posts.jsonl'));
    copy(join(src, 'diary'), join(dst, 'diary'));
    copy(join(src, 'room'), join(dst, 'room'));

    const meta = {
        name: world === 'default' ? '默认世界' : world,
        createdAt: new Date().toISOString(),
        migratedFrom: src,
    };
    if (!dryRun) {
        mkdirSync(dst, { recursive: true });
        writeFileSync(join(dst, 'meta.json'), JSON.stringify(meta, null, 2) + '\n', 'utf8');
        console.log('wrote', join(dst, 'meta.json'));
    } else {
        console.log('would write meta.json', meta);
    }
}

if (!dryRun) {
    console.log('\n完成。新根目录：', newRoot);
    for (const world of worlds) {
        const dst = join(newRoot, world);
        const count = (p) => {
            try { return readdirSync(p).length; } catch { return 0; }
        };
        const size = (p) => {
            try { return statSync(p).size; } catch { return 0; }
        };
        console.log(` ${world}: 日记 ${count(join(dst, 'diary'))} · 房间 ${count(join(dst, 'room'))} · persona ${size(join(dst, 'persona.md'))} B · prompt ${size(join(dst, 'world-prompt.md'))} B`);
    }
}
