# THE WORLD

在 **设置 → THE WORLD** 打开世界控制台。

## 七个面板

| 面板 | 能做什么 |
|---|---|
| **概览** | 世界状态（运行中/记忆轮数/权限）、通道开关、生活线（闹钟、花费）、档案计数、世界文件清单 |
| **人设** | 编辑 `persona.md` |
| **世界提示词** | 编辑 `world-prompt.md` |
| **记录** | 日记列表与全文 |
| **相册** | `room/**` 图片，点开原图 |
| **房间** | `room/*.md` 列表，可打开编辑 |
| **说说** | `space/posts.jsonl`，可发布、可删除 |

## 读写规则

| 内容 | 文件 | 读 | 写 |
|---|---|---|---|
| 人设 | `persona.md` | ✅ | ✅（写前留 `.bak`） |
| 世界提示词 | `world-prompt.md` | ✅ | ✅（写前留 `.bak`） |
| 房间自述 | `room/*.md` | ✅ | ✅（写前留 `.bak`） |
| 说说 | `space/posts.jsonl` | ✅ | ✅ |
| 日记 | `diary/*.md` | ✅ | ❌ |
| 相册 | `room/**` 图片 | ✅ | ❌ |
| 世界状态 | `world.json` / `life.json` | ✅ | ❌（只展示，避免与生活线打架） |

保存任何文件都会在原位写一份 `<文件名>.bak`，覆盖前一次备份。

## 数据位置

`<DSH_HOME>/worlds/<world>`，默认 `default`。多个世界时左上角出现选择器。

环境变量：`DSH_ZAWALUDUO_WORLD`（默认世界）、`DSH_ZAWALUDUO_ROOM`（相册目录，默认 `<world>/room`）。

## 接口

```
GET    /dsh-zawaluduo/health
GET    /dsh-zawaluduo/worlds
GET    /dsh-zawaluduo/overview?world=          含 files / state / life / archive
GET    /dsh-zawaluduo/file?path=persona.md&world=
PUT    /dsh-zawaluduo/file?path=persona.md&world=   {"text":"…"}
GET    /dsh-zawaluduo/diary/<date>?world=
GET    /dsh-zawaluduo/photo/<path>?world=
POST   /dsh-zawaluduo/posts?world=              {"text":"…"}
DELETE /dsh-zawaluduo/posts/<index>?world=
```

`path` 只接受 `persona.md`、`world-prompt.md`、`room/<名字>.md` 三种，路径穿越会被拒绝。

## 限制

- 不能启动/停止世界（那是 life 插件的运行时）
- 日记、相册只读
- 说说上限 4000 字，一次最多 200 条
- 相册无缩略图
- 日记与 md 按纯文本展示，不渲染 Markdown
