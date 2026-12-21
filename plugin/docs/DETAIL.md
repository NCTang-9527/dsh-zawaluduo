# THE WORLD（插件包说明）

> 设置里的世界控制台。数据根是 v2 结构：`worlds/<world>/{world.json,shared/,homes/<agent>/}`。
> 完整文档见仓库 [docs/](../../docs/)，本文件只给装包的人看。

## 结构

```text
<root>/
├── tools/                     画图脚本、qq-*.mjs（运维，不属于世界内容）
└── worlds/<world>/
    ├── world.json                 名字、创建时间、state
    ├── shared/                    只放世界内容
    │   ├── world.md               世界主文件（注入）
    │   ├── lore/*.md              设定（注入时只给索引）
    │   ├── room/                  公共房间：场景图 + 顶层 *.md
    │   └── album/
    └── homes/<agent>/
        ├── agent.json             名字、颜色、模型、会话、唤醒状态
        ├── persona.json           六层人设（真源）
        ├── persona.md             渲染后的人设（注入）
        ├── who.md                 「我是谁」短版（注入）
        ├── prompt.md              她视角的世界提示词（注入）
        ├── private/               只给自己
        ├── public/{album,notes,guestbook}/   相册里有 形象/ 三视图
        ├── outbox/                投稿
        ├── diary/YYYY-MM-DD.md    日记
        ├── space/posts.jsonl      说说
        ├── downloads/             QQ 取回来的图片 / 文件
        ├── from-room/             从旧版房间迁出的角色文件（归档）
        ├── .dsh/                  会话与记忆（控制台不展示）
        ├── workspace/             这个角色的工作区根
        └── .gateway-token         网关 token
```

规则：`shared/` 只放世界自己的东西（世界设定 `world.md`/`world.json`、`lore/`、公共相册 `album/`）。
角色的身份、日记、三视图、QQ 下载、画图脚本都不进 `shared/`。T73 起 `shared/room/` 已退场：
启动时先备份再迁移（单角色身份文件进 `homes/<id>/`，其它 md 进 `lore/`，图片进 `album/`）。

`<root>/tokens/<agent>.token`、`<root>/trash/`、`<root>/audit/` 见 [05 世界文件系统](../../docs/05-世界文件系统与多角色.md)。
常驻服务的 pid 记在 `<root>/run/`，日志在 `<root>/logs/`；可选配置 `<root>/services.json` 或 `worlds/<world>/services.json`。

## 控制台

一个整页控制台（外加设置里的一张入口卡），同一个 bundle、同一套 `/dsh-zawaluduo/*` 路由、同一套 DSH 同源鉴权：

| 入口 | 插槽 | 管什么 |
|---|---|---|
| 侧栏 → **THE WORLD** | `main`（key `zawaluduo-studio`）+ `sidebar.panellist`（order 29） | 唯一入口：世界层（总览 / 角色 / 运行 / 设置）+ 角色层（概览 + 六个内容标签） |
| 设置 → **THE WORLD** | `settings.section`（id `zawaluduo`，order 29） | 只剩一张入口卡：世界名、状态、根目录，点「打开控制台 →」切主列 |

| 层级 | 屏 |
|---|---|
| 世界层 | 总览 / 角色列表 / 世界设定 / 房间 / 相册 / **运行** / **设置** |
| 角色层 | 概览（会话状态、模型、删除）+ 她是谁 / 提示词 / 记录 / 相册 / 说说 / 笔记 |

- 世界层只放世界内容：总览里是成员入口、世界内容入口（世界设定 / 房间 / 公共相册 / 编年史 / 地图）、世界信息（含「＋ 新建世界」）。
  服务在**运行**屏，根目录和默认模型在**设置**屏，都不进世界内容。
- 分区导航：「世界 / 角色 / 运行 / 设置」+「刷新」，有多个世界时多一个世界下拉；「唤醒全部」在角色列表页，点击前会确认。
- 顶部切换角色；角色层右上角「唤醒 / 再唤醒 / 停止」，「停止」会确认。
- 角色列表显示每个角色的会话状态（运行中 / 已关联 / 还没有会话 / 失效）。
- 「开始世界」只启动服务（网关 / 朋友圈 / 窗户），**不会**叫醒角色。
- 人设、提示词、笔记可编辑，保存前留 `.bak`；日记、相册只读，相册点开看大图。
- 六层人设保存为 `persona.json`，并渲染 `persona.md`；填了名字会同时写 `who.md`。
- 整页是主列页（1180px 宽），打开时占住中间列、对话暂时不在屏幕上，右上角「回到对话」切回。
- 从设置卡跳转靠 `ctx.get('layout').selectPanel('zawaluduo-studio')`；没有 layout 服务的客户端组合里
  设置卡照常显示，只在点跳转时提示改用侧栏入口。

## 接口

前缀 `/dsh-zawaluduo`。除 `GET /health`（只回 `{ "ok": true }`）外，全部接口都要过 DSH 的
connection 鉴权：浏览器带 DSH 自己的会话 cookie，脚本先 `/connect?token=…` 换 API cookie；
没凭证 401，同源不过或非 owner 403。

```text
GET    /health
GET    /config              POST /config            POST /config/model
GET    /models              GET  /browse
POST   /browse/mkdir        GET  /clock             POST /clock
POST   /clock/run
GET    /worlds              POST /worlds            GET  /world?world=
GET    /services?world=     GET  /album?world=&scope=&agent=
GET    /agent-status?world=&agent=
GET    /chronicle?world=&day=       POST /chronicle
POST   /world-start         POST /world-stop
POST   /service-start       POST /service-stop
GET    /agent?world=&agent= DELETE /agent?…&confirm=
POST   /agents              POST /agent-session     POST /agent-wake
POST   /agent-stop          POST /agent-model
GET    /persona             POST /persona
GET    /file                PUT  /file
GET    /diary               GET  /photo
GET    /prompt?world=&agent=        （身份注入诊断，见下）
POST   /posts               DELETE /posts/<index>
```

`GET /prompt` 是排错用的：返回这一刻真正会发出去的 system prompt，以及
`identityInPrompt`（人设首行是否真的在里面）、`injection { attached, error }`、
`assembleError`、`expectedFirstLine`。它存在是因为预设的 persona 段是 `complete: true`，
会把所有 section 压掉；身份改走 `{{zawaluduo_identity}}` 变量才进得去。
这个接口被 `scripts/smoke-test.mjs` 第 4 层当作断言，改动时别删。
详见 [26 §4–5](../../docs/26-VM部署与测试报告.md)。

写入白名单：`who.md`、`persona.md`、`prompt.md`、`private/**`、`public/**`、`outbox/**` 下的 `.md`；
世界层可写 `shared/world.md` 与 `shared/lore/*.md`（一级文件可新建）；
`diary/`、`space/`、`.dsh/`、`workspace/` 不可写。T73 起世界层不再有「房间」入口
（角色页「笔记」看 `homes/<id>/private/`，旧房间内容已迁移到 `homes/<id>/` 或 `shared/lore/`）。详见 [07 控制台参考](../../docs/07-控制台参考.md)。

## 世界启停与常驻服务

「开始 / 停止世界」在**运行**屏；唤醒角色是单独的动作（会花 token）：

- 自动检测：`gateway`（有 `<root>/gateway.json` 就算配好）、`moments`（朋友圈，需 `moments.json`）、
  `reader`（窗户，需在 `worlds/<world>/services.json` 里 `reader.enabled: true`），以及该文件 `commands[]` 里声明的命令；
- `POST /world-start` 默认只起服务（`wake: false`）；`wake: true` 或控制台「唤醒全部」才会给角色发消息；
- pid 记在 `<root>/run/`，日志在 `<root>/logs/`；端口能连上就算在跑，外部起的进程只展示、不越权停；
- 启动失败的会带回 `error`，端口被占会报 `occupied`，不会假装成功。

## 安装

把 `plugin/` 作为 bundle 安装（插件页选目录，或 `plugin_manager install_bundle`），重启 DSH。
第一次打开要求指定世界根目录，写入 `<DSH_HOME>/zawaluduo.config.json`。
装好后从左侧栏 **THE WORLD** 进控制台；设置里的「THE WORLD」是同页入口卡。

## 限制

- 控制台接口复用 DSH 的 connection 鉴权（浏览器 cookie / `/connect` 换的 API cookie），
  只放行 owner；`/health` 是唯一免登录探针，只回 `{"ok":true}`。
- 「开始世界」只启动世界自己的常驻服务（网关 / 朋友圈等），**不会**叫醒角色；
  要唤醒用角色列表页的「唤醒全部」（会二次确认）或单个角色的「唤醒」。服务是 detached 子进程，
  DSH 退出不会带走它们，需要「停止世界」或手动结束。
- 改 bundle / patch 需要重启 DSH；改人设、提示词不需要。
- 独立窗户（`server/`）现已聚合 `homes/` 下的说说和日记，并兼容旧扁平布局；它仍是无鉴权的只读网页，不能按居民筛选。
