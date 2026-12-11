/**
 * 世界备份与恢复（T05 / D-43）。
 *
 * 为什么不自研加密：这个项目没有安全评审，自己写 AES-GCM 封装是负债。
 * 需要加密就用 `age` / `restic` 包一层——本脚本只负责「完整、可校验、能恢复」。
 *
 * 用法：
 *   node scripts/backup.mjs                       # 备份到 <root>/backup/<时间戳>/
 *   node scripts/backup.mjs --keep 7              # 只留最近 7 份
 *   node scripts/backup.mjs --restore <目录>      # 把某份备份拷回世界根
 *   node scripts/backup.mjs --list                # 列出已有备份
 *
 * 备份内容：worlds/、tokens/、settings.json、gateway.json、zawaluduo.config.json（存在才拷）。
 * `manifest.json` 记每个文件的 sha256、字节数与总数——恢复后可以逐个核对。
 */
import { createHash } from 'node:crypto';
import {
    copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';

function arg(name, fallback) {
    const i = process.argv.indexOf('--' + name);
    return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const root = resolve(arg('root', process.env.DSH_ZAWALUDUO_HOME?.trim() || join(homedir(), '.dsh', 'zawaluduo')));
const backupRoot = join(root, 'backup');
const keep = Number(arg('keep', '7'));

/** 备份/恢复都只碰这些（世界内容 + 凭证 + 配置），日志和 run 文件不进备份。 */
const ITEMS = ['worlds', 'tokens', 'settings.json', 'gateway.json', 'zawaluduo.config.json'];

function sha256(file) {
    return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function walk(dir, out = []) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory())
            walk(full, out);
        else if (entry.isFile())
            out.push(full);
    }
    return out;
}

function stamp() {
    return new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
}

function listBackups() {
    if (!existsSync(backupRoot))
        return [];
    return readdirSync(backupRoot, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
}

function backup() {
    if (!existsSync(root)) {
        console.error(`世界根不存在：${root}`);
        process.exit(2);
    }
    const target = join(backupRoot, stamp());
    mkdirSync(target, { recursive: true });
    const files = [];
    let bytes = 0;
    for (const item of ITEMS) {
        const source = join(root, item);
        if (!existsSync(source))
            continue;
        const stats = statSync(source);
        const list = stats.isDirectory() ? walk(source) : [source];
        for (const file of list) {
            const rel = relative(root, file).split('\\').join('/');
            const dest = join(target, rel);
            mkdirSync(dirname(dest), { recursive: true });
            copyFileSync(file, dest);
            const size = statSync(dest).size;
            files.push({ path: rel, bytes: size, sha256: sha256(dest) });
            bytes += size;
        }
    }
    const manifest = {
        at: new Date().toISOString(),
        root,
        files: files.length,
        bytes,
        entries: files,
    };
    writeFileSync(join(target, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

    // 只留最近 keep 份（按名字排序 = 按时间排序）
    const all = listBackups();
    for (const name of all.slice(0, Math.max(0, all.length - Math.max(1, keep)))) {
        try {
            rmSync(join(backupRoot, name), { recursive: true, force: true });
            console.log(`  清理旧备份 ${name}`);
        }
        catch { /* 删不掉就留着 */ }
    }

    console.log(`已备份 ${files.length} 个文件 / ${(bytes / 1024).toFixed(1)} KB → ${target}`);
    console.log('  校验：node scripts/backup.mjs --verify ' + target);
    return target;
}

function verify(dir) {
    const manifestPath = join(dir, 'manifest.json');
    if (!existsSync(manifestPath)) {
        console.error(`没有 manifest.json：${dir}`);
        process.exit(2);
    }
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    let bad = 0;
    for (const entry of manifest.entries ?? []) {
        const file = join(dir, entry.path);
        if (!existsSync(file)) {
            console.log(`  ✗ 缺文件 ${entry.path}`);
            bad += 1;
            continue;
        }
        if (sha256(file) !== entry.sha256) {
            console.log(`  ✗ 校验不一致 ${entry.path}`);
            bad += 1;
        }
    }
    if (bad) {
        console.log(`校验失败：${bad} 个文件有问题`);
        process.exit(1);
    }
    console.log(`校验通过：${manifest.files} 个文件与 manifest 一致`);
}

function restore(dir) {
    const manifestPath = join(dir, 'manifest.json');
    if (!existsSync(manifestPath)) {
        console.error(`没有 manifest.json：${dir}`);
        process.exit(2);
    }
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    let copied = 0;
    for (const entry of manifest.entries ?? []) {
        const source = join(dir, entry.path);
        if (!existsSync(source))
            continue;
        const dest = join(root, entry.path);
        mkdirSync(dirname(dest), { recursive: true });
        copyFileSync(source, dest);
        copied += 1;
    }
    console.log(`已恢复 ${copied} 个文件到 ${root}`);
    console.log('  下一步：bash scripts/vm/restart.sh（或手动重启 DSH 与世界服务），再跑冒烟。');
}

if (process.argv.includes('--list')) {
    const all = listBackups();
    console.log(`备份目录：${backupRoot}`);
    for (const name of all) {
        const manifest = join(backupRoot, name, 'manifest.json');
        let note = '';
        try {
            const data = JSON.parse(readFileSync(manifest, 'utf8'));
            note = `${data.files} 个文件 / ${(data.bytes / 1024).toFixed(1)} KB`;
        }
        catch { note = '(没有 manifest)'; }
        console.log(`  ${name}  ${note}`);
    }
}
else if (process.argv.includes('--verify')) {
    const dir = process.argv[process.argv.indexOf('--verify') + 1];
    if (!dir) {
        console.error('用法：--verify <备份目录>');
        process.exit(2);
    }
    verify(resolve(dir));
}
else if (process.argv.includes('--restore')) {
    const dir = process.argv[process.argv.indexOf('--restore') + 1];
    if (!dir) {
        console.error('用法：--restore <备份目录>');
        process.exit(2);
    }
    restore(resolve(dir));
}
else {
    backup();
}
