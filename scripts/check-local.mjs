#!/usr/bin/env node
/**
 * 一条命令跑完「本地能验的全部」。
 *
 * 为什么要有它：T4 尾声这一轮，验证动作是同一套手工序列——`node --check` 改过的文件、
 * `npm test`、`git diff --check`、再用临时世界把「时段 / 大多在 / 偶遇 / 每日提示」
 * 各跑一遍看真实输出。每次重敲，每次漏一步。
 *
 * 和 `scripts/vm-test.mjs` 的分工：
 *   - **本脚本**：纯本地、零网络、零花费，改完代码立刻能跑；
 *   - **vm-test.mjs**：推 VM、重启、冒烟、真机验收（`scripts/vm/check.sh`）。
 *
 * 用法（仓库根目录）：
 *
 *   node scripts/check-local.mjs        # = npm run check
 *   node scripts/check-local.mjs --quiet  # 只报结果，不打印单测尾部
 *
 * 退出码：0 全过；1 有失败。
 */
import { spawnSync } from 'node:child_process';
import {
    closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync,
    readdirSync, rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { renderTimeBlock } from '../plugin/lib/clockface.mjs';
import { buildRelations, describeRelation } from '../plugin/lib/relations.mjs';
import {
    buildFacts, relativeDayWord, renderFactsForAgent,
} from '../plugin/lib/checkpoint.mjs';
import {
    addPromise, hintShownOn, markHintShown, openPromises, renderDailyPromiseHint,
} from '../gateway/promises.mjs';
import { createWorldEngine } from '../gateway/world.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
const QUIET = process.argv.includes('--quiet');

/** 语法检查的目录（`node --check` 只吃单文件）。 */
const SYNTAX_DIRS = ['plugin', 'gateway', 'agent', 'moments', 'scripts', 'tests'];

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
 * **不能用 `stdio: 'pipe'`**：宿主沙箱禁止管道式 stdio（子进程开不了命名管道，EPERM）。
 * 要抓输出就重定向到临时文件再读；不需要输出就直接 inherit。
 */
function run(command, argv, options = {}) {
    const cwd = options.cwd ?? REPO;
    if (!options.capture)
        return spawnSync(command, argv, { cwd, stdio: 'inherit', shell: false });

    const base = join(tmpdir(), `dsh-local-${process.pid}-${captureSeq++}`);
    const outFile = `${base}.out`;
    const errFile = `${base}.err`;
    const outFd = openSync(outFile, 'w');
    const errFd = openSync(errFile, 'w');
    let result;
    try {
        result = spawnSync(command, argv, { cwd, stdio: ['ignore', outFd, errFd], shell: false });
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

function walk(dir, out = []) {
    let entries;
    try {
        entries = readdirSync(dir, { withFileTypes: true });
    }
    catch {
        return out;
    }
    for (const entry of entries) {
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

// ── 1. 语法 ──────────────────────────────────────────────────────────────

function checkSyntax() {
    const files = [];
    for (const dir of SYNTAX_DIRS)
        walk(join(REPO, dir), files);
    const list = files.filter((file) => /\.(mjs|js)$/.test(file));
    for (const file of list) {
        const result = run(process.execPath, ['--check', file], { capture: true });
        if (result.status !== 0) {
            process.stderr.write(String(result.stderr ?? ''));
            record('语法检查', false, relative(REPO, file));
            return;
        }
    }
    record(`语法检查（${list.length} 个文件）`, true);
}

// ── 2. 全量单测 ──────────────────────────────────────────────────────────

function checkTests() {
    const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));
    const argv = String(pkg.scripts?.test ?? '').trim().split(/\s+/);
    const command = argv[0] === 'node' ? process.execPath : argv[0];
    const result = run(command, argv.slice(1), { capture: true });
    const text = `${result.stdout ?? ''}${result.stderr ?? ''}`;
    if (!QUIET && result.status !== 0)
        process.stderr.write(text.slice(-4000));
    const count = (label) => {
        const match = new RegExp(`^ℹ ${label} (\\d+)$`, 'm').exec(text);
        return match ? Number(match[1]) : undefined;
    };
    const total = count('tests');
    const pass = count('pass');
    const fail = count('fail');
    const okFlag = result.status === 0 && fail === 0 && total !== undefined && total === pass;
    record('全量单测', okFlag, total === undefined ? '没解析到结果' : `${pass}/${total} 通过，失败 ${fail ?? '?'}`);
    return okFlag;
}

// ── 3. 路径字面量哨兵（T11.5：只认 layout 一个来源） ────────────────────

function checkLayoutLint() {
    const result = run(process.execPath, [join(REPO, 'scripts', 'lint-layout.mjs')], { capture: true });
    const text = String(result.stdout ?? '').trim();
    if (result.status !== 0)
        process.stderr.write(`${text}\n`);
    record('路径字面量检查（layout 唯一来源）', result.status === 0, text.split('\n')[0] ?? '');
}

// ── 4. 路由对账（静态：每个路由要么被只读探针覆盖，要么列在「千万别打」里） ──

function checkRoutes() {
    const result = run(process.execPath, [join(REPO, 'scripts', 'route-probe.mjs')], { capture: true });
    const text = String(result.stdout ?? '').trim();
    if (result.status !== 0)
        process.stderr.write(`${text}\n`);
    const lines = text.split('\n');
    // T57：路由数从探针输出解析，别再写死「43」——之前标签与源码真实路由数已经漂了。
    const counted = /源码里的路由：(\d+) 个/.exec(text);
    record(`路由对账（${counted ? counted[1] : '?'} 个路由都有去处）`, result.status === 0, lines[lines.length - 1] ?? '');
}

// ── 5. 工作树空白检查 ────────────────────────────────────────────────────

function checkWhitespace() {
    const inside = run('git', ['rev-parse', '--is-inside-work-tree'], { capture: true });
    if (inside.status !== 0) {
        record('git diff --check', true, '不是 git 仓库，跳过');
        return;
    }
    const result = run('git', ['diff', '--check'], { capture: true });
    const text = String(result.stdout ?? '').trim();
    record('git diff --check', result.status === 0 && !text, text.split('\n').slice(0, 3).join(' | '));
}

// ── 4. T4 尾声的本地验收（真实函数 + 临时世界，零花费） ──────────────────

function checkTimeOfDay() {
    const block = renderTimeBlock({
        now: '2026-12-06T09:30:00Z', // 上海 17:30，傍晚
        createdAt: '2026-12-01T00:00:00Z',
        lastSeenAt: '2026-12-06T04:30:00Z',
        missed: [],
        timeZone: 'Asia/Shanghai',
    });
    const okFlag = block.text.includes('此刻：傍晚') && block.text.includes('世界：第 6 天');
    record('T4.5b 时段行', okFlag, okFlag ? '此刻：傍晚' : block.text.replace(/\n/g, ' ⏎ ').slice(0, 120));
}

function checkHabitPlace() {
    const at = (n) => `2026-12-06T0${n}:00:00.000Z`;
    const events = [
        { kind: 'arrive', agent: 'jingjing', place: 'dock', witnesses: ['probeagent'], at: at(1) },
        { kind: 'arrive', agent: 'jingjing', place: 'dock', witnesses: ['probeagent'], at: at(2) },
        { kind: 'arrive', agent: 'probeagent', place: 'dock', witnesses: ['jingjing'], at: at(3) },
        { kind: 'arrive', agent: 'probeagent', place: 'rice-shop', witnesses: ['jingjing'], at: at(4) },
    ];
    const rows = buildRelations({ agent: 'jingjing', events });
    const text = describeRelation(rows[0], {
        placeName: (id) => (id === 'dock' ? '码头' : id === 'rice-shop' ? '粮店' : id),
        moment: () => '今天 12:30',
    });
    const okFlag = text.includes('你见到他的时候大多在码头') && !/\d+\s*次里有/.test(text);
    record('T4.5a 关系行「大多在」', okFlag, text);
}

function checkEncounter() {
    const root = mkdtempSync(join(tmpdir(), 'dsh-local-enc-'));
    try {
        const worldDir = join(root, 'worlds', 'default');
        mkdirSync(join(worldDir, 'homes', 'a'), { recursive: true });
        mkdirSync(join(worldDir, 'homes', 'b'), { recursive: true });
        const homeOf = (id) => join(worldDir, 'homes', id);
        const engine = createWorldEngine({ worldDir, agents: () => ['a', 'b'], homeOf });

        engine.openTurn('a', { kind: 'slot', ap: 10 });
        engine.act('a', 'go', { place: 'dock' });
        engine.act('a', 'end');
        engine.openTurn('b', { kind: 'slot', ap: 10 });
        engine.act('b', 'go', { place: 'dock' });

        const events = readFileSync(join(worldDir, 'events.jsonl'), 'utf8')
            .trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
        const encounters = events.filter((event) => event.kind === 'encounter');
        const day = new Intl.DateTimeFormat('sv-SE').format(new Date());
        const facts = buildFacts({ worldDir, day, agents: ['a', 'b'] });
        const text = renderFactsForAgent(facts, 'a', {
            placeName: (id) => (id === 'dock' ? '码头' : id),
            dayWord: relativeDayWord(day, day),
        });
        const okFlag = encounters.length === 1
            && encounters[0].a === 'b' && encounters[0].b === 'a'
            && encounters[0].place === 'dock'
            && text.includes('- 今天，你在码头时，b 来过');
        record('T4.5c 偶遇（事件 + 只对见证人）', okFlag, text.replace(/\n/g, ' ⏎ ') || '没有渲染出偶遇行');
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
}

function checkDailyHint() {
    const home = mkdtempSync(join(tmpdir(), 'dsh-local-hint-'));
    try {
        const today = '2026-12-07';
        // 两条有效 + 一条已过期：过期的下一拍就是失信，不该再算「没做完」。
        addPromise(home, { to: 'probeagent', what: '去码头', due: 'tomorrow', today });
        addPromise(home, { to: 'probeagent', what: '修屋顶', due: 'today', today });
        addPromise(home, { to: 'probeagent', what: '早就过了', due: '2026-12-01', today });
        const line = renderDailyPromiseHint(openPromises(home), { today });
        const first = markHintShown(home, { day: today });
        const second = markHintShown(home, { day: today });
        const okFlag = line === '你还有 2 件答应过别人的事没做完（用 promise list 看是哪几件）。'
            && first === true && second === false && hintShownOn(home, today) === true;
        record('T4.4b 每日提示（计数 + 一天一次）', okFlag, line || '（没有输出，0 件？）');
    }
    finally {
        rmSync(home, { recursive: true, force: true });
    }
}

// ── 主流程 ────────────────────────────────────────────────────────────────

process.stdout.write(`仓库：${REPO}\n\n`);

checkSyntax();
checkTests();
checkLayoutLint();
checkRoutes();
checkWhitespace();
checkTimeOfDay();
checkHabitPlace();
checkEncounter();
checkDailyHint();

process.stdout.write(`\n${failed ? `有 ${failed} 项失败` : '本地全绿（零网络、零花费）'}\n`);
process.exit(failed ? 1 : 0);
