/**
 * T52 第 1 步的源码回归哨兵（node:test，零依赖）。
 *
 * 控制台前端是单文件浏览器脚本，暂未抽模块；但「地图屏两处调用必须带 world」
 * 和「/map 缺 world 必须回 400 而不是让 layout 抛 500」是这次真机 bug 的根因，
 * 先用源码契约钉住，等 T57 抽出可执行路由测试后再替换为行为测试。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const client = readFileSync(join(ROOT, 'plugin', 'client.js'), 'utf8');
const host = readFileSync(join(ROOT, 'plugin', 'index.js'), 'utf8');

test('T52：地图屏 GET /map 带 world 查询参数', () => {
    assert.ok(client.includes("const json = await api('/map', { world });"));
    assert.ok(!client.includes("await api('/map');"), '不能再发不带 world 的 /map');
});

test('T52：地图屏保存 POST /map 也带 world，post 助手支持第三参数查询串', () => {
    assert.match(client, /function post\(path, body, params\)\s*\{\s*return api\(path, params \|\| \{\}, \{/);
    assert.match(client, /const json = await post\('\/map', \{ places, roads, start: state\.start \|\| \(places\[0\] && places\[0\]\.id\) \}, \{ world \}\);/);
});

test('T52：/map 的 GET 与 POST 在碰 worldPath 之前各自挡一次缺 world → 400', () => {
    const getStart = host.indexOf("if (path === '/map' && method === 'GET')");
    const postStart = host.indexOf("if (path === '/map' && method === 'POST')");
    assert.ok(getStart > 0 && postStart > getStart);
    const getBlock = host.slice(getStart, postStart);
    const postEnd = host.indexOf("if (path === '/economy' && method === 'GET')", postStart);
    assert.ok(postEnd > postStart);
    const postBlock = host.slice(postStart, postEnd);
    for (const [label, block, sink] of [['GET', getBlock, "worldPath(world, 'map.json')"], ['POST', postBlock, "worldPath(world, 'map.json')"]]) {
        const guard = block.indexOf('if (!validId(world))');
        const use = block.indexOf(sink);
        assert.ok(guard >= 0, `${label} /map 应有 validId(world) 守卫`);
        assert.ok(use > guard, `${label} /map 守卫应在使用 worldPath 之前`);
        assert.match(block.slice(guard, guard + 180), /sendJson\(res, 400, \{ error: 'world required' \}\)/, `${label} 缺 world 应回 400`);
    }
});

test('T55：GET /world 带只读 places 投影，且投影来自 map.json', () => {
    const start = host.indexOf("if (path === '/world' && method === 'GET')");
    const end = host.indexOf("if (path === '/services' && method === 'GET')", start);
    assert.ok(start > 0 && end > start);
    const block = host.slice(start, end);
    assert.match(block, /placesForOverview\(readJsonSafe\(worldPath\(world, 'map\.json'\)\)\)/);
    assert.match(block, /worldDoc: worldDocInfo\(world\),\s+places,/);
});

test('T55：总览有建筑卡，地点数用真实数组长度，不再恒为 —', () => {
    assert.ok(client.includes("{ key: 'buildings', label: '建筑', detail: `${places.length} 个地点 · 自定义地图开发中` }"));
    assert.ok(client.includes("const places = Array.isArray(worldData.places) ? worldData.places : [];"));
    assert.ok(!client.includes("(worldData.places || []).length || '—'"));
    assert.ok(client.includes("if (screen === 'buildings')"));
});

test('T55：建筑卡只读——不调用 /map 或写接口，只有一个「返回总览」按钮', () => {
    const start = client.indexOf('function WorldBuildings(');
    const end = client.indexOf('/** 地图：', start);
    assert.ok(start > 0 && end > start);
    const block = client.slice(start, end);
    assert.ok(block.includes('自定义地图开发中'));
    assert.ok(!block.includes('/map'), '不依赖地图编辑接口');
    assert.ok(!/\b(api|post)\(/.test(block), '不自己发请求');
    assert.equal((block.match(/onClick:/g) || []).length, 1, '只有返回按钮，没有编辑/保存按钮');
    assert.match(block, /worldData\.places/);
});

test('T51：Runtime 页读 /roster 的最近 24h/累计死信，并读 /health.faults', () => {
    assert.ok(client.includes("api('/roster', { world })"));
    assert.ok(client.includes("api('/health')"));
    assert.ok(client.includes('deadLettersRecent'));
    assert.ok(client.includes('deadLettersTotal'));
    assert.ok(client.includes('healthOk'));
    assert.ok(client.includes('系统故障：${faultText}'));
    assert.ok(client.includes("info.healthOk === true ? '正常'"));
});

test('T51：Runtime 死信卡每条可一键展开完整记录，空 faults 才显示正常', () => {
    const start = client.indexOf('function RuntimeDeadLetters(');
    const end = client.indexOf('/** 世界总览：', start);
    assert.ok(start > 0 && end > start);
    const block = client.slice(start, end);
    assert.ok(block.includes("h('details'"));
    assert.ok(block.includes("h('summary'"));
    assert.ok(block.includes('JSON.stringify(item, null, 2)'));
    assert.ok(block.includes('最近 24 小时 ${recent.length} 条死信 · 累计 ${Number(info.total) || 0} 条'));
    assert.ok(block.includes('最近 24 小时没有死信'));
    assert.ok(block.includes('faults.length') && block.includes('fault.key'));
    const runtime = client.slice(client.indexOf('function WorldRuntime('), client.indexOf('function WorldConfig('));
    assert.ok(runtime.includes('h(RuntimeDeadLetters, { state: ops })'), 'Runtime 页真的挂上了卡片');
    assert.ok(runtime.includes("Promise.allSettled([api('/roster', { world }), api('/health')])"), '两个只读接口容错读取');
});
