# THE WORLD

设置里的世界控制台（v0.5，v2 文件结构）。

## 结构

```
<DSH_HOME>/zawaluduo/worlds/<world>/
├── world.json                   名字、创建时间
├── shared/                      世界共用
│   ├── lore/                    设定（*.md）
│   ├── room/                    公共房间：图片 + 自述
│   └── album/
└── homes/<agent>/               每个角色一个家
    ├── agent.json               名字、颜色
    ├── persona.md  prompt.md    人设、提示词
    ├── private/                 只给自己
    ├── public/                  对外（串门可见）
    │   ├── album/  notes/  guestbook/
    ├── outbox/                  投稿（等主人批）
    ├── diary/                   日记
    ├── space/posts.jsonl        说说
    ├── .dsh/                    会话与记忆（控制台不展示）
    └── workspace/               工作区根
```

## 控制台两级

| 层级 | 面板 |
|---|---|
| **世界** | 概览 / 设定 / 房间 / 相册 / 成员 |
| **角色** | 概览 / 人设 / 提示词 / 记录 / 相册 / 说说 / 笔记 |

- 顶部切换世界（多世界时）和角色（彩色圆点 = 角色色）
- 人设、提示词、设定、房间自述、笔记可编辑，保存前留 `.bak`
- 日记、相册只读

## 接口

```
GET  /dsh-zawaluduo/worlds
GET  /dsh-zawaluduo/world?world=
GET  /dsh-zawaluduo/agent?world=&agent=
GET  /dsh-zawaluduo/file?world=&scope=world|agent&agent=&path=
PUT  /dsh-zawaluduo/file?…
GET  /dsh-zawaluduo/diary?world=&agent=&date=
GET  /dsh-zawaluduo/photo?world=&scope=&agent=&path=
POST /dsh-zawaluduo/posts?world=&agent=
DELETE /dsh-zawaluduo/posts/<index>?world=&agent=
```

写入白名单：`persona.md`、`prompt.md`、`private/**`、`public/**`、`outbox/**` 下的 `.md`。
日记、说说文件、`.dsh/`、`workspace/` 不可写。

## 新建世界 / 角色

```bash
node scripts/init-world.mjs --world default --agent jingjing --name 鲸鲸
```

## 限制

- 相册展示在 v0.6 补
- 没有 agent 工具（网关在 v0.6）
- 日记与 md 按纯文本显示
