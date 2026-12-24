/**
 * 运行时探针：**把每个 HTTP 路由都打一遍**，看有没有 500。
 *
 * 为什么要有：2026-12-07 的路径重构里，一次批量替换把变量名写错（`world` 该是 `targetWorld`），
 * `node --check` 只看语法、单测覆盖不到 HTTP 路由——**本地 368 例全绿，推到 VM 重启后
 * 冒烟立刻 500**（`targetWorld is not defined`）。冒烟脚本只打四层接口，`/prompt`、`/persona`
 * 这些只被控制台点到的路由根本没人碰。
 *
 * 这套工具就补这个洞：
 *   - **本地**（`npm run check` 里跑）：只查**路由清单 vs 用法**的静态对账，不需要服务；
 *   - **VM**（`scripts/vm/routes.sh` 调用）：登录后把 GET 路由和只读的 POST 都打一遍，
 *     任何 **HTTP 500 / 响应里有 `is not defined`** 都算失败；写操作一律不碰。
 *
 * 用法：
 *   node scripts/route-probe.mjs                 # 静态对账（默认，不联网）
 *   node scripts/route-probe.mjs --list          # 只打印「会探测什么」，给 VM 侧脚本用
 *   node scripts/route-probe.mjs --run --base http://127.0.0.1:5617 --cookie <dsh-auth-...>
 *   node scripts/route-probe.mjs --run --base … --token <t>     # 先换 cookie 再打
 *
 * 退出码：0 全过；1 有失败。
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROUTE_PATHS } from '../plugin/routes.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
const PREFIX = '/dsh-zawaluduo';
const SOURCE = join(REPO, 'plugin', 'index.js');

const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);
const value = (flag, fallback) => {
    const i = args.indexOf(flag);
    return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

/**
 * 只读的 POST：只探「会不会 500」，体里不带任何会改世界的东西。
 *
 * `/persona` 的 POST 是「保存人设」——但它只写 `home/persona.md` 与 `persona.json`。
 * 这里**不发**它：想探「POST 路由不崩」可以不花钱地打 `/persona` 的 GET（已在上面），
 * 而写人设会把居民的人设改掉，代价与收益不成比例。
 */
export const READ_POSTS = [];

/**
 * 只读路由：探测时可以直接打。
 *
 * 每条的 `params` 是查询串，`{FIRST_ID}` 会被换成世界里的第一个居民。
 */
export const READ_ROUTES = [
    { path: '/health' },
    { path: '/im-bridge' },
    { path: '/owner-inbox', params: 'world={WORLD}' },
    { path: '/proactive' },
    { path: '/worlds' },
    { path: '/world', params: undefined },
    { path: '/roster', params: 'world={WORLD}' },
    { path: '/checkpoint', params: 'world={WORLD}' },
    { path: '/chronicle', params: 'world={WORLD}' },
    { path: '/session-health', params: 'world={WORLD}' },
    { path: '/time', params: 'world={WORLD}' },
    { path: '/prompt/turn', params: 'world={WORLD}&agent={FIRST_ID}&slot=08:00' },
    { path: '/prompt', params: 'world={WORLD}&agent={FIRST_ID}' },
    { path: '/persona', params: 'world={WORLD}&agent={FIRST_ID}' },
    { path: '/agent', params: 'world={WORLD}&agent={FIRST_ID}' },
    { path: '/agent-allowance', params: 'world={WORLD}&agent={FIRST_ID}' },
    { path: '/file', params: 'world={WORLD}&scope=world&path=world.md' },
    { path: '/file', params: 'world={WORLD}&scope=agent&agent={FIRST_ID}&path=persona.md' },
    { path: '/photo', params: 'world={WORLD}&scope=world&path=__probe_no_such_file.png' },
    { path: '/services', params: 'world={WORLD}' },
    { path: '/audit', params: 'world={WORLD}' },
    { path: '/models' },
    { path: '/config' },
    // 目录浏览：只看世界根（不给 path 时用配置里的根），只读
    { path: '/browse' },
    { path: '/map', params: 'world={WORLD}' },
    { path: '/economy', params: 'world={WORLD}' },
    { path: '/album', params: 'world={WORLD}&scope=agent&agent={FIRST_ID}' },
    // 没写过的日记会是 404：只验「不崩」，状态码本身就允许 404
    { path: '/diary', params: 'world={WORLD}&agent={FIRST_ID}&date=2026-01-01' },
    // T34：证据跳转。给一个坏 ref——验的是「按 BAD_REF 拒绝」，不是「能不能读到」。
    { path: '/chronicle/ref', params: 'world={WORLD}&ref=__probe_bad_ref' },
];

/** 千万别打（会真花钱 / 会改世界）：写在注释里，免得以后有人「顺手加一条」。 */
export const NEVER_PROBE = [
    '/schedule/run（真起一拍，会花钱）',
    '/clock/run（日结，会花钱）',
    '/agent-wake（唤醒，会花钱）',
    '/world-start · /world-stop · /service-start · /service-stop（改世界状态）',
    '/agent-create · /agent-delete · /agent-model · /agent-session（改角色）',
    '/agent-allowance POST（改零花 / 发钱；GET 已进只读探针）',
    '/posts（发说说）· /save（写文件）· /chronicle（写编年史）',
    '/schedule · /clock（改配置）',
    '/config · /config/model（改根目录与默认模型）',
    '/map · /economy（POST 那一半写地图与价目；GET 已进只读探针）',
    '/browse/mkdir（建目录）',
    '/connect（换 cookie）',
    '/watch（建观察者会话：会在 <root>/watch 下挂一条工作区记录）',
    '/watch/wake（叫醒观察者：会花钱）',
];



/** 静态对账：源码里 `path === '…'` 出现的每个路径，是不是都被上面任一套覆盖到了。 */
export function staticCheck(sourceText) {
    const text = sourceText ?? readFileSync(SOURCE, 'utf8');
    const declared = new Set();
    const re = /path === '(\/[^']*)'/g;
    let m;
    while ((m = re.exec(text)) !== null) declared.add(m[1]);
    const probed = new Set([...READ_ROUTES.map((r) => r.path), ...READ_POSTS.map((r) => r.path)]);
    const knownNevers = /^\/(schedule|clock|agent|world|service|posts|connect|save|chronicle|settings)/;
    // 「千万别打」清单里出现的路径（`/config` 与 `/config` 的 POST 用「路径 + 方法」表达，
    // 所以清单里只要有这个路径就算列过了；方法级的区别写在清单的说明里）
    // 清单里一行可以写好几个路径（用 · 分隔）。说明放在行尾，`（` 起算，
    // 所以要把括号**之前**的整段都切开——不能只取第一段。
    // 只认以 `/` 开头的片段：说明文字里出现的斜杠不会被当成路径。
    const neverPaths = new Set(
        NEVER_PROBE
            .flatMap((line) => line.split(/[（·]/))
            .map((part) => part.trim().split(/\s+/)[0])
            .filter((part) => /^\/[\w/-]+$/.test(part)),
    );
    const missing = [...declared].filter((p) => !probed.has(p) && !knownNevers.test(p) && !neverPaths.has(p));
    // T57：源码新增路径还必须登记 plugin/routes.mjs；否则探针能过、路由清单会漂。
    const unregistered = [...declared].filter((p) => !ROUTE_PATHS.includes(p)).sort();
    const stale = ROUTE_PATHS.filter((p) => !declared.has(p));
    return { declared: [...declared].sort(), probed, missing, unregistered, stale };
}

export function fillParams(params, ctx) {
    if (!params)
        return '';
    return params.replace('{WORLD}', encodeURIComponent(ctx.world)).replace('{FIRST_ID}', encodeURIComponent(ctx.agent));
}

function printList(ctx) {
    for (const route of READ_ROUTES)
        process.stdout.write(`GET ${PREFIX}${route.path}${route.params ? `?${fillParams(route.params, ctx)}` : ''}\n`);
    for (const item of READ_POSTS)
        process.stdout.write(`POST ${PREFIX}${item.path}\n`);
}

/** 认真探：拿 cookie / token 打一圈，任何 500 或 `is not defined` 都算失败。 */
async function runProbe(ctx) {
    let cookie = value('--cookie', '');
    const token = value('--token', '');
    if (!cookie && token) {
        const res = await fetch(`${ctx.base}/connect?token=${encodeURIComponent(token)}`, { redirect: 'manual' });
        const set = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
        cookie = set.map((line) => line.split(';')[0]).filter(Boolean).join('; ');
        if (!cookie) {
            process.stdout.write('✗ /connect 没换到 cookie（token 过期？）\n');
            return 1;
        }
    }
    if (!cookie) {
        process.stdout.write('✗ 需要 --cookie 或 --token\n');
        return 1;
    }

    let failed = 0;
    const hit = async (label, url, init = {}) => {
        let status = 0;
        let body = '';
        try {
            const res = await fetch(url, { ...init, headers: { cookie, accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}) } });
            status = res.status;
            body = await res.text();
        }
        catch (error) {
            process.stdout.write(`✗ ${label}  请求失败：${String(error && error.message || error)}\n`);
            failed += 1;
            return;
        }
        const crashed = status >= 500;
        const undefinedRef = /is not defined|ReferenceError|Cannot read propert/.test(body);
        if (crashed || undefinedRef) {
            failed += 1;
            process.stdout.write(`✗ ${label}  HTTP ${status}  ${body.slice(0, 160).replace(/\s+/g, ' ')}\n`);
        }
        else {
            process.stdout.write(`✓ ${label}  HTTP ${status}\n`);
        }
    };

    for (const route of READ_ROUTES) {
        const query = fillParams(route.params, ctx);
        await hit(`GET ${route.path}${query ? `?${query}` : ''}`, `${ctx.base}${PREFIX}${route.path}${query ? `?${query}` : ''}`);
    }
    for (const item of READ_POSTS) {
        const body = JSON.stringify(item.body).replaceAll('{WORLD}', ctx.world);
        await hit(`POST ${item.path}`, `${ctx.base}${PREFIX}${item.path}`, { method: 'POST', body });
    }
    process.stdout.write(failed ? `\n✗ 路由探针：${failed} 条失败\n` : '\n✓ 路由探针：全部通过（没有 500）\n');
    return failed ? 1 : 0;
}

const IS_MAIN = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (IS_MAIN) {
    const ctx = {
        base: value('--base', process.env.VM_BASE ?? 'http://127.0.0.1:5617'),
        world: value('--world', process.env.WORLD ?? 'default'),
        agent: value('--agent', process.env.FIRST_ID ?? ''),
    };

    if (has('--help') || has('-h')) {
        process.stdout.write(`用法：
  node scripts/route-probe.mjs                     静态对账（不联网）
  node scripts/route-probe.mjs --list              打印会探测的路由
  node scripts/route-probe.mjs --run --base <url> --cookie <dsh-auth-…> [--world default] [--agent 某居民]
`);
        process.exit(0);
    }

    if (has('--list')) {
        printList(ctx);
        process.exit(0);
    }

    if (has('--run')) {
        process.exit(await runProbe(ctx));
    }

    const { declared, missing, unregistered, stale } = staticCheck();
    process.stdout.write(`源码里的路由：${declared.length} 个\n`);
    if (missing.length) {
        process.stdout.write(`✗ 有 ${missing.length} 个路由既没进只读探针、也不在「千万别打」的清单里：\n`);
        for (const path of missing)
            process.stdout.write(`  ${path}\n`);
        process.stdout.write('\n要么把只读的加进 READ_ROUTES / READ_POSTS，要么把写操作的加进 NEVER_PROBE 并写明原因。\n');
        process.exit(1);
    }
    if (unregistered.length || stale.length) {
        process.stdout.write('✗ 源码与 plugin/routes.mjs 的路径清单不一致：\n');
        for (const path of unregistered) process.stdout.write(`  源码有、清单没有：${path}\n`);
        for (const path of stale) process.stdout.write(`  清单有、源码没有：${path}\n`);
        process.exit(1);
    }
    process.stdout.write('✓ 路由对账：每个路由要么被只读探针覆盖，要么明确列在「千万别打」里\n');
}
