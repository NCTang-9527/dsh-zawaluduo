# THE WORLD（插件包说明）

> 设置里的世界控制台。数据根是 v2 结构：`worlds/<world>/{world.json,shared/,homes/<agent>/}`。
> 完整文档见仓库 [docs/](../../docs/)，本文件只给装包的人看。

## 结构

```text
<root>/worlds/<world>/
├── world.json                 名字、创建时间、state
├── shared/
│   ├── world.md               世界主文件（注入）
│   ├── lore/*.md              设定（注入时只给索引）
│   ├── room/                  公共房间：图片 + 顶层 *.md
│   └── album/
└── homes/<agent>/
    ├── agent.json             名字、颜色、模型、会话、唤醒状态
    ├── persona.json           六层人设（真源）
    ├── persona.md             渲染后的人设（注入）
    ├── who.md                 「我是谁」短版（注入）
    ├── prompt.md              她视角的世界提示词（注入）
    ├── private/               只给自己
    ├── public/{album,notes,guestbook}/
    ├── outbox/                投稿
    ├── diary/YYYY-MM-DD.md    日记
    ├── space/posts.jsonl      说说
    ├── .dsh/                  会话与记忆（控制台不展示）
    ├── workspace/             这个角色的工作区根
    └── .gateway-token         网关 token
```

`<root>/tokens/<agent>.token`、`<root>/trash/`、`<root>/audit/` 见 [05 世界文件系统](../../docs/05-世界文件系统与多角色.md)。

## 控制台

| 层级 | 标签 |
|---|---|
| 世界 | 概览 / 设定 / 房间 / 相册 / 成员 |
| 角色 | 概览 / 她是谁 / 世界 / 记录 / 相册 / 说说 / 笔记 |

- 顶部切换角色；右上角「开始 / 停止」世界、「唤醒 / 再唤醒 / 停止」角色。
- 人设、提示词、笔记可编辑，保存前留 `.bak`；日记、相册只读。
- 六层人设保存为 `persona.json`，并渲染 `persona.md`；填了名字会同时写 `who.md`。

## 接口

前缀 `/dsh-zawaluduo`：

```text
GET    /health
GET    /config              POST /config            POST /config/model
POST   /config/allow        GET  /models            GET  /browse
POST   /browse/mkdir
GET    /worlds              POST /worlds            GET  /world?world=
POST   /world-start         POST /world-stop
GET    /agent?world=&agent= DELETE /agent?…&confirm=
POST   /agents              POST /agent-session     POST /agent-wake
POST   /agent-stop          POST /agent-model
GET    /persona             POST /persona
GET    /file                PUT  /file
GET    /diary               GET  /photo
POST   /posts               DELETE /posts/<index>
```

写入白名单：`who.md`、`persona.md`、`prompt.md`、`private/**`、`public/**`、`outbox/**` 下的 `.md`；
`diary/`、`space/`、`.dsh/`、`workspace/` 不可写。详见 [07 控制台参考](../../docs/07-控制台参考.md)。

## 安装

把 `plugin/` 作为 bundle 安装（插件页选目录，或 `plugin_manager install_bundle`），重启 DSH。
第一次打开要求指定世界根目录，写入 `<DSH_HOME>/zawaluduo.config.json`。

## 限制

- 控制台没有独立鉴权，依赖 DSH 登录态与同源。
- 「开始世界」不是启动进程，只是给会话发唤醒消息。
- 改 bundle / patch 需要重启 DSH；改人设、提示词不需要。
- 服务端（`server/`）还不认识这套 `homes/` 布局。
