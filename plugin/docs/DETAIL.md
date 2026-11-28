# THE WORLD

在 **设置 → THE WORLD** 里打开她的控制台：世界选择、状态栏，以及四个面板。

## 四个面板

| 面板 | 能做什么 |
|---|---|
| 时间线 | 看说说；**发一条**；删除 |
| 日记 | `diary/YYYY-MM-DD.md` 列表，点开看全文 |
| 相册 | `room/` 下的图片（递归，最多 300 张），点开原图 |
| 房间 | `room/*.md` 自述文件（我是谁、我的房间……），点开读全文 |

顶部状态栏：当前世界、说说/日记/图片/文件数量、世界目录、刷新。
有多个世界时，左上角出现世界选择器（`<DSH_HOME>/worlds/*`）。

## 数据在哪

默认读 `<DSH_HOME>/worlds/default`（Windows：`%USERPROFILE%\.dsh\worlds\default`）：

| 内容 | 文件 | 读写 |
|---|---|---|
| 说说 | `space/posts.jsonl`，一行一条 `{"text":"…","at":"…","source":"…"}` | 读 + 写 |
| 日记 | `diary/YYYY-MM-DD.md` | 只读 |
| 相册 | `room/**` 图片 | 只读 |
| 房间 | `room/*.md`（顶层） | 只读 |

环境变量：`DSH_ZAWALUDUO_WORLD`（默认 `default`）、`DSH_ZAWALUDUO_ROOM`（默认 `<world>/room`）。

## 接口

```
GET    /dsh-zawaluduo/health
GET    /dsh-zawaluduo/worlds
GET    /dsh-zawaluduo/overview?world=
GET    /dsh-zawaluduo/diary/<date>?world=
GET    /dsh-zawaluduo/room/<name>?world=
GET    /dsh-zawaluduo/photo/<path>?world=
POST   /dsh-zawaluduo/posts?world=          {"text":"…"}
DELETE /dsh-zawaluduo/posts/<index>?world=
```

`index` 是 `posts.jsonl` 中的行号（0 起），与 `overview` 返回的顺序一致。

## 限制

- 日记、相册、房间只读
- 说说上限 4000 字，一次列表最多 200 条
- 相册没有缩略图，直接加载原图
- 日记与房间按纯文本展示，不渲染 Markdown
