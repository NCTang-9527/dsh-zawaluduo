/**
 * 从网关审计日志里算「每分钟请求数」的真实分布（T02b / D-40）。
 *
 * 为什么先有这个脚本再有限流：限流的上限如果拍脑袋，最常见的两种结局——
 * 定太高等于没有，定太低直接把三拍调度掐断。而 `audit/*.jsonl` 里已经有一年
 * 真实请求（`at` + `agent`），先量再定，就不用猜。
 *
 * 用法：
 *   node scripts/audit-stats.mjs                 # 默认根 ~/.dsh/zawaluduo
 *   node scripts/audit-stats.mjs --root <root>
 *   node scripts/audit-stats.mjs --days 7 --json
 *
 * 输出：每个 principal 的每分钟请求 p50 / p95 / max，以及建议上限（4 × p95）。
 * 只读，不写任何文件。
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

function arg(name, fallback) {
    const i = process.argv.indexOf('--' + name);
    return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const asJson = process.argv.includes('--json');
const days = Number(arg('days', '0')) || 0;
const root = resolve(arg('root', process.env.DSH_ZAWALUDUO_HOME?.trim() || join(homedir(), '.dsh', 'zawaluduo')));
const auditDir = join(root, 'audit');

if (!existsSync(auditDir)) {
    console.error(`没有审计目录：${auditDir}`);
    process.exit(2);
}

/** 只收网关自己的日志：`<YYYY-MM-DD>.jsonl`；`moments-*.jsonl` 是另一个服务、字段不同。 */
const files = readdirSync(auditDir)
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name))
    .sort()
    .slice(days > 0 ? -days : 0);

if (!files.length) {
    console.error(`审计目录里没有网关日志：${auditDir}`);
    process.exit(2);
}

/** key → Map<'YYYY-MM-DDTHH:mm', 次数> */
const buckets = new Map();
let lines = 0;
let skipped = 0;

for (const name of files) {
    const text = readFileSync(join(auditDir, name), 'utf8');
    for (const raw of text.split('\n')) {
        const line = raw.trim();
        if (!line)
            continue;
        lines += 1;
        let entry;
        try {
            entry = JSON.parse(line);
        }
        catch {
            skipped += 1;
            continue;
        }
        const at = typeof entry.at === 'string' ? entry.at : '';
        if (!at)
            continue;
        const minute = at.slice(0, 16); // YYYY-MM-DDTHH:mm
        const key = entry.agent || entry.kind || 'unknown';
        let perKey = buckets.get(key);
        if (!perKey) {
            perKey = new Map();
            buckets.set(key, perKey);
        }
        perKey.set(minute, (perKey.get(minute) ?? 0) + 1);
    }
}

/** 分位数：升序取第 ceil(p × n) 个（1 起），夹在 [1, n]。 */
function percentile(sorted, p) {
    if (!sorted.length)
        return 0;
    const index = Math.min(sorted.length, Math.max(1, Math.ceil(p * sorted.length))) - 1;
    return sorted[index];
}

/** 建议上限：4 × p95，向上取整到 10 的倍数，最低 60（三拍一轮的工具调用不会被误伤）。 */
function suggest(p95) {
    return Math.max(60, Math.ceil((p95 * 4) / 10) * 10);
}

const rows = [...buckets.entries()]
    .map(([key, perMinute]) => {
        const counts = [...perMinute.values()].sort((a, b) => a - b);
        return {
            principal: key,
            minutes: counts.length,
            requests: counts.reduce((sum, n) => sum + n, 0),
            p50: percentile(counts, 0.5),
            p95: percentile(counts, 0.95),
            max: counts[counts.length - 1] ?? 0,
            suggestedPerMinute: suggest(percentile(counts, 0.95)),
        };
    })
    .sort((a, b) => b.requests - a.requests);

if (asJson) {
    console.log(JSON.stringify({ root, files, lines, skipped, rows }, null, 2));
}
else {
    console.log(`根：${root}`);
    console.log(`文件：${files.length} 天（${files[0]} … ${files[files.length - 1]}），${lines} 行，跳过 ${skipped} 行`);
    console.log('');
    const head = ['principal', '分钟数', '请求数', 'p50', 'p95', 'max', '建议/分钟'];
    const table = rows.map((r) => [r.principal, r.minutes, r.requests, r.p50, r.p95, r.max, r.suggestedPerMinute]);
    const widths = head.map((h, i) => Math.max(String(h).length, ...table.map((row) => String(row[i]).length)));
    const pad = (value, i) => String(value).padEnd(widths[i]);
    console.log(head.map(pad).join('  '));
    console.log(widths.map((w) => '-'.repeat(w)).join('  '));
    for (const row of table)
        console.log(row.map(pad).join('  '));
    console.log('');
    console.log('把「建议/分钟」写进 gateway.json 的 limits.perMinute；单路由更严的写在 limits.routes。');
}
