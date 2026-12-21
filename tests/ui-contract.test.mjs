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
const routes = readFileSync(join(ROOT, 'plugin', 'routes.mjs'), 'utf8');

test('T52：地图屏 GET /map 带 world 查询参数', () => {
    assert.ok(client.includes("const json = await api('/map', { world });"));
    assert.ok(!client.includes("await api('/map');"), '不能再发不带 world 的 /map');
});

test('T52：地图屏保存 POST /map 也带 world，post 助手支持第三参数查询串', () => {
    assert.match(client, /function post\(path, body, params\)\s*\{\s*return api\(path, params \|\| \{\}, \{/);
    assert.match(client, /const json = await post\('\/map', \{ places, roads: auto\.roads, start: state\.start \|\| \(places\[0\] && places\[0\]\.id\) \}, \{ world \}\);/);
});

test('T52：/map 的 GET 与 POST 在碰 worldPath 之前各自挡一次缺 world → 400', () => {
    const getStart = host.indexOf("if (path === '/map' && method === 'GET')");
    const postStart = host.indexOf("if (path === '/map' && method === 'POST')");
    assert.ok(getStart > 0 && postStart > getStart);
    const getBlock = host.slice(getStart, postStart);
    const postEnd = host.indexOf("if (path === '/economy' && method === 'GET')", postStart);
    assert.ok(postEnd > postStart);
    const postBlock = host.slice(postStart, postEnd);
    // T57：GET /map 的守卫/读取抽到 routes.mjs#buildMapGetResponse；index 只注入依赖并发送。
    assert.match(getBlock, /buildMapGetResponse\(\{ world, validId, readJsonSafe, worldPath \}\)/);
    const getHelper = routes.slice(routes.indexOf('export function buildMapGetResponse('));
    const getGuard = getHelper.indexOf('if (!validId(world))');
    const getUse = getHelper.indexOf('worldPath(world, \'map.json\')');
    assert.ok(getGuard >= 0 && getUse > getGuard, 'GET /map 应在 routes.mjs 中先挡 world 再读 map.json');
    assert.match(getHelper.slice(getGuard, getGuard + 180), /sendJson|return \{ status: 400, body: \{ error: 'world required' \} \}/);
    // T57：POST /map 的校验/写盘也抽到 routes.mjs#applyMapPost；index 仍先挡 world 再读 body。
    assert.match(postBlock, /if \(!validId\(world\)\)/);
    assert.match(postBlock, /applyMapPost\(\{ world, body, validId, autoRoads, writeFileSync, worldPath \}\)/);
    const postHelper = routes.slice(routes.indexOf('export function applyMapPost('));
    const postGuard = postHelper.indexOf('if (!validId(world))');
    const postUse = postHelper.indexOf("worldPath(world, 'map.json')");
    assert.ok(postGuard >= 0 && postUse > postGuard, 'POST /map 应在 routes.mjs 中先挡 world 再写 map.json');
});

test('T55：GET /world 带只读 places 投影，且投影来自 map.json', () => {
    const start = host.indexOf("if (path === '/world' && method === 'GET')");
    const end = host.indexOf("if (path === '/services' && method === 'GET')", start);
    assert.ok(start > 0 && end > start);
    const block = host.slice(start, end);
    // T57：GET /world 的聚合已抽到 routes.mjs#buildWorldResponse；index 只注入依赖并发送。
    assert.match(block, /buildWorldResponse\(\{/);
    assert.match(block, /world, listAgents, worldFileList, placesForOverview, readJsonSafe, worldPath, worldMeta, worldDocInfo/);
    assert.match(routes, /placesForOverview\(readJsonSafe\(worldPath\(world, 'map\.json'\)\)\)/);
    assert.match(routes, /worldDoc: worldDocInfo\(world\),\s+places,/);
});

test('T55：总览有建筑卡，地点数用真实数组长度，不再恒为 —', () => {
    assert.ok(client.includes("{ key: 'buildings', label: '建筑', detail: `${places.length} 个地点 · 自定义地图开发中` }"));
    assert.ok(client.includes("const places = Array.isArray(worldData.places) ? worldData.places : [];"));
    assert.ok(!client.includes("(worldData.places || []).length || '—'"));
    assert.ok(client.includes("if (screen === 'buildings')"));
});

test('T55：建筑卡只读——不调用 /map 或写接口，只有一个「返回总览」按钮', () => {
    const start = client.indexOf('function WorldBuildings(');
    const end = client.indexOf('T52 第 2–4 步：格子坐标', start);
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

test('T69：运行页会话健康卡读 /session-health，中断可重连、工作区不匹配不给一键修', () => {
    const start = client.indexOf('function RuntimeSessionHealth(');
    assert.ok(start > 0, '健康卡组件存在');
    const block = client.slice(start, client.indexOf('/**', start + 10));
    assert.ok(block.includes("api('/session-health', { world })"), '读接口');
    assert.ok(block.includes("health === 'workspace-mismatch'"), '识别工作区不匹配');
    assert.ok(block.includes('不能一键修'), '不把危险修复做成按钮');
    assert.ok(block.includes("item.health === 'missing' ? '建会话' : '重连'"), '两种可修状态分别有按钮');
    assert.ok(block.includes("post('/agent-session', { world, agent: item.agent })"), '复用现有接口');
    const runtime = client.slice(client.indexOf('function WorldRuntime('), client.indexOf('function WorldConfig('));
    assert.ok(runtime.includes('h(RuntimeSessionHealth, { world })'), 'Runtime 页真的挂上了卡片');
    const config = client.slice(client.indexOf('function WorldConfig('));
    assert.ok(config.includes("post('/session-health', {"), '设置页保存自动续接');
    assert.ok(config.includes('自动续接'), '设置页有开关与次数');
});

test('T6.11 主 agent：设置页选择/保存，角色列表有徽标，换主 agent 联动 IM 桥', () => {
    assert.ok(client.includes("post('/world', { primaryAgent }, { world })"), '设置页 POST /world 保存主 agent（带 ?world=）');
    assert.ok(client.includes('主 agent · 对外唯一入口'), '角色列表/设置页有主 agent 文案');
    assert.ok(client.includes("'aria-label': '主 agent'"), '有主 agent 选择器');
    assert.ok(client.includes("worldData.primaryAgent === item.id"), '角色列表按主 agent 打徽标');
    const config = client.slice(client.indexOf('function WorldConfig('));
    assert.ok(config.includes("'主 agent · 对外通讯唯一入口'"), '选择器在设置页 WorldConfig 里，不在 WorldSettings');
    assert.ok(config.includes('savePrimaryAgent'), '保存函数也在 WorldConfig 作用域');
    assert.ok(host.includes('primaryAgent: primaryAgentOfWorld(world)'), 'GET /world 带 primaryAgent');
    assert.ok(host.includes('applyPrimaryAgentPost({'), 'POST /world 走 handler');
    assert.ok(host.includes('retargetAutoBindings(config, world, result.body.primaryAgent)'), '换主 agent 时自动绑定跟过去');
    assert.ok(host.includes('migratePrimaryAgents(ctx)'), '启动时迁移老世界主 agent');
    assert.ok(host.includes('primaryAgent: primaryAgentOfWorld(world),') || host.includes('primaryAgent: primaryAgentOfWorld(world)'));
});

test('T75：今日 token 用量卡搬到首页（合计/按人/按类型/观察者单列），设置页不再重复', () => {
    const usage = client.slice(client.indexOf('function UsageSummaryCard('), client.indexOf('function WorldHome('));
    assert.ok(usage.includes("'Token 用量（今天）'"));
    assert.ok(usage.includes('tokens.residents'));
    assert.ok(usage.includes('tokens.worldLimit'));
    assert.ok(usage.includes('USAGE_KIND_LABEL'));
    assert.ok(usage.includes('（单列）'));
    const home = client.slice(client.indexOf('function WorldHome('), client.indexOf('function WorldOverview('));
    assert.ok(home.includes('h(UsageSummaryCard, { tokens, kinds, watch: state.watch, agents, loading: state.loading, history: state.clock && state.clock.history })'));
    const config = client.slice(client.indexOf('function WorldConfig('));
    assert.ok(!config.includes("'Token 用量（今天）'"), '设置页不再重复用量卡');
});

test('首页：默认 tab、世界内容下沉到「世界」、首页聚合健康/死信/对外通讯/快捷入口', () => {
    assert.ok(client.includes("['home', '首页'],"));
    assert.ok(client.includes("useState('home')"));
    assert.ok(client.includes("if (screen === 'home')"));
    const home = client.slice(client.indexOf('function WorldHome('), client.indexOf('function WorldOverview('));
    assert.ok(home.includes("api('/clock')") && home.includes("api('/watch')"));
    assert.ok(home.includes("api('/session-health', { world })"));
    assert.ok(home.includes("api('/roster', { world })") && home.includes("api('/health')"));
    assert.ok(home.includes("api('/im-bridge', { world })"));
    assert.ok(home.includes('进入世界内容'));
    assert.ok(home.includes("onScreen('runtime')"));
    assert.ok(home.includes("className: 'zw-home-grid'"), '首页是卡片网格');
    assert.ok(home.includes("className: 'zw-stat-value'"), '大数字指标卡');
    assert.ok(home.includes("className: 'zw-pill'"), '居民/类型用小胶囊');
    assert.ok(home.includes("className: 'zw-tile'"), '快捷入口是卡片按钮');
});

test('T52 第 3 步：服务端 POST /map 保存前调用 autoRoads，已有路不覆盖', () => {
    assert.ok(host.includes("import { autoRoads } from './lib/map-layout.mjs';"));
    const start = host.indexOf("if (path === '/map' && method === 'POST')");
    const end = host.indexOf("if (path === '/economy' && method === 'GET')", start);
    assert.ok(start > 0 && end > start);
    const block = host.slice(start, end);
    assert.match(block, /applyMapPost\(\{ world, body, validId, autoRoads, writeFileSync, worldPath \}\)/);
    const helper = routes.slice(routes.indexOf('export function applyMapPost('));
    const auto = helper.indexOf('const auto = autoRoads(places, roads);');
    const write = helper.indexOf("writeFileSync(worldPath(world, 'map.json')");
    assert.ok(auto > 0 && write > auto, '先自动补路再写盘');
    assert.match(helper, /roads: auto\.roads/);
    assert.match(helper, /roadsAdded: auto\.added\.length/);
});

test('T52 第 2–3 步：前端 save 用同一规则补路，坐标可选且只收非负整数，保留地点额外字段', () => {
    const start = client.indexOf('function autoMapRoads(');
    const end = client.indexOf('const MAP_KIND_COLORS', start);
    assert.ok(start > 0 && end > start);
    const helper = client.slice(start, end);
    assert.ok(helper.includes('Math.abs(a.x - b.x) + Math.abs(a.y - b.y)'));
    assert.ok(helper.includes('distance >= 1 && distance <= 2'));
    assert.ok(helper.includes('existing.add(pairKey(road.from, road.to))'));
    const map = client.slice(client.indexOf('function WorldMap('), client.indexOf('function WorldStateLine('));
    assert.ok(map.includes('const auto = autoMapRoads(places, roads);'));
    assert.ok(map.includes('roads: auto.roads'));
    assert.ok(map.includes("placeholder: 'x（可选）'") && map.includes("placeholder: 'y（可选）'"));
    assert.ok(map.includes('Number.isInteger(value) && value >= 0'));
    assert.ok(map.includes('const next = { ...place };'), '编辑坐标保留未知字段');
    assert.ok(map.includes('delete next.x;') && map.includes('delete next.y;'), '留空可以清除可选坐标');
});

test('T52 第 4 步：列表/格子切换，格子按 x,y 定位并按 kind 着色，可点击选中', () => {
    const map = client.slice(client.indexOf('function WorldMap('), client.indexOf('function WorldStateLine('));
    assert.ok(map.includes("setViewMode('grid')") && map.includes("setViewMode('list')"));
    assert.ok(map.includes('gridTemplateColumns: `repeat(${maxX + 1}, minmax(64px, 1fr))`'));
    assert.ok(map.includes('gridColumn: place.x + 1') && map.includes('gridRow: place.y + 1'));
    assert.ok(map.includes('background: MAP_KIND_COLORS[place.kind] || MAP_KIND_COLORS.unknown'));
    assert.ok(map.includes('onClick: () => setSelectedId(place.id)'));
    assert.ok(map.includes('已选：${selectedPlace.name}'));
    assert.ok(client.includes("const MAP_KIND_COLORS = { home: '#b98a2f', shop: '#c96a2b', workplace: '#3b76b8', scenery: '#3e8d6b', unknown: '#777' };"));
});

test('T52 第 4 步：旧地图缺 x,y 时格子按钮禁用并提示切列表；自动道路有预览', () => {
    const map = client.slice(client.indexOf('function WorldMap('), client.indexOf('function WorldStateLine('));
    assert.ok(map.includes('const gridReady = state.places.length > 0 && positioned.length === state.places.length;'));
    assert.ok(map.includes('disabled: busy || !gridReady'));
    assert.ok(map.includes('格子视图不可用：还有地点没填 x、y（非负整数）；请切到列表编辑坐标。'));
    assert.ok(map.includes('自动道路预览'));
    assert.ok(map.includes('按坐标将自动补 ${autoPreview.length} 对双向路'));
    assert.ok(map.includes('const autoPreview = autoMapRoads(state.places, state.roads).added;'));
});

test('T2.5 真机回归：runSlot 用 slotAgentMeta 读取居民 meta，不再把 agent 对象传给 layoutHomeFile', () => {
    assert.match(host, /const meta = slotAgentMeta\(\{ root: baseRoot\(\), world, item, layoutHomeFile, readJsonSafe \}\);/);
    assert.ok(!host.includes("layoutHomeFile(baseRoot(), world, agents.find((a) => a.id === item.agent), 'agent.json')"), '传对象会抛错，留下空 entries 的开拍');
});

test('控制台唤醒路由必须把 isManual 传给 handleAgentWake（否则 ReferenceError → INTERNAL）', () => {
    const at = host.indexOf("if (path === '/agent-wake'");
    assert.ok(at >= 0);
    const block = host.slice(at, host.indexOf('if (path ===', at + 10));
    assert.ok(block.includes('WAKE_TEXT, isManual: true'), '手动唤醒要显式传 isManual');
});
test('新建角色改为下一级屏：角色列表只留入口按钮，表单在 screen==="new-agent" 渲染', () => {
    const roleStart = client.indexOf('function RoleList(');
    const roleEnd = client.indexOf('function WorldSettings(');
    assert.ok(roleStart > 0 && roleEnd > roleStart);
    const role = client.slice(roleStart, roleEnd);
    assert.ok(!role.includes('h(NewAgent'), '角色列表里不再内嵌新建角色表单');
    assert.ok(role.includes("onClick: onNewAgent }, '＋ 新建角色'"), '角色列表有「＋ 新建角色」入口按钮');
    assert.ok(client.includes("if (screen === 'new-agent') {"), 'Studio 有 new-agent 屏分支');
    assert.ok(client.includes("onNewAgent: () => { setError(''); setNotice(''); setScreen('new-agent'); }"), '入口按钮切到 new-agent 屏');
    assert.ok(client.includes("onCancel: () => setScreen('roles')"), '取消回到角色列表');
    assert.ok(client.includes("onCreated: reloadWorld"), '建完刷新世界数据但不离开');
    assert.ok(client.includes("h('button', { className: 'zw-btn primary', onClick: onCancel }, '← 返回角色列表')"), '建完可返回角色列表，token 仍只显示这一次');
    assert.ok(client.includes("onScreen(agents.length ? 'roles' : 'new-agent')"), '世界总览无角色时直接进新建屏');
});

test('T68 运行页显示回收站条数/占用与保留策略（来自 /health.trash）', () => {
    assert.ok(host.includes('trashStats: trashSummary'), '/health 注入回收站摘要');
    assert.ok(host.includes('...trashRetention(raw)'), 'settings 用 trashRetention 归一保留天数/条数');
    assert.ok(host.includes("from './lib/trash-retention.mjs'"), '引入回收站保留策略模块');
    assert.ok(host.includes('function pruneTrash('), '有回收站清理函数');
    assert.ok(host.includes('planTrashPrune(entries'), '清理用纯函数规划');
    const start = client.indexOf('function RuntimeDeadLetters(');
    const end = client.indexOf('/** 世界总览：', start);
    assert.ok(start > 0 && end > start);
    const block = client.slice(start, end);
    assert.ok(block.includes('回收站：${Number(info.trash.count) || 0} 条'), '显示条数');
    assert.ok(block.includes('fmtBytes(Number(info.trash.bytes) || 0)'), '显示占用');
    assert.ok(block.includes('保留 ${info.trash.keepDays} 天 / 最多 ${info.trash.keepCount} 条'), '显示保留策略');
    const runtime = client.slice(client.indexOf('function WorldRuntime('), client.indexOf('function WorldConfig('));
    assert.ok(runtime.includes('trash = health.trash && typeof health.trash === \'object\' ? health.trash : null'), 'Runtime 读 /health.trash');
    assert.ok(runtime.includes('setOps({ loading: false, recent, total, faults, healthOk, trash, errors })'), 'trash 进 ops 状态');
});

test('T70 主人身份段：设置页可编辑并 POST /session-health，宿主在 renderIdentity 里渲染', () => {
    const config = client.slice(client.indexOf('function WorldConfig('));
    assert.ok(config.includes("post('/session-health', {"), '复用 /session-health 保存');
    assert.ok(config.includes('saveOwner'), '有保存函数');
    assert.ok(config.includes('主人身份'), '设置页有卡片标题');
    assert.ok(config.includes('启用主人身份段'), '有启用开关');
    assert.ok(config.includes('主人称呼') && config.includes('主人别名') && config.includes('主人关系') && config.includes('主人备注'), '四个输入项齐全');
    assert.ok(host.includes('renderOwnerSection(ownerSettings)'), 'renderIdentity 注入主人身份段');
    assert.ok(host.includes('alignCityLordOwnerWords(world, ownerSettings)'), '城主段称呼句按 owner 改写渲染副本');
    const idStart = host.indexOf('function renderIdentity(');
    const idEnd = host.indexOf('const IDENTITY_VARIABLE', idStart);
    assert.ok(idStart > 0 && idEnd > idStart);
    const body = host.slice(idStart, idEnd);
    assert.ok(body.includes('if (owner)') && body.includes('parts.push(owner)'), '未启用/空串时不追加');
    assert.ok(body.includes('parts.push(`# 世界\\n\\n${world}`)'));
    assert.ok(body.indexOf('if (owner)') > body.indexOf('parts.push(`# 世界'), '排在「世界」段之后');
    assert.ok(body.indexOf('if (owner)') < body.indexOf('loreDir'), '排在 lore 列表之前');
});

test('T75 近 7 天趋势：用量卡用 /clock.history 画每天的条，缺数据不显示', () => {
    const usage = client.slice(client.indexOf('function UsageSummaryCard('), client.indexOf('function WorldHome('));
    assert.ok(usage.includes('history'));
    assert.ok(usage.includes('近 7 天'));
    assert.ok(usage.includes('zw-usage-trend'));
    assert.ok(usage.includes('item.day') && usage.includes('item.total'));
    assert.ok(usage.includes('usageDays.length'), '没有历史数据时不渲染空图');
    const home = client.slice(client.indexOf('function WorldHome('), client.indexOf('function WorldOverview('));
    assert.ok(home.includes('history: state.clock && state.clock.history'), '首页把 /clock.history 传给用量卡');
    assert.ok(host.includes('readUsageHistory'), '/clock 注入近 7 天读取函数');
    assert.ok(host.includes('withUsageDay(raw, today.day'), 'addUsageUsage 按天留存');
    assert.ok(!usage.includes('券'), '鲸元券不做，面板里不出现券');
});

test('T72 世界设定改成五层填空 + 预览：设置页用 WorldFieldsForm，不再直接编辑 world.md', () => {
    const form = client.slice(client.indexOf('function WorldFieldsForm('), client.indexOf('function WorldSettings('));
    assert.ok(form.includes("api('/world', { world })"), '读 /world 的分层字段');
    assert.ok(form.includes("post('/world', { world, fields: state.fields }, { world })"), '保存走 POST /world {fields}（带 ?world=）');
    assert.ok(form.includes('json.worldFields') && form.includes('json.worldLayers'), '用返回的字段与层定义渲染表单');
    assert.ok(form.includes('预览模型读到的'), '有预览按钮');
    assert.ok(form.includes('json.worldPreview'), '预览用模型读到的渲染副本');
    assert.ok(form.includes('json.text'), '保存回执的渲染文本也能看');
    const settings = client.slice(client.indexOf('function WorldSettings('), client.indexOf('function WorldChronicle('));
    assert.ok(settings.includes('h(WorldFieldsForm, { world, onSaved: onRefresh, setError })'), 'WorldSettings 真的挂上了分层表单');
    assert.ok(!settings.includes("file: { path: 'world.md', name: 'world.md' }"), '不再给 world.md 裸编辑器');
    assert.ok(host.includes('function readWorldFields(') && host.includes('function saveWorldFields('), '宿主有读写函数');
    assert.ok(host.includes('mergeCityLordSection(renderWorldFields(clean))'), '保存时用 mergeCityLordSection 拼回城主段');
    assert.ok(host.includes('worldFields: readWorldFields(world), worldPreview: worldPreviewText(world)'), 'GET /world 注入字段与预览');
    assert.ok(host.includes('if (body && body.fields !== undefined)'), 'POST /world 有 fields 分支');
    assert.ok(routes.includes('export function applyWorldFieldsPost('), '有字段校验 handler');
    // 顺带修掉：POST /world（主 agent）与 POST /posts 以前没把 ?world= 放查询串，被总闸 400 world required。
    assert.ok(client.includes("post('/posts', { world, agent, text }, { world, agent })"), '说说 POST 带 world/agent 查询串');
});

test('T74 按人零花：角色概览零花卡读写 /agent-allowance，世界经济卡标成默认值', () => {
    const card = client.slice(client.indexOf('function AgentAllowanceCard('), client.indexOf('function WorldStateLine('));
    assert.ok(card.includes("api('/agent-allowance', { world, agent })"), 'GET 当前零花');
    assert.ok(card.includes("post('/agent-allowance', { world, agent, allowance: value }, { world, agent })"), 'POST 设置/清除零花（带查询串）');
    assert.ok(card.includes("post('/agent-allowance', { world, agent, grant: amount }, { world, agent })"), 'POST 一次性发放');
    assert.ok(card.includes('一次性发放'));
    assert.ok(card.includes('改回默认'));
    assert.ok(card.includes('askConfirm'), '发放前确认');
    const view = client.slice(client.indexOf('function AgentView('), client.indexOf('function serviceStatusText('));
    assert.ok(view.includes('h(AgentAllowanceCard, { world, agent, onChanged: () => onRefresh() })'), '概览真的挂上了零花卡');
    assert.ok(client.includes("placeholder: '世界默认零花'"), '世界经济卡标为默认');
    assert.ok(client.includes('按人设置和一次性发放去角色页'), '注明按人设置入口');
    assert.ok(host.includes("if (path === '/agent-allowance' && method === 'GET')"));
    assert.ok(host.includes("if (path === '/agent-allowance' && method === 'POST')"));
    assert.ok(routes.includes("'/agent-allowance': ['GET', 'POST']"), '路由契约登记新路由');
});
test('T73 世界不该有自己的房间：UI/宿主/窗户都不再暴露房间；相册改 shared/album；启动迁移', () => {
    // 源码契约：client 里没有房间入口/地点房间字段/roomDocs 引用
    assert.ok(!client.includes('roomDocs'), 'client 不再读 roomDocs');
    assert.ok(!client.includes("screen === 'room'"), 'room 屏已删');
    assert.ok(!client.includes("key: 'room'"), '总览不再有房间卡');
    assert.ok(!client.includes('房间目录'), '地点表单不再有房间目录');
    assert.ok(!client.includes('份房间文档'), '底部不再显示房间文档数');
    const overview = client.slice(client.indexOf('function WorldOverview('), client.indexOf('function RoleList('));
    assert.ok(overview.includes("label: '世界设定'") && overview.includes("label: '公共相册'"), '总览还有世界设定与公共相册');
    // 宿主：不再有房间文档，共享相册目录改 shared/album
    assert.ok(!host.includes('ROOM_IDENTITY_FILES'), 'ROOM_IDENTITY_FILES 防御代码已删');
    assert.ok(!host.includes('roomDocs'), '宿主不再产出 roomDocs');
    assert.ok(host.includes('function sharedAlbumDir('), '共享相册目录函数');
    assert.ok(host.includes("layoutSharedFile(baseRoot(), world, 'album')"), '共享相册读 shared/album');
    assert.ok(host.includes("photoList(world, scope, agent)") && host.includes('sharedAlbumDir(world)'), 'photoList 用 shared/album');
    assert.ok(host.includes('function migrateWorldRoom('), '有旧房间迁移入口');
    assert.ok(host.includes('migrateRoomDir({ worldDir: layoutWorldDir(root, world), homeIds, backupDir })'), '启动迁移先备份再搬');
    assert.ok(host.includes('const report = migrateWorldRoom(world);'), '启动时对每个世界跑迁移');
    assert.ok(!routes.includes('roomDocs'), 'routes 的 world 响应不再含 roomDocs');
    assert.ok(!routes.includes("'shared/room'"), '建世界不再建 shared/room');
    // 只读窗户
    const srv = readFileSync(join(ROOT, 'server', 'server.mjs'), 'utf8');
    assert.ok(srv.includes("join(config.root, 'shared', 'album')"), '窗户相册读 shared/album');
    assert.ok(!srv.includes("path === '/about'"), '/about 已下线');
    assert.ok(!srv.includes("path.startsWith('/room/')"), '/room/ 已下线');
    assert.ok(!srv.includes('roomDocs:'), '/api/overview 不再有 roomDocs');
    assert.ok(!srv.includes('房间里的'), '窗户不再有房间文案');
});
