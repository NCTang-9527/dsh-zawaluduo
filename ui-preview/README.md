# THE WORLD 控制台 · 六套 UI 方案（原型集）

> 这是**视觉与交互原型**，不是插件代码。每套都是一个能双击打开、能点着走一遍的独立 HTML。
> 确认方向之后，再把选中的那套搬进 `plugin/client.js`（步骤见下面的「移植」）。
>
> 目标界面：`docs/07-控制台参考.md` 描述的整页控制台——世界层四分区（世界 / 角色 / 运行 / 设置）+ 角色层七标签（概览 / 她是谁 / 提示词 / 记录 / 相册 / 说说 / 笔记）。

## 打开方式

先开 [`index.html`](index.html)（方案总览，带截图），或直接点下面任意一套：

| # | 文件 | 气质 | 一句话 |
|---|---|---|---|
| 01 | [`01-paper.html`](01-paper.html) | 暖金纸感 | **已选定**。现有 `.zw` 风格的精致版，纸张质感已按像素实测调强 |
| 02 | [`02-observatory.html`](02-observatory.html) | 暗色天文台 | 世界画成海图，地图是主角，角色位置带呼吸光点 |
| 03 | [`03-archive.html`](03-archive.html) | 明亮档案室 | 编辑部下午：卡片盒、真列头表格、一处朱红 |
| 04 | [`04-desk.html`](04-desk.html) | 极简工作台 | 状态条 + 四格数据 + 进度条，密度最高 |
| 05 | [`05-terminal.html`](05-terminal.html) | 复古终端 | 荧光绿、扫描线、`GET /world` 标签 |
| 06 | [`06-book.html`](06-book.html) | 故事书 | 合着的布面精装书，点开见内页；**单独成页，不进控制台** |

> 方向已定：**用 01 暖金纸感做控制台**。06 故事书留作「单独网页」的备选（满屏才成立，塞进宿主 1180px 主列会失去封面与书脊）。其余四套保留作对照。

### 01 的纸张四层（实测数据）

| 层 | 作用 | 参数 |
|---|---|---|
| ① 纤维 | 近看的颗粒 | `feTurbulence baseFrequency=1.6 numOctaves=1`，硬颗粒，`opacity .18`，`normal` 混合 |
| ② 云斑 | 大块不均 | 低频 turbulence 520px，叠在纤维同层 |
| ③ 受光 | 左上柔光 | `radial-gradient` at 16% 4%，`multiply` |
| ④ 边缘 | 四角略深 | 最外层 radial，`multiply` |

外加：卡片 / 弹窗 / 分区导航 / 预览区各自再带一层 `--fibre`（密度 0.04–0.05），所以**卡片是「贴上去的纸」，和整页纸不同源**。

调参依据（无头 Edge 截图 + Pillow 统计纯纸面区域）：

| opacity | 纸面均值 | 标准差 | 高频能量 |
|---|---|---|---|
| .05（原值） | 239.5 | 1.77 | 0.39 ← 看不见 |
| .10 | 236.9 | 2.36 | 1.01 |
| **.18（采用）** | **234.6** | **3.11** | **1.65** |
| .28 | 231.7 | 4.19 | 2.53 ← 开始发脏 |

> 关键结论：软噪点（多倍频 `fractalNoise`）在 100% 缩放下会糊成一层灰，看起来只是脏。要出现纸纹必须**硬颗粒 + 单倍频 + 提对比**。
> 同时验证：正文实际渲染对比度 **6.79:1**（最暗墨像素 `(42,38,32)`，纸 `(249,244,234)`），加纹理没有压低可读性。

每套的深链：`#world`、`#agents`、`#runtime`、`#settings`、`#agent/overview`、`#agent/who`、`#agent/diary`、`#agent/album`、`#agent/posts`、`#agent/notes`。
截图在 [`shots/`](shots/)，演示文案在 [`_shared/demo.md`](_shared/demo.md)。

### 06 故事书的额外用法

它先看到的是**合着的封面**，点一下（或键盘 Enter/空格）翻开；`←` `→` 翻章；右上三道书签带直接跳卷。
不想看开场就加 `?open`：`06-book.html?open#agent/who`。翻页尊重 `prefers-reduced-motion`。
开合状态存在 `sessionStorage`，同一标签页刷新不会再放一遍开场。

## 六套的共同结构（六份 HTML 的契约一致）

```
body[data-pane="world|agents|runtime|settings|agent"]
  ├─ [data-go="<pane>"]        → 分区导航按钮
  ├─ [data-pane="<pane>"]      → 分区内容
  ├─ [data-atab="<tab>"]       → 角色层标签按钮
  ├─ [data-apane="<tab>"]      → 角色层面板
  ├─ [data-layer="world"]      → 只在世界层显示的元素（英雄卡、分区导航）
  ├─ [data-layer="agent"]      → 只在角色层显示的元素
  ├─ [data-dialog="dlg-x"]     → 打开 <dialog id="dlg-x">
  └─ [data-close]              → 关闭最近的 <dialog>
```

六份页面的脚本完全相同（含 hash 深链与 `body.dataset.ready='1'` 自检钩子），所以**换肤不换骨架**：从一套换到另一套，只需要换 CSS 与外壳标记，交互逻辑原样带走。

## 移植到 `plugin/client.js`

现在的 `client.js` 是一个 `window.__ModuleLoader__.load({ id, factory })` 模块，CSS 写在 `` const CSS = `…` `` 模板字符串里，用 `h()`（`React.createElement`）渲染。移植分五步：

### 1. CSS 搬进 `CSS` 常量

- 把选中的 `<style>…</style>` 内容粘进 `client.js` 的 `` const CSS = `…` ``；注意转义反引号与 `${`（原文里没有就不用管），`@keyframes` 名加前缀避免和宿主撞（如 `zw-breath`）。
- 所有选择器必须挂在 `.zw` 下面（现在就是这么做的），否则会污染宿主。
- 删掉原型里的 `.desk` / `.page` / 书桌背景这类**外壳**，宿主主列本身有背景；只保留控制台内部结构。

### 2. 主题令牌：把原型的硬编码色换成宿主变量

| 原型变量 | 建议映射 | 说明 |
|---|---|---|
| `--paper` / `--bg` | `var(--dsw-alias-bg-base)` 或 `color-mix(in srgb, currentColor 3.5%, transparent)` | 卡面底色 |
| `--ink` | `var(--dsw-alias-label-primary)` | 正文 |
| `--ink-soft` / `--soft` | `var(--dsw-alias-label-tertiary)` | 次要文字 |
| `--line` | `color-mix(in srgb, currentColor 13%, transparent)` | 发丝线 |
| `--accent`（01/06 金、03 朱红、04 蓝、05 荧光绿） | **保留为方案自己的强调色**，只把 `--ink/--paper/--line` 交给宿主 | 强调色是这套方案的身份，不该被主题吃掉 |
| `--danger` | `var(--dsw-alias-state-error-primary)` | 危险操作 |

暗色方案（02/05）要额外处理：宿主若切到浅色主题，深色页面的文字仍用自己的 `--ink`，不要把正文交给 `label-primary`，否则会「深底深字」。可行的做法是给根节点写死 `color-scheme: dark` 并全套自带色值。

### 3. 结构映射成组件

| 原型 | `client.js` 里 |
|---|---|
| `body[data-pane]` | `const [pane, setPane] = useState('world')` |
| `[data-go]` / `[data-atab]` | 同一份 `setPane` / `setTab`，按钮 `onClick` |
| `<dialog>` + `[data-dialog]` | 受控弹窗：`const [dialog, setDialog] = useState(null)`；建议改用插件现有的弹窗组件（原型用的是原生 `<dialog>`，焦点陷阱与层级更简单，但会和宿主样式混用） |
| hash 深链 | 可保留：`useEffect` 监听 `hashchange`；不需要就删掉，别留死代码 |
| 演示数据 | `fetch('/dsh-zawaluduo/world?world=…')`、`/agent`、`/services`、`/config`、`/schedule`、`/clock`、`/album`、`/chronicle`、`/map`（端点见 `docs/07-控制台参考.md` §4） |
| 角色页 4 秒轮询 | 保留 `GET /agent-status` 轻轮询；别把 `GET /agent` 放进定时器 |

### 4. 文案走 locale

原型里的中文是写死的。移植时全部换成 `locale/zh.json` 的键（现有文件只有 2 条，需要扩），`locale/en.json` 同步。至少这些要收进去：分区名、标签名、会话状态、按钮、弹窗标题、错误文案。

### 5. 尺寸与降级

- 宿主主列是 `max-width: 1180px`（`.zw-wide`）。原型按 1600×1000 设计，01/03/04 在 1180 里基本能直接落；02 的地图要允许 `flex-wrap`；**06 的双页书在 1180 里必须降级成单页**（原型已做 `@media (max-width:1120px)` 单页断点，移植时把断点提到 1180）。
- 06 的书桌背景、书脊、外挂书签都超出主列宽度——移植时要么去掉书桌（只留纸面），要么把书签改成主列内部的顶部标签。

## 每套的移植成本

| 方案 | 成本 | 主要工作 |
|---|---|---|
| 01 暖金纸感 | ★☆☆ | 结构和现在几乎一一对应，换 CSS + 少量 class 名 |
| 03 明亮档案室 | ★★☆ | 列表要重排成带列头的表格；新增页签造型的卡片 |
| 04 极简工作台 | ★★☆ | 新增状态条与数据条，需要 `/services`、`/schedule` 的汇总数 |
| 02 暗色天文台 | ★★★ | 必须写地图组件（内联 SVG，数据来自 `GET /map` 的 places/roads） |
| 05 复古终端 | ★★★ | 文案要改成终端语法，扫描线覆盖层要防遮挡点击（`pointer-events:none`） |
| 06 故事书 | ★★★★ | **不进控制台**。若要嵌进宿主，只能在 1180 断点降级成单页纸面，封面开合与书脊全部放弃 |

> 06 如果作为单独网页：它可以不进 DSH、自己读 `GET /world`、`/agent` 这些接口（控制台接口是同源 `dsh-auth-*` cookie 鉴权），
> 也可以像 `server/`（只读窗户）那样做成一个独立只读站点。**倾向后者**：书页是读的世界，不是管理世界的面板，
> 写操作（唤醒 / 删除 / 起停服）仍留在 01 那套控制台里。

## 验收清单（每套都该能走通）

- [ ] 世界 → 角色 → 运行 → 设置，四个分区来回切，内容都对
- [ ] 进角色：七个标签全部能开，内容不空
- [ ] 停止世界 / 唤醒全部 / 删除角色 / 新建世界 四个弹窗能开能关
- [ ] 相册点图开灯箱；笔记点开编辑窗
- [ ] 地址栏 `#agent/album` 直接粘进去能落在正确位置
- [ ] 窗口缩到 1200 宽不出现横向滚动

## 已知限制

- 全部数据是写死的演示文案（世界「冻港」、4 位居民），**不发真实请求**，不代表真实世界的权限与错误态。
- 原型里的 `localhost:8787`、`pid`、`sessionId` 都是假值，只用于占位排版。
- 没有做键盘可达性之外的完整无障碍（原型重点在视觉方向；真正移植时按钮语义与焦点顺序要再过一遍）。
- 截图是 1600×1000 的整页截图，不含 hover / 翻页动画的中间帧。
