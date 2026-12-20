# Changelog

本项目三个包（根 `dsh-zawaluduo` 工作区、`dsh-zawaluduo-console`、`dsh-zawaluduo-agent`）同号。每个版本一行，详细变更见各版本对应的项目文档与提交记录。

## Unreleased — 2026-12-18 / 2026-12-19（尚未发布）

- **DSH 0.3.0-rc.4 兼容**：engines 放开到 `<0.4.0-0`；`connection`/`connection.authentication` 注入与 `/health` anonymous；async sessionController.list、扁平 cwd、数字 updatedAt；workspaceRegistry 归档；permissionPresets.catalog/resolve；sessions.create 用 `sessions.get()` 取活 Session。
- **T71 新建角色带人设**：`POST /agents` / `POST /worlds` 可带 `fields`/`prompt`，在建会话与唤醒前写 persona.json/persona.md/who.md/prompt.md；新建角色改成单独一屏。
- **IM 中转桥（可选）**：官方 `@deepseek-ai/dsh-im-bundle` 的 `im/message` → 本仓 Host `imBridge` → 现有 `runUserTurn`（user 回合、AP=0、主 agent 限定）→ 取本轮最后一段 assistant 文本发回聊天。`im-bindings.json`（chatKey→world/agent/users 白名单）+ `data/im-bridge.json`（message.key 幂等账本）+ 稳定 operationId 回执；`GET/POST /dsh-zawaluduo/im-bridge`。
- **IM 一键配置**：控制台「运行」页新增「对外消息 · IM 中转桥」卡，点「一键配置」（`POST /im-bridge {action:"auto",world}`）→ 把已建 bot 的 access 收成只有 owner、去掉官方 dispatch、开桥并设 `autoBind` 到本世界 primaryAgent；主人给机器人发第一条私聊就自动绑定并回信（群聊不自动绑）。**控制台切换世界后会自动静默 `auto` 过去**，只迁移 `auto:true` 的自动绑定、不碰手工 bind；**会话轮换不受影响**（绑定从不存 sessionId，每轮从 agent.json 取当前会话）。本地 784/784 单测、49 路由；VM 已装 im-bundle rc.4 并真机跑通一轮 `replied/confirmed`。详见 [docs/41](docs/41-IM中转桥.md)。
- **提示词不再当大气泡（会话美化）**：自动回合（slot/summary/chronicle）的 `user/message` 来源改成 `kind:'schedule'` → DSH Chat 画成默认收起的「自动化任务」通知行；真人回合（`/agent-say` / IM）拆成非 user 的 context（`agent.inject`，默认收起的上下文行）+ 只含城主原文的 user 气泡。模型可见正文未删减；`detail.prompt` 改为原文匹配；轮换后 `sessionTitle.rename(name · MM-DD)` 补自动取名。新增 `tests/wake-source.test.mjs` 6 例，本地 784/784。
- **QQ 渠道切换（2026-12-19）**：腾讯 `@tencent-connect/dsh-qqbot` 是独立会话通道（不走 `ctx.im`、无 `im/message`、无入站钩子），不能接 imBridge；已从 profile bundles 暂时停用并改在 WebUI「机器人」用官方 `dsh-im-connector-qq` 以同一 AppID 建 `鲸鲸的QQ机器人`（`qq:1906746693`，在线、owner-only、无 dispatch）；一键配置把飞书 + QQ 都纳入，`autoBind` 仍是 default/jingjing。新增 QQ 私聊形状的 autoBind 单测（`tests/im-bridge.test.mjs` 33 例）。**QQ 真机入站已通过**（21:13 QQ 私聊「你好」→ 自动绑定 `auto:true` → 世界主会话 `session-1cca6772-…` 回信 `replied/confirmed`，`replyLength:165`，约 22 秒）；回滚步骤见 docs/41 §5.3。
- **T68 删除角色清理外围残留**：`DELETE /agent` 之前只把 `homes/<id>` 移进 `trash/`、删 token；现在先按 `detachSession → archiveSession(stopActivity) → workspaceRegistry.delete` 释放工作区注册与会话，再移目录；返回 `cleaned`（detached/archived/workspace）与 `skipped`（失败原因）。新增 `plugin/lib/agent-cleanup.mjs` + 5 例单测。
- **T69 会话健康面板**：运行页新增「会话健康」卡，读 `/session-health` 显示四态（正常 / 没有会话 / 会话中断 / 工作区对不上）、原因、运行中与 sessionId；`missing`/`unresolved` 给「建会话/重连」按钮（复用 `/agent-session`，会花 token 前弹确认），`workspace-mismatch` 明确不给一键修。设置页新增「会话续接」卡（`POST /session-health` 保存 `autoReconnect` + `reconnectLimit`，后者 0–50 整数），不再只读。
- **T70 turn-kind 修补**：`runUserTurn` 现在显式传 `kind='user'`；`wakeAgent` 写入的回合类型改由 `plugin/lib/turn-kind.mjs` 管理，并在 `turn/end`、`error`、`agent/disposed` 与「没发出去的 wake」时清掉，避免日结的窄工具表漏给下一轮。新增 6 例单测。**已知上游限制**：DSH 0.3 的 `ctx.tools.register()` 只接收 `definition`，第二个 `{when}` 参数不会被读取，`TURN_PROFILES` 的 schema 裁剪目前实际不生效（接口保留，等上游恢复或另案实现）；文档不再把它写成已生效。
- **主 agent 收口（T6.11，2026-12-20）**：`externalChannel()` 改成**失败关闭**——`primaryAgent` 未配置/失效时外部入口一律拒绝（不再「没配=不限制」）；启动时对老世界做迁移：恰好一个已激活居民则补成主 agent，多个则留空待选。`GET /world` 返回 `primaryAgent`；新增 `POST /world {primaryAgent}` 保存（只收世界内存在的角色、写审计 `world.primary.set`）；设置页加「主 agent · 对外通讯唯一入口」选择器，角色列表打「主 agent」徽标；换主 agent 时 `imBridge.autoBind` 与 `auto:true` 绑定自动跟过去。删除主 agent 返回 409 `PRIMARY_AGENT`，要求先换主 agent。新增 primaryAgentChoice 与路由/UI 契约测试，本地 784/784。
- **账目明细（Plan A，2026-12-20）**：`world` 工具新增 `ledger` 只读动作，返回**自己的**账本流水（零花/房租/买米/买邮票/给钱等，跳过 postage 镜像行）；`state` 附带 `ledgerBrief`；`turnPrompt`/`userTurnPrompt` 在余额行后加「你的账本（只含你自己的流水）：…」。这样 零花 +50、房租 −1、消费 −15 会直接进上下文，不再被角色说成“钱凭空多了 49”。不禁止她们在 talk 里互相报数（用户选 A）。MCP 的 world 工具 enum 同步加 `ledger`；新增 `tests/ledger.test.mjs` 3 例，本地 784/784。
- **T75 token 用量面板（今日部分）**：设置页新增「Token 用量（今天）」卡：世界合计/上限/是否超、按居民排行、按回合类型（行动钟/日结/对话/手动小钟）聚合、观察者单列（calls/¥，不计入世界 token）。鲸元券按 D-89 暂缓；`usage.json` 目前只保留当天，**近 7 天趋势尚未做**。本地 784/784。
- **首页（信息架构调整，2026-12-20）**：THE WORLD 顶层改为「首页 / 世界 / 角色 / 运行 / 设置」，默认落到首页；「世界」成为下一层的世界内容页。首页聚合：世界状态 + 主 agent、**Token 用量（今天）**（从设置页搬来，`UsageSummaryCard` 复用）、会话健康摘要、死信与故障摘要、对外通讯摘要（桥/机器人/最近回信）、快捷入口。各接口用 `Promise.allSettled` 独立容错。设置页不再重复用量卡。本地 784/784。
- **首页改成卡片网格（2026-12-20）**：不是一行行文字——`zw-home-grid` 响应式网格里的指标卡（大数字 `zw-stat-value`）+ 居民/类型胶囊（`zw-pill`）+ 卡片式快捷入口（`zw-tile`）：Token 用量、会话健康、死信与故障、对外通讯并排；世界状态与快捷入口单独成卡。本地 784/784。

## Unreleased — 2026-12-16 / 2026-12-17（尚未发布）

- **T57 完成**：59/59 条控制台路由条件分支抽为注入依赖 helper 并由 index 调用；`console-routes` 130 例，真实网关 HTTP、审计、E2E、UI 契约与 VM 复验齐全。
- **真机与升级修复**：旧 VM profile 从 `dsh-zawaluduo` 自动迁到 `dsh-zawaluduo-console`；修正客户端 ModuleLoader id，恢复 THE WORLD 控制台；VM 推送补齐 docs/CHANGELOG/moments 等测试输入。
- **到点开拍修复**：`runSlot` 改用 `slotAgentMeta` 正确传居民 id；付费 `--beat` 真实跑成（两位居民 `ran attempts=1 ap=10`）；验收不再接受空 entries/全 skipped 假绿，并正确还原 world `beatTimes`、识别空回合摘要不注入的规则。
- **验证基线**：本地/VM 709/709 单测、VM run8 退出码0、WebUI 客户端 bundle 3/3、真机浏览器已打开控制台。GitHub 已推送；npm 未发布（用户决定暂缓）。详见 [报告 39](docs/39-开发报告-2026-12-17.md)。
- **第一版范围收窄（D-88，文档/路线图调整，无代码行为变化）**：治理扩展、经济与社会闭环、朋友圈 M2/M3、浏览器与手工验收、世界模型/呈现优化共16项改为后续待定，不阻塞第一版；T35–T39机器层与T43公网也不属于第一版。计划统计更新为 ✅45 · 🔨5 · 🟡1 · ⬜0 · ⏸16 · ❌1。
- **VM WebUI 稳定入口代理**：`scripts/vm/webui-proxy.mjs` 固定私钥鉴权、自动读取 DSH 新 token 登录并反向代理 HTTP/SSE/WebSocket；systemd 用户服务+linger 自启。新增 `tests/webui-proxy.test.mjs` 2例，本地/VM 单测升至711；使用见 [docs/40](docs/40-WebUI稳定入口代理.md)。

## 0.1.0 — 2026-12-15

首个可发布的未正式上线版本线：控制台、Agent 工具（含独立观察者）、网关、只读窗户与朋友圈 M1；一阶安全地基、二阶经济/记忆/编年史、T44 规则后果、T51 死信面板、T52 地图格子视图、T55 建筑卡、T56 MCP 14 工具、T57 部分测试基建与 T59 冒烟负例已落地。尚未发布到 npm。
