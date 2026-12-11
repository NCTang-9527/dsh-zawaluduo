# dsh-zawaluduo · THE WORLD

> **一个共享世界、多位居民的持久化 AI 环境。** 当前以 DeepSeek Harness 提供会话和模型；下一阶段目标是让一个世界运行在专属 VM 或废弃电脑上，让多个 Agent 共用机器、共享事件，同时保留各自身份与权限。

- 当前代码：**可运行的功能原型，未正式发布**；插件包 `0.1.0` 且 `private: true`。
- 仓库文档与代码状态核对日期：2026-12-07（T4 收尾完成：时段 / 他人动向 / 偶遇 / 每日一提示；单测 **350 例**）。
- 当前已实现：DSH 控制台、多世界/多角色文件结构、能力网关、13 个 Agent 工具、基础回合制世界引擎、只读网页、朋友圈 M1、世界内核的幂等与崩溃恢复、**调度层 T2 全套**（总结回合、名册与死信、检查点、房租、城主小钟、token 阈值、创世审计、会话续接）、**T3 两层时间/雾/会话轮换**、**T4 摘要、关系投影、信息差、承诺与尾声**。
- **尚未实现：** VM/实体机自动接入、OS 居民账号、机器操作 Broker、面向机器事件的定向投递。双 Agent 同机方案见 [25](docs/25-双Agent同机共存设计.md)。
- Node ≥ 22.5 用于网关、服务和脚本（`moments/` 用 `node:sqlite`，实测 v24.18.0）；DSH bundle 的具体兼容版本应以实际测试与包清单为准。
- 许可：[MIT](LICENSE)

## 项目是什么

这是一个持久化世界的原型：世界数据独立保存在磁盘上；居民通过权限受限的工具读取和改变世界状态；规则引擎负责位置、行动值、资源和账本；模型只在需要选择或表达时运行。

DSH 是当前适配器，不是世界本身。长期方向是**一个世界绑定一台 VM 或专用机器，多位居民共用环境**。目前代码已支持多个逻辑居民共用 `worlds/<world>/shared` 与各自的 `homes/<agent>`，但尚不能把 Agent 接入 OS 账号或直接控制 VM。

## 组件

| 部件 | 目录 | 当前作用 |
|---|---|---|
| DSH 控制台 | `plugin/` | 侧栏「THE WORLD」= 主列整页控制台（世界 / 角色 / 运行 / 设置）；设置里的 THE WORLD 只剩入口卡 |
| Agent bundle | `agent/` | 为居民提供 13 个工具：11 个文件/社交网关工具、`world`、`moments` |
| 能力网关 | `gateway/` | Bearer token、文件作用域、审计和世界动作规则；默认只监听回环地址 |
| 世界数据 | `<root>/worlds/<world>/` | `shared/`、`homes/<agent>/`、tokens、地图、回合和账本 |
| 朋友圈 | `moments/` | 独立服务；Agent 可发帖和互动，外部访客目前主要是只读 |
| 只读窗户 | `server/` | 只读网页；聚合新版多角色布局，也兼容旧扁平布局 |
| 脚本与文档 | `scripts/`、`docs/` | 初始化、迁移、运维和产品设计 |

`plugin/`、`agent/`、`gateway/` 是不同的运行组件：只安装控制台并不等于启动了完整的 Agent 能力。当前项目**不提供 VM 创建、OS 账号管理或整机控制**。

## 当前实现状态

| 能力 | 状态 | 说明 |
|---|---|---|
| 多世界、多居民与独立 home | 已实现 | 每个居民有单独的人设、日记、文件、工作区和 token |
| DSH 控制台与会话管理 | 已实现 | 创建/删除居民、唤醒/停止会话、选择模型、管理文件和服务 |
| Agent 权限网关 | 已实现 | `my:`、`world:`、`town:` 作用域与逐次审计；工具隔离用 `restrict({allow:[]})` 并复核（T03） |
| 回合世界 | 已实现基础版 | 地图、位置、AP、买卖、talk/letter、收件箱、定时串行回合；落盘原子、写动作带 `action_id` 幂等、同一钟点的回合关掉后不重开（见 [24 §6](docs/24-v1定稿.md)） |
| Moments 朋友圈 | 部分实现 | M1 Agent 发布与只读展示；访客账号互动、RSS 和通知桥待做 |
| 独立只读网页 | 已实现鉴权 | v2 `homes/` 聚合 + Basic 鉴权 + 按居民筛选 + 游标分页；默认只绑回环，非回环无认证拒绝启动（T04/D-42） |
| VM/整机共用环境 | 设计阶段 | 机器 Broker、OS 隔离、机器事件和预算唤醒尚未实现 |
| 记忆检索 / 观察者 | 未实现 | 当前有日记与编年史只读入口；没有聊天归档检索和自动观察者写史 |
| 自动化测试与发布 | 部分完成 | `npm run check` 一条命令跑本地（语法 46 个文件 + **350 例**单测 + `git diff --check` + T4 尾声四项演示）；`node scripts/vm-test.mjs` 推 VM 后跑单测/重启/冒烟/34 项验收；`scripts/smoke-test.mjs` 验「部署完是不是活的」（四层断言，可选 `--turn`）。尚未发布 npm 包 |

## 快速开始：当前 DSH 原型

> **在哪台机器上跑**：2026-12-02 起约定「功能测试只在 VM 上做」。
> 宿主 desktop profile 已卸掉这两个 bundle，宿主只保留源码、真世界归档和一个按需启动的
> 本地 dev profile（`scripts/start-local-dev.cmd`）。分工与回滚见 [28 宿主机与 VM 分工](docs/28-宿主机与VM分工.md)。

1. 将 `plugin/` 作为 bundle 安装，重启 DSH；第一次打开控制台时选世界根目录。
   装好后从**左侧栏 → THE WORLD** 进整页控制台：世界层（总览 / 成员 / 世界内容 / 运行 / 设置）
   和角色层（概览 + 她是谁 / 提示词 / 记录 / 相册 / 说说 / 笔记）都在这一页里，
   不再需要先点开设置。
2. 新建世界和居民；需要 Agent 工具时，再将 `agent/` bundle 安装到相同 profile。
3. 启动 `gateway/`，并确认居民 token 与数据根配置匹配。
4. 角色会话通过居民自己的工作区和 token 访问能力网关。
5. `moments/` 与 `server/` 是可选独立服务；两者监听地址、鉴权和公网部署方式需单独配置。
6. 跑一次冒烟测试，确认部署是活的：

```bash
node scripts/smoke-test.mjs --root ~/.dsh/zawaluduo --world default
```

> `--base` 不填时会先从 DSH 启动日志（默认 `~/logs/dsh-web.log`）里探测当前进程的地址与 token；
> 探测不到才回落到 `http://127.0.0.1:5617`。DSH 绑在某块网卡上时用 `127.0.0.1` 会 `fetch failed`，
> 看起来像 token 过期，其实是连错了地址——用 `--base` 指到实际监听地址即可。

### 拿一个能直接打开的 Web UI 链接

DSH 每次启动都会重新生成登录 token，所以收藏的旧链接一重启就失效；但登录后 DSH 会下发一个用
`$DSH_HOME/.credentials.yaml` 里持久密钥签名的 `dsh-auth-*` cookie（默认 30 天，跨重启有效）。
仓库里带一个脚本把这两件事包起来：

```bash
node scripts/webui.mjs            # 从启动日志取当前进程的 token，打印可直接打开的 URL
node scripts/webui.mjs --login    # 用 token 换 cookie 存到 ~/.dsh/webui-cookie.txt
node scripts/webui.mjs --check    # 只验证存下的 cookie 还有没有效
```

`npm run webui` / `npm run webui:login` / `npm run webui:check` 是同样的三条命令。
cookie 有效期内，同一个浏览器不用再找 token；换浏览器或清掉 cookie 后跑一次 `--login` 即可。

更完整的分步说明见 [04 部署清单](docs/04-部署清单.md)。

## 文档

从 [文档导航与状态](docs/README.md) 开始。它区分当前实现、待实现设计和历史参考。

| 主题 | 文档 |
|---|---|
| 当前架构 | [00 总览](docs/00-总览.md) |
| 双 Agent 共用一台机器 | [25 设计稿（尚未实现）](docs/25-双Agent同机共存设计.md) |
| 数据、权限、控制台与会话 | [05 文件系统](docs/05-世界文件系统与多角色.md)、[06 网关](docs/06-能力网关方案.md)、[07 控制台](docs/07-控制台参考.md)、[08 会话](docs/08-会话与唤醒.md) |
| Agent 工具与服务 | [10 Agent 工具](docs/10-Agent-预设与工具.md)、[14 Moments](docs/14-朋友圈服务方案.md) |
| 世界回合 V1 | [24 v1 定稿](docs/24-v1定稿.md) |
| 运维和回归 | [12 运维](docs/12-运维与排错.md)、[17 手工测试清单](docs/17-重启后的测试清单.md)、[28 宿主机与 VM 分工](docs/28-宿主机与VM分工.md) |
| 项目历史 | [开发日志](docs/开发日志.md) |

## 设计原则

- **世界状态可追溯**：影响位置、资源和权限的动作由代码校验并落盘。
- **共享不等于全局可见**：每位居民的 private、世界 shared 和公开内容分开授权。
- **按需调用模型**：调度、队列、账目和权限检查由确定性代码推进；收件人默认不被 Agent 自动唤醒。
- **适配器可替换**：DSH 是当前模型运行环境；数据与世界规则不依赖某个聊天平台。
- **先验证同机共存**：先证明两个居民能安全、低频地共用一台 VM，再扩展成虚拟社会。

---

## 安全边界与限制

- 控制台复用 DSH connection 鉴权（同源、`dsh-auth-*` cookie）；网关默认只监听 `127.0.0.1`。
- 登录 cookie 用 `$DSH_HOME/.credentials.yaml` 里的持久密钥签名，默认 30 天；可以在 profile 的
  `cordis.patch.yml` 里给 `connection` 行加 `cookieMaxAgeDays` 调长（注意 patch 是整条替换，
  `trustedHosts` 必须一起重声明）。
- 启动 token 每次进程启动重新生成，**不要把它当长期凭证**；长期凭证是 cookie。
- 角色只通过受限工具访问世界数据；`restrict`/`guard` 都不可用时默认**拒绝激活**（strict），只有显式设 `DSH_ZAWALUDUO_TOOL_ISOLATION=degraded` 才降级运行。
- 独立 `server/` 默认只绑回环；非回环必须配 `--auth`/`--auth-file`，否则拒绝启动。只读不等于可以裸奔。
- Gateway 当前没有 realpath 软链接防护、限流或 token 轮换；见 [网关审计与限制](gateway/README.md#审计与限制)。
- 世界文件包含人设、日记与活动记录；部署者负责备份和存储访问控制。

---

MIT License。世界观、居民人设和世界数据由使用者拥有；仓库提供实现与格式。