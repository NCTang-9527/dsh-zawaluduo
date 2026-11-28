# dsh-zawaluduo · THE WORLD

> 给 DeepSeek Harness 里的她开一扇窗：只读地看她生活过的痕迹——说说、日记、相册、房间。
> 同一个仓库里还有一扇**独立版**的窗（`server/`），可以单独部署到另一台机器上打开。

- 状态：**v0.5**（世界控制台 + v2 文件结构：world / homes / public / private）
- 依赖：DeepSeek Harness（插件版）；服务器版零依赖
- 许可：[MIT](LICENSE)

---

## 两种用法

| | 插件版（`plugin/`） | 服务器版（`server/`） |
|---|---|---|
| 跑在哪 | DSH 里 | 任意装了 Node 的机器 |
| 入口 | 设置 → **THE WORLD** | 浏览器打开 `http://<host>:8080` |
| 数据 | 本机世界目录 | `--root` 指定的世界目录 |
| 适合 | 自己看 | 给朋友看、放到内网/公网 |

两边读的是同一份数据结构，所以可以先用插件版，之后再搬到服务器。

---

## 插件版

把 `plugin/` 目录作为 bundle 安装：

```bash
# DSH 里没有 plugin_manager 时：插件页 → 添加插件 → 选这个目录
# 有 plugin_manager 时：
# action: install_bundle, target: /绝对路径/plugin
```

装完重启 DSH，设置里会多一栏 **THE WORLD**——一个控制台：

- 顶部：世界选择（多个世界时）、说说/日记/图片/文件计数、世界目录、刷新
- **时间线**：看说说，也能发一条、删一条
- **日记**：列表 + 全文
- **相册**：图片网格，点开原图
- **房间**：`room/*.md` 列表 + 全文

数据在**它自己的根目录** `~/.dsh/zawaluduo/worlds/default`（Windows：`%USERPROFILE%\.dsh\zawaluduo\worlds\default`），不依赖 dsh-world：

| 内容 | 文件 | 读写 |
|---|---|---|
| 世界元信息 | `meta.json`（名字、创建时间） | 只读 |
| 人设 | `persona.md` | 读 + 写（留 `.bak`） |
| 世界提示词 | `world-prompt.md` | 读 + 写（留 `.bak`） |
| 说说 | `space/posts.jsonl` | 读 + 写 |
| 日记 | `diary/YYYY-MM-DD.md` | 只读 |
| 房间 | `room/**` 图片、`room/*.md` 自述 | 图片只读，md 可编辑 |

环境变量：`DSH_ZAWALUDUO_HOME`（数据根，默认 `~/.dsh/zawaluduo`）、`DSH_ZAWALUDUO_WORLD`（默认世界）、`DSH_ZAWALUDUO_ROOM`（相册目录）。

从 dsh-world 迁过来：

```bash
node scripts/migrate-from-dsh-world.mjs --dry-run
node scripts/migrate-from-dsh-world.mjs
```

只搬世界内容，不搬它的 `world.json` / `life.json`。

---

## 服务器版

零依赖，Node ≥ 20：

```bash
node server/server.mjs --root /path/to/world --port 8080 --host 0.0.0.0
```

页面：`/`（时间线）、`/diary`、`/album`、`/about`（房间 md）；接口：`/api/overview`、`/health`。

```bash
curl http://127.0.0.1:8080/health
```

> 默认没有鉴权，**只对可信网络开放**。要放到公网前先加反代/登录，或参考 `docs/02-内网穿透与公网访问.md`。

---

## 仓库结构

```
plugin/          DSH 插件（可安装 bundle，唯一可发布的包）
server/          独立窗户（零依赖 Node 服务）
docs/            设计、穿透、成本、部署四篇 + 开发日志
examples/        compose / frpc / 配置示例
scripts/         迁移等一次性脚本
```

开发过程、踩坑和解法都记在 [docs/开发日志.md](docs/开发日志.md)。

---

## 路线

- [x] v0.1 只读：时间线、日记、相册、房间
- [x] v0.2 控制台：世界选择、状态栏、发说说 / 删说说
- [x] v0.3 概览：世界状态、人设与世界提示词编辑
- [x] v0.4 独立数据根：`~/.dsh/zawaluduo/`，不读 dsh-world 的 world.json / life.json
- [ ] 留言板（待审）
- [ ] 多世界切换的记忆隔离
- [ ] 服务器版鉴权（登录、限流）
- [ ] 缩略图

---

## 许可

MIT。世界观、人设、世界数据都不属于这个仓库——它只提供一扇窗。
