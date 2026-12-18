/**
 * T58 发布元数据契约（node:test，零依赖）：三包命名/私有位/同版本/engines/files/CHANGELOG。
 * 实际 npm pack --dry-run 由发布检查执行；这里钉住清单，防以后改名或误加 private 回归。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { migrateProfile } from '../scripts/vm/migrate-profile.mjs';

const REPO = join(import.meta.dirname, '..');
const readJson = (rel) => JSON.parse(readFileSync(join(REPO, rel), 'utf8'));
const root = readJson('package.json');
const plugin = readJson('plugin/package.json');
const agent = readJson('agent/package.json');
const DSH_RANGE = '>=0.2.2-rc.5 <0.4.0-0';

test('T58 命名：根保持 dsh-zawaluduo 私有工作区；console 与 agent 去 private、可发布', () => {
    assert.equal(root.name, 'dsh-zawaluduo');
    assert.equal(root.private, true);
    assert.equal(plugin.name, 'dsh-zawaluduo-console');
    assert.equal(agent.name, 'dsh-zawaluduo-agent');
    assert.equal(plugin.private, undefined);
    assert.equal(agent.private, undefined);
    assert.ok(!('private' in plugin) && !('private' in agent));
    // T58 改包名回归：WebUI 客户端 bundle 的 ModuleLoader id 必须跟包名一致，
    // 否则 HTML 引用了新 bundle，模块却注册成旧 id，侧栏 THE WORLD 不出现。
    const client = readFileSync(join(REPO, 'plugin/client.js'), 'utf8');
    assert.match(client, /window\.__ModuleLoader__\.load\(\{\s*id: 'dsh-zawaluduo-console'/);
});

test('T58 版本线：三包同号为 0.1.0，CHANGELOG 从 0.1.0 起', () => {
    assert.equal(root.version, '0.1.0');
    assert.equal(plugin.version, root.version);
    assert.equal(agent.version, root.version);
    const changelog = readFileSync(join(REPO, 'CHANGELOG.md'), 'utf8');
    assert.match(changelog, /^# Changelog/m);
    assert.match(changelog, /^## 0\.1\.0 — 2026-12-15/m);
    assert.match(changelog, /dsh-zawaluduo-console/);
});

test('T58 engines：三包都声明 node >=22.5 与 dsh 0.2.2-rc.5 起、<0.3', () => {
    for (const [label, pkg] of [['root', root], ['plugin', plugin], ['agent', agent]]) {
        assert.equal(pkg.engines?.node, '>=22.5', `${label} engines.node`);
        assert.equal(pkg.engines?.dsh, DSH_RANGE, `${label} engines.dsh`);
    }
    assert.ok(DSH_RANGE.includes('0.2.2-rc.5'));
});

test('T58 plugin 包：改名后 cordis patch 同步、files 只含运行时白名单', () => {
    const patch = readFileSync(join(REPO, 'plugin/cordis.patch.yml'), 'utf8');
    assert.match(patch, /name:\s*'dsh-zawaluduo-console'/);
    assert.ok(!/name:\s*'dsh-zawaluduo'\s*$/m.test(patch), '不能仍引用旧包名');
    assert.deepEqual(plugin.files, ['index.js', 'client.js', 'cordis.patch.yml', 'locale/*.json', 'docs', 'icon.svg']);
    assert.equal(plugin.dsh?.client?.platform, 'web');
});

test('T58 根 files 白名单与 agent 白名单：包含发布所需、排除 tests/ui-preview', () => {
    for (const want of ['README.md', 'CHANGELOG.md', 'LICENSE', 'agent/', 'plugin/', 'gateway/', 'moments/', 'docs/'])
        assert.ok(root.files.includes(want), `root files 应有 ${want}`);
    assert.ok(!root.files.some((f) => f.startsWith('tests') || f.startsWith('ui-preview')));
    assert.deepEqual(agent.files, ['index.js', 'watch.js', 'cordis.patch.yml']);
    assert.ok(existsSync(join(REPO, 'plugin/docs/DETAIL.md')));
    assert.ok(existsSync(join(REPO, 'README.md')));
});

test('T58 文档：配置/部署示例已用 dsh-zawaluduo-console，不再让用户装旧同名包', () => {
    const config = readFileSync(join(REPO, 'docs/11-配置参考.md'), 'utf8');
    assert.match(config, /"dsh-zawaluduo-console": "file:…"/);
    assert.match(config, /"dsh-zawaluduo-console", "dsh-zawaluduo-agent"/);
    const deploy = readFileSync(join(REPO, 'docs/04-部署清单.md'), 'utf8');
    assert.match(deploy, /加一行 "dsh-zawaluduo-console"/);
    const guide = readFileSync(join(REPO, 'docs/13-开发指南.md'), 'utf8');
    assert.match(guide, /T58 已改名 `dsh-zawaluduo-console`/);
});

test('T58 发布清单：docs/13 §9 八项全部勾选，不再残留旧 195/562 例数字', () => {
    const guide = readFileSync(join(REPO, 'docs/13-开发指南.md'), 'utf8');
    const section = guide.slice(guide.indexOf('## 9. 发布清单'), guide.indexOf('## 10. 提交信息'));
    const items = section.split('\n').filter((line) => /^- \[[ x]\]/.test(line));
    assert.equal(items.length, 8);
    assert.ok(items.every((line) => line.startsWith('- [x]')), '八项应全部勾选');
    assert.match(section, /568 例/);
    assert.match(section, /46 个 Markdown、281 条相对链接/);
    assert.match(section, /v0\.1\.0/);
    assert.ok(!/195 例）/.test(section.replace('旧清单「195 例」已过时', '')), '不能再用旧数字当当前基线');
});

test('T58/VM 验收输入：vm-test 推送包含 docs/CHANGELOG/moments，避免 VM 因旧文档假红', () => {
    const script = readFileSync(join(REPO, 'scripts/vm-test.mjs'), 'utf8');
    const match = /const PUSH_PATHS = \[([^\]]+)\];/.exec(script);
    assert.ok(match, '应能读到 PUSH_PATHS');
    const pushed = [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    for (const rel of ['plugin', 'gateway', 'agent', 'moments', 'server', 'tests', 'scripts', 'docs', 'package.json', 'README.md', 'CHANGELOG.md', 'LICENSE'])
        assert.ok(pushed.includes(rel), `VM 推送应包含 ${rel}`);
    assert.ok(!pushed.some((rel) => rel === 'data' || rel === 'node_modules' || rel === '.git'));
});

test('T58/旧 VM profile 升级：旧包名依赖/bundles/lock 迁到 console，保留备份且幂等', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zawaluduo-profile-'));
    try {
        mkdirSync(join(dir, 'node_modules'), { recursive: true });
        const legacyPkg = {
            name: 'dsh-profile-zawaluduo', private: true,
            dependencies: { 'dsh-zawaluduo': 'link:/home/nctang/dsh-zawaluduo/plugin', 'dsh-zawaluduo-agent': 'link:/home/nctang/dsh-zawaluduo/agent' },
            dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', 'dsh-zawaluduo', 'dsh-zawaluduo-agent'] } },
        };
        writeFileSync(join(dir, 'package.json'), JSON.stringify(legacyPkg, null, 2) + '\n');
        writeFileSync(join(dir, 'pnpm-lock.yaml'), "importers:\n\n  .:\n    dependencies:\n      dsh-zawaluduo:\n        specifier: link:/x\n      dsh-zawaluduo-agent:\n        specifier: link:/y\n");
        const first = migrateProfile(dir);
        assert.equal(first.changed, true);
        const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
        assert.deepEqual(pkg.dependencies, { 'dsh-zawaluduo-console': 'link:/home/nctang/dsh-zawaluduo/plugin', 'dsh-zawaluduo-agent': 'link:/home/nctang/dsh-zawaluduo/agent' });
        assert.deepEqual(pkg.dsh.profile.bundles, ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', 'dsh-zawaluduo-console', 'dsh-zawaluduo-agent']);
        assert.match(readFileSync(join(dir, 'pnpm-lock.yaml'), 'utf8'), /^      dsh-zawaluduo-console:\n/m);
        assert.ok(!/^      dsh-zawaluduo:\n/m.test(readFileSync(join(dir, 'pnpm-lock.yaml'), 'utf8')));
        assert.ok(existsSync(join(dir, 'package.json.bak-t58')));
        assert.ok(existsSync(join(dir, 'pnpm-lock.yaml.bak-t58')));
        const backup = JSON.parse(readFileSync(join(dir, 'package.json.bak-t58'), 'utf8'));
        assert.ok('dsh-zawaluduo' in backup.dependencies, '备份应保留迁移前旧名');
        const second = migrateProfile(dir);
        assert.deepEqual(second, { changed: false, changes: [] });
        assert.equal(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).dependencies['dsh-zawaluduo-console'], 'link:/home/nctang/dsh-zawaluduo/plugin');
    }
    finally { rmSync(dir, { recursive: true, force: true }); }
});

test('T2.5/付费拍验收：必须等真实 ran/dead-letter 与 endedAt，并在还原根节奏时同步还原 world.beatTimes', () => {
    const script = readFileSync(join(REPO, 'scripts/vm/beat.sh'), 'utf8');
    assert.match(script, /WORLD_SETTINGS="\$ROOT\/worlds\/\$WORLD\/settings\.json"/);
    assert.match(script, /world\['beatTimes'\] = sorted\(times\)/);
    assert.match(script, /if \[ -z "\$DONE" \]; then/);
    assert.match(script, /s in \('ran','dead-letter'\)/);
    assert.match(script, /and entries:/);
});

test('T4.1/VM 验收：只有非空回合摘要才要求【你上一轮】，整轮 wait 的空摘要按产品规则不注入', () => {
    const script = readFileSync(join(REPO, 'scripts/vm/check.sh'), 'utf8');
    assert.match(script, /INJECTABLE=0/);
    assert.match(script, /grep -q '\^这一轮你没做什么'/);
    assert.match(script, /if \[ "\$INJECTABLE" = "1" \]; then/);
    assert.match(script, /今天只有空回合摘要（这一轮你没做什么），T4\.1 不注入/);
});
