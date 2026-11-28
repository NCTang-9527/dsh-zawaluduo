# THE WORLD

在 **设置 → THE WORLD** 打开世界控制台。数据完全属于它自己，不依赖 dsh-world。

## 七个面板

| 面板 | 能做什么 |
|---|---|
| **概览** | 世界名字、id、创建时间、内容计数、可编辑文件清单、世界目录 |
| **人设** | 编辑 `persona.md` |
| **世界提示词** | 编辑 `world-prompt.md` |
| **记录** | 日记列表与全文 |
| **相册** | `room/**` 图片，点开原图 |
| **房间** | `room/*.md`，可打开编辑 |
| **说说** | `space/posts.jsonl`，可发布、可删除 |

## 数据在哪

**自己的根目录** `<DSH_HOME>/zawaluduo/worlds/<world>`（默认世界 `default`）：

```
~/.dsh/zawaluduo/worlds/default/
├── meta.json            { name, createdAt }
├── persona.md           人设（可编辑）
├── world-prompt.md      世界提示词（可编辑）
├── space/posts.jsonl    说说
├── diary/YYYY-MM-DD.md  日记
└── room/                房间：图片 + *.md 自述
```

环境变量：

- `DSH_ZAWALUDUO_HOME` —— 数据根目录，默认 `<DSH_HOME>/zawaluduo`
- `DSH_ZAWALUDUO_ROOM` —— 覆盖相册目录
- `DSH_ZAWALUDUO_WORLD` —— 默认世界 id

## 从 dsh-world 迁移

```bash
node scripts/migrate-from-dsh-world.mjs --dry-run   # 先看会拷什么
node scripts/migrate-from-dsh-world.mjs
```

只搬 `persona.md`、`world-prompt.md`、`space/posts.jsonl`、`diary/`、`room/`，并生成 `meta.json`。
**不搬** `world.json` / `life.json`——那是 dsh-world 的运行时状态，本插件不读也不写。

## 读写

| 内容 | 读 | 写 |
|---|---|---|
| 人设 / 世界提示词 / 房间自述 | ✅ | ✅（写前留 `.bak`） |
| 说说 | ✅ | ✅ |
| 日记 / 图片 | ✅ | ❌ |

保存任何文件都会在原位写一份 `<文件名>.bak`，覆盖前一次备份。

## 接口

```
GET    /dsh-zawaluduo/health
GET    /dsh-zawaluduo/worlds
GET    /dsh-zawaluduo/overview?world=
GET    /dsh-zawaluduo/file?path=persona.md&world=
PUT    /dsh-zawaluduo/file?path=persona.md&world=   {"text":"…"}
GET    /dsh-zawaluduo/diary/<date>?world=
GET    /dsh-zawaluduo/room/<name>?world=
GET    /dsh-zawaluduo/photo/<path>?world=
POST   /dsh-zawaluduo/posts?world=                  {"text":"…"}
DELETE /dsh-zawaluduo/posts/<index>?world=
```

`path` 只接受 `persona.md`、`world-prompt.md`、`room/<名字>.md`，路径穿越会被拒绝。

## 限制

- 没有启动/停止世界的概念——世界就是这堆文件，DSH 自己有会话
- 日记、相册只读
- 说说上限 4000 字，一次最多 200 条
- 相册无缩略图
- 日记与 md 按纯文本展示，不渲染 Markdown
