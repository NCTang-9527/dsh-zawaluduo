#!/usr/bin/env node
/**
 * T58 改包名后的旧 VM profile 升级：把 dsh-zawaluduo 迁到 dsh-zawaluduo-console。
 *
 * 只改测试 profile 的安装元数据（package.json / pnpm-lock.yaml / node_modules 软链），
 * 不改世界数据，不改 profile 的 cordis.patch.yml。幂等；改动前保留 .bak-t58 备份。
 * 用法（VM）：node scripts/vm/migrate-profile.mjs [profile目录]
 */
import { existsSync, readFileSync, writeFileSync, copyFileSync, readlinkSync, symlinkSync, unlinkSync, lstatSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const OLD = 'dsh-zawaluduo';
const NEW = 'dsh-zawaluduo-console';

/**
 * @param {string} profileDir profile 目录（含 package.json / pnpm-lock.yaml / node_modules）
 * @returns {{changed: boolean, changes: string[]}}
 */
export function migrateProfile(profileDir) {
    const changes = [];
    const pkgFile = join(profileDir, 'package.json');
    const lockFile = join(profileDir, 'pnpm-lock.yaml');
    const backup = (file) => {
        const bak = `${file}.bak-t58`;
        if (existsSync(file) && !existsSync(bak))
            copyFileSync(file, bak);
    };
    if (existsSync(pkgFile)) {
        const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'));
        let pkgChanged = false;
        if (pkg.dependencies && Object.prototype.hasOwnProperty.call(pkg.dependencies, OLD)) {
            const deps = {};
            for (const [key, value] of Object.entries(pkg.dependencies)) {
                if (key === OLD)
                    deps[NEW] = value;
                else
                    deps[key] = value;
            }
            pkg.dependencies = deps;
            pkgChanged = true;
            changes.push(`dependencies: ${OLD} → ${NEW}`);
        }
        const bundles = pkg.dsh?.profile?.bundles;
        if (Array.isArray(bundles) && bundles.includes(OLD)) {
            pkg.dsh.profile.bundles = bundles.map((name) => (name === OLD ? NEW : name));
            pkgChanged = true;
            changes.push(`bundles: ${OLD} → ${NEW}`);
        }
        if (pkgChanged) {
            backup(pkgFile);
            writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + '\n');
        }
    }
    if (existsSync(lockFile)) {
        const before = readFileSync(lockFile, 'utf8');
        const after = before.replace(/^      dsh-zawaluduo:\n/m, `      ${NEW}:\n`);
        if (after !== before) {
            backup(lockFile);
            writeFileSync(lockFile, after);
            changes.push('pnpm-lock importer key');
        }
    }
    const modules = join(profileDir, 'node_modules');
    const oldLink = join(modules, OLD);
    const newLink = join(modules, NEW);
    if (existsSync(oldLink) && lstatSync(oldLink).isSymbolicLink()) {
        const target = readlinkSync(oldLink);
        if (!existsSync(newLink))
            symlinkSync(target, newLink, 'dir');
        unlinkSync(oldLink);
        changes.push(`node_modules/${OLD} → node_modules/${NEW}`);
    }
    return { changed: changes.length > 0, changes };
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
    const profileDir = process.argv[2] || join(homedir(), '.dsh', 'profiles', 'zawaluduo');
    const result = migrateProfile(profileDir);
    console.log(result.changed ? `profile migrated: ${result.changes.join('; ')}` : 'profile already current (dsh-zawaluduo-console)');
}
