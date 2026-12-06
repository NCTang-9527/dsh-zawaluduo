#!/usr/bin/env node
/**
 * 一条命令跑完「本地 → VM」的整套测试。
 *
 * 为什么要有它：这两天反复在做同样七件事——改完代码 `node --check`、跑单测、
 * 把改过的文件 scp 上去并逐个核 sha256、重启 DSH、重启世界服务、跑冒烟、curl 几个诊断接口。
 * 每一步都踩过坑（引号、时区、pkill 杀自己、漏推文件），于是固化成脚本。
 *
 * 用法（在宿主上，仓库根目录）：
 *
 *   node scripts/vm-test.mjs              # 本地 + 推送 + VM 单测 + 重启 + 冒烟 + 验收
 *   node scripts/vm-test.mjs --skip-push  # 只跑（已经推过）
 *   node scripts/vm-test.mjs --beat       # 额外真起一拍（会花钱）
 *   node scripts/vm-test.mjs --tests-only # 只跑本地单测
 *
 * 环境变量：
 *   VM_HOST      默认 nctang@192.168.116.129
 *   VM_DIR       默认 /home/nctang/dsh-zawaluduo
 *   SSH_ASKPASS  默认 <仓库>/../.tmp/sshtest/askpass.cmd
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
    closeSync, existsSync, openSync, readFileSync, readdirSync, rmSync, statSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
const VM_HOST = process.env.VM_HOST ?? 'nctang@192.168.116.129';
const VM_DIR = process.env.VM_DIR ?? '/home/nctang/dsh-zawaluduo';
const ASKPASS_DIR = process.env.SSH_ASKPASS_DIR ?? resolve(REPO, '..', '.tmp', 'sshtest');
const TARBALL = join(tmpdir(), `dsh-src-${Date.now()}.tgz`);
const REMOTE_TARBALL = '/tmp/dsh-src.tgz';

const args = new Set(process.argv.slice(2));
const SKIP_PUSH = args.has('--skip-push');
const BEAT = args.has('--beat');
const TESTS_ONLY = args.has('--tests-only');

/** 推上去的源码目录（不含 data/、node_modules、.git）。 */
const PUSH_PATHS = ['plugin', 'gateway', 'agent', 'tests', 'scripts', 'package.json'];
/** 语法检查的目标（node --check 只吃单文件）。 */
const SYNTAX_DIRS = ['plugin', 'gateway', 'agent'];

const steps = [];
let failed = 0;

function record(name, okFlag, detail = '') {
    steps.push({ name, ok: okFlag, detail });
    if (!okFlag)
        failed += 1;
    process.stdout.write(`${okFlag ? '✓' : '✗'} ${name}${detail ? `  —— ${detail}` : ''}\n`);
}

let captureSeq = 0;

/**
 * 跑一个外部命令。
 *
 * **不能直接用 `stdio: 'pipe'`**：宿主上有沙箱，管道式 stdio 会 EPERM
 * （子进程开不了命名管道）。所以「要抓输出」时把 stdout/stderr 重定向到临时文件再读，
 * 「不需要输出」时直接 inherit——两种都不走管道。
 */
function run(command, argv, options = {}) {
    const cwd = options.cwd ?? REPO;
    if (!options.capture)
        return spawnSync(command, argv, { cwd, stdio: 'inherit', env: sshEnv(), shell: false });

    const base = join(tmpdir(), `dsh-cap-${process.pid}-${captureSeq++}`);
    const outFile = `${base}.out`;
    const errFile = `${base}.err`;
    const outFd = openSync(outFile, 'w');
    const errFd = openSync(errFile, 'w');
    let result;
    try {
        result = spawnSync(command, argv, { cwd, stdio: ['ignore', outFd, errFd], env: sshEnv(), shell: false });
    }
    finally {
        closeSync(outFd);
        closeSync(errFd);
    }
    const stdout = existsSync(outFile) ? readFileSync(outFile, 'utf8') : '';
    const stderr = existsSync(errFile) ? readFileSync(errFile, 'utf8') : '';
    rmSync(outFile, { force: true });
    rmSync(errFile, { force: true });
    return { status: result.status, error: result.error, stdout, stderr };
}

/** ssh/scp 需要密码时靠 askpass；缺了就直接告诉人怎么配。 */
function sshEnv() {
    const askpass = join(ASKPASS_DIR, process.platform === 'win32' ? 'askpass.cmd' : 'askpass.sh');
    if (!existsSync(askpass))
        return { ...process.env };
    return {
        ...process.env,
        SSH_ASKPASS: askpass,
        SSH_ASKPASS_REQUIRE: 'force',
        DISPLAY: process.env.DISPLAY ?? ':0',
    };
}

const SSH_OPTS = [
    '-o', 'StrictHostKeyChecking=no',
    '-o', `UserKnownHostsFile=${join(ASKPASS_DIR, 'known_hosts')}`,
    '-o', 'PreferredAuthentications=password',
    '-o', 'PubkeyAuthentication=no',
    '-o', 'NumberOfPasswordPrompts=1',
    '-o', 'LogLevel=ERROR',
];

function ssh(remoteCommand, options = {}) {
    return run('ssh', [...SSH_OPTS, VM_HOST, remoteCommand], options);
}

function sha256(file) {
    return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function walk(dir, out = []) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name === 'node_modules' || entry.name === '.git')
                continue;
            walk(full, out);
        }
        else {
            out.push(full);
        }
    }
    return out;
}

/** 推上去的文件清单（相对仓库）。 */
function pushedFiles() {
    const files = [];
    for (const item of PUSH_PATHS) {
        const full = join(REPO, item);
        if (!existsSync(full))
            continue;
        if (statSync(full).isDirectory())
            walk(full, files);
        else
            files.push(full);
    }
    return [...new Set(files)];
}

// ── 1. 本地语法 ───────────────────────────────────────────────────────────

function localSyntax() {
    const files = [];
    for (const dir of SYNTAX_DIRS)
        walk(join(REPO, dir), files);
    const list = files.filter((file) => /\.(mjs|js)$/.test(file));
    let broken = '';
    for (const file of list) {
        const result = run(process.execPath, ['--check', file], { capture: true, allowFail: true });
        if (result.status !== 0) {
            broken = relative(REPO, file);
            process.stderr.write(result.stderr ?? '');
            break;
        }
    }
    record(`本地语法（${list.length} 个文件）`, !broken, broken);
}

// ── 2. 本地单测 ───────────────────────────────────────────────────────────

function localTests() {
    const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));
    const argv = pkg.scripts.test.split(' ').slice(1);
    const result = run(process.execPath, argv, { capture: true, allowFail: true });
    const text = `${result.stdout ?? ''}${result.stderr ?? ''}`;
    const line = (text.match(/^ℹ (?:tests|pass|fail) \d+$/gm) ?? []).join(' ').replace(/\n/g, ' ');
    if (result.status !== 0)
        process.stderr.write(text.slice(-3000));
    record('本地单测', result.status === 0, line);
}

// ── 3. 推送 + 校验 ────────────────────────────────────────────────────────

function push() {
    const tar = run('tar', ['-czf', TARBALL, ...PUSH_PATHS], { capture: true, allowFail: true });
    if (tar.status !== 0) {
        record('打包源码', false, String(tar.stderr ?? '').slice(0, 200));
        return false;
    }
    const scp = run('scp', [...SSH_OPTS, TARBALL, `${VM_HOST}:${REMOTE_TARBALL}`], { capture: true, allowFail: true });
    if (scp.status !== 0) {
        record('上传源码包', false, String(scp.stderr ?? '').slice(0, 200));
        return false;
    }
    const extract = ssh(`cd ${VM_DIR} && tar -xzf ${REMOTE_TARBALL} && rm -f ${REMOTE_TARBALL}`, { capture: true, allowFail: true });
    if (extract.status !== 0) {
        record('解包', false, String(extract.stderr ?? '').slice(0, 200));
        return false;
    }
    record('推送源码', true);

    // 逐个核 sha256：漏推一个文件，后面所有测试都是白跑
    const files = pushedFiles();
    const local = new Map(files.map((file) => [relative(REPO, file).split(sep).join('/'), sha256(file)]));
    const remote = ssh(`cd ${VM_DIR} && sha256sum ${[...local.keys()].map((x) => `'${x}'`).join(' ')}`, { capture: true, allowFail: true });
    const remoteMap = new Map();
    for (const line of String(remote.stdout ?? '').split('\n')) {
        const match = /^([0-9a-f]{64})\s+(.+)$/.exec(line.trim());
        if (match)
            remoteMap.set(match[2].replace(/^\*/, ''), match[1]);
    }
    const bad = [...local.entries()].filter(([file, hash]) => remoteMap.get(file) !== hash).map(([file]) => file);
    record(`sha256 校验（${local.size} 个文件）`, bad.length === 0, bad.slice(0, 5).join(', '));
    return bad.length === 0;
}

// ── 4. VM 侧 ──────────────────────────────────────────────────────────────

function remoteSuite() {
    const beat = BEAT ? 'BEAT=1 ' : '';
    const result = ssh(`cd ${VM_DIR} && ${beat}bash scripts/vm/all.sh`, { capture: true, allowFail: true });
    process.stdout.write(String(result.stdout ?? ''));
    if (result.stderr)
        process.stderr.write(String(result.stderr));
    record('VM 套件（单测/重启/冒烟/验收）', result.status === 0);
    return result.status === 0;
}

// ── 主流程 ────────────────────────────────────────────────────────────────

process.stdout.write(`仓库：${REPO}\nVM：${VM_HOST}:${VM_DIR}\n\n`);

localSyntax();
localTests();

if (TESTS_ONLY) {
    process.stdout.write(`\n${failed ? '有失败' : '本地全绿'}\n`);
    process.exit(failed ? 1 : 0);
}

if (!SKIP_PUSH && !push())
    process.stdout.write('\n推送失败，后面的 VM 检查跳过\n');
else
    remoteSuite();

process.stdout.write('\n');
for (const step of steps)
    process.stdout.write(`${step.ok ? '✓' : '✗'} ${step.name}${step.detail ? `  —— ${step.detail}` : ''}\n`);
process.exit(failed ? 1 : 0);
