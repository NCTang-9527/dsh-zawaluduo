# dsh-zawaluduo · THE WORLD

> **一个共享世界、多位居民的持久化 AI 环境。** 当前以 DeepSeek Harness 提供会话和模型；下一阶段目标是让一个世界运行在专属 VM 或废弃电脑上，让多个 Agent 共用机器、共享事件，同时保留各自身份与权限。

- 当前代码：**可运行的功能原型，未正式发布**；插件 `dsh-zawaluduo-console` / `dsh-zawaluduo-agent` 均 `0.1.0`、可发布；根工作区保持 `private: true`。
- 仓库文档与代码状态核对日期：2026-12-15（… + T56 `d75c11a` + T57 部分 `71e056a`…`0785e33` + T58 `f51634e`、`7892ec3`；本地 **699/699 单测**，报告 36 记录二阶时 VM **650 条断言全绿**，本轮新增尚未上 VM；本地 tag `v0.1.0` 指向 `2c83abf`，未 push、未 npm publish）。
- 当前已实现：DSH 控制台、多世界/多角色文件结构、能力网关、**16 个居民 Agent 工具**与独立观察者的 3 个工具、基础回合制世界引擎、只读网页、朋友圈 M1、世界内核的幂等与崩溃恢复、**调度层 T2 全套**（总结回合、名册与死信、检查点、房租、城主小钟、token 阈值、创世审计、会话续接）、**T3 两层时间/雾/会话轮换**、**T4 摘要、关系投影、信息差、承诺与尾声**。
- **2026-12-13 二阶落地（可排期 20 项）：** 米钱按回合可对账（`closeTurnOnDisk`、按回合吃米与日结拆分、`settings.economy` 八项与补货、`city.json` 城主钱包、邮资、`give`、`to-lord`、未读提示、自留提醒）；跨会话记忆（抄本、记忆块、`memory_find`/`memory_read` 检索、记忆设置与 `/health.faults`）；独立观察者与增量编年史（证据 ref 校验、阅读/证据跳转/升格）；控制台经济、记忆、观察者、编年史卡。T09c 意图通道不排期。
- **2026-12-15 三阶开工（T44 规则后果）：** 插件启动与建世界时生成/升级 `shared/rules.md`（版本块管理，块外用户文本保留，幂等）；`turnPrompt` 在余额为负时显示「你欠城主 N 元」；失信者的关系行多出半句「你答应过他的事没做」。只补文案，不改判据、不加罚息、不新增惩罚。
- **2026-12-15 横切修复（T52 第 1 步 + T55）：** 地图屏的 `GET /map` 与保存 `POST /map` 都带上 `?world=`，服务端两路缺 world 各自回 400（不再 500）；`GET /world` 增加只读 `places` 投影（仅 id/name/kind），总览「建筑」卡列出地点并显示真实「N 个地点」，无编辑按钮、不依赖 `/map`。
- **2026-12-15 冒烟负例（T59）：** `scripts/smoke-test.mjs --expect-gateway-down`：网关已停时临时建一个探针角色，断言 `woke:false` 且 `wakeError:'GATEWAY_DOWN'`，随后停会话并删除（进回收站）；网关仍在监听则负例直接失败、不建角色。`scripts/vm/check.sh` 已接入：`service-stop gateway` → 负例 → `service-start gateway` → 普通冒烟。本地用假控制台做了 3 条行为测试，**VM 真机停网关验收尚未跑**。
- **2026-12-15 死信面板（T51 收口）：** `GET /roster` 的世界视图新增 `deadLettersRecent`（最近 24h，完整记录）与 `deadLettersTotal`（累计条数），原 `deadLetters`（当天）口径不变；控制台「运行」页新增「死信与故障」卡：显示最近 24h/累计条数、`/health.faults` 状态（空才显示「正常」）、故障列表，每条死信用原生 `details` 一键展开完整 JSON。只读，不提供删除/重放；界面手工点验/VM 尚待。
- **2026-12-15 历史文档重核（T64/T65）：** `docs/01` §4.2/§5/§6 加节级「未实现」标注；`docs/02` 首屏归档横幅指向当前文档并标明 `/opt/worldhost` 已过期；`docs/03` 首屏补 2026-11 检索的价格区间与日期；`docs/00` 加 T65 归档口径与附录 A「历史形态登记」（feature-server、Matrix/官方 QQ Bot、外网窗户鉴权、worldhost.toml 四条，各有状态与证据）；`docs/README` 对应标为早期/已重核。`tests/docs-history.test.mjs` 5 条文档契约。
- **2026-12-15 T52 完成（地图坐标/自动道路/格子视图）：** `plugin/lib/map-layout.mjs` 定义可选非负整数 `x,y`、曼哈顿距离 1–2 的相邻对自动补双向路（已有路任一方向都不覆盖，返回 `added` 供预览）；`POST /map` 保存前调用并返回 `roadsAdded`。地图屏可给新地点或已有地点填/清坐标（保留未知字段）、显示「自动道路预览」、保存自动补路；新增「列表 / 格子」切换，格子按 `x,y` 定位、按 `kind` 着色、点击选中显示详情；旧地图缺坐标时格子按钮禁用并提示切列表。`tests/map-layout.test.mjs` 10 例 + `ui-contract` +4 例。
- **2026-12-15 MCP 补齐（T56）：** `gateway/mcp.mjs` 新增 `world`、`promise`、`moments`，`tools/list` 为 **14 个工具**；`world`/`promise` 走网关 `/v1/world`、`/v1/promise`，字段与原生同构，409 错误码/hint 透传；`moments` 走第二个 base `ZAWALUDUO_MOMENTS`（默认 `:8790`），支持 whoami/post/feed/get/comment/reply/like/unlike/delete，feed 返回 compactPost；朋友圈未启动时返回明确「朋友圈服务不可达」错误并标 `isError`，不崩 stdio 进程。MCP 暂未包含 `memory_find`/`memory_read` 与观察者工具。`tests/mcp.test.mjs` 7 例；同步 gateway README、docs 10/11/13、examples/dsh-mcp.patch.yml。
- **2026-12-15 T57 第 1 步（路由探针清理与自测）：** `scripts/route-probe.mjs` 删除只读清单里 0 命中的 `/settings`、`/spend`、`/usage`（也移出「千万别打」的 `/settings` 死名），导出 `READ_ROUTES/READ_POSTS/NEVER_PROBE/staticCheck/fillParams` 供测试；`staticCheck` 可注入源码。`scripts/check-local.mjs` 的路由数从探针输出解析，不再硬编码；真实源码声明 **48 个路由**（此前标签写的 43 已漂移）。新增 `tests/route-probe.test.mjs` 6 例。
- **2026-12-15 T57 审计扩面（部分）：** `tests/audit-store.test.mjs` 增加 5 例：坏 offset/limit 归一、空行不计记录且原始 JSON 行保留、按上一页 offset+lines.length 翻页拼接不漏不重、已有 `.gz` 时残留过期原件清理计入 removed、保留窗口边界（当天 23:59:59Z）不误压。**仍未做**：网关「拒绝也留痕」的真实 HTTP 行为测试、routes.mjs handler 抽取与控制台路由行为测试、网关路由 node:test、E2E 一条。
- **2026-12-15 T57 网关真实 HTTP 路由测试（部分）：** 新增 `tests/gateway-routes.test.mjs` 10 例，子进程启动真实 `gateway/server.mjs` + 临时世界：`/v1/me` 认 agent/owner 与 401、无 token/越权 403 都写审计（拒绝也留痕）、`/v1/list`/`/v1/read`、路径穿越拒绝、只读作用域写入 403、帖子增查删、`/v1/promise list`、owner-only `/v1/audit` 分页、未知路由 404、缺 path 4xx。**测试抓到并修复真 bug**：`gateway/server.mjs` 使用 `layoutAuditDir` 但导入表漏了它，导致 owner 访问 `/v1/audit` 500 INTERNAL；补上 `auditDir as layoutAuditDir` 后全过。**T57 仍未做**：routes.mjs handler 抽取与控制台路由行为测试、E2E 一条。
- **2026-12-15 T57 routes.mjs 路径契约（部分）：** 新增 `plugin/routes.mjs`，登记 `ROUTE_PREFIX`、唯一公开路由 `/health`、当前 48 条 `ROUTE_PATHS` 与 `routeKnown(path)`。`scripts/route-probe.mjs` 的 `staticCheck` 现在同时返回 `unregistered`（源码有、routes.mjs 没登记）与 `stale`（清单有、源码没有），CLI 不一致即失败。`tests/route-probe.test.mjs` +2 例。**注意：routes.mjs 目前只是路径契约，handler 仍内联在 plugin/index.js；T57 仍未完成 handler 映射抽取、控制台路由行为测试与 E2E。**
- **2026-12-15 T57 E2E 一条：** 新增 `tests/smoke-e2e.test.mjs`，子进程跑真实 `scripts/smoke-test.mjs --turn`，对本地假控制台/网关/朋友圈/窗户：断言退出码0、磁盘/服务/鉴权/身份/turn 五组全部通过，`/prompt` 真被调用、`schedule/run` 真发 `{agent:'alice'}`；不花钱、不连真实 DSH。**E2E 已补齐；T57 仍差控制台 handler 映射抽取与路由行为测试。**
- **2026-12-15 T57 routes 方法契约：** `plugin/routes.mjs` 新增 `ROUTE_METHODS`（48 条路径→HTTP 方法，`*` 仅 `/health`）、`methodsForRoute`、`routeAllows`。测试 +3。**又清掉一条假探针**：`READ_ROUTES` 的 `GET /agents` 实际没有 GET（只有 POST `/agents`），方法对账抓出后移除，只读探针 26→25。**方法清单是声明，handler 仍未抽取；T57 仍差真正的控制台路由行为测试。**
- **2026-12-15 T57 控制台 handler 抽取起步：** `plugin/routes.mjs` 新增三个可注入依赖的纯 payload 构建器并已由 `plugin/index.js` 真正调用：`buildHealthPayload`（无根/隔离模式/faults/`city:reconcile` 就地复核）、`buildModelsPayload`（多 provider 汇总、单 provider 失败跳过、无 llm 空目录）、`buildConfigPayload`（只回 configured/root/allowedRoots/suggestion，不泄露额外字段）。新增 `tests/console-routes.test.mjs` 8 例。**这是首批 3/48 条路由逻辑抽出；其余 handler 仍内联，T57 仍部分完成。**
- **2026-12-15 T57 GET /time 抽取：** `plugin/routes.mjs` 新增 `buildTimeResponse`，`plugin/index.js` 的 `/time` 路由改为注入依赖调用。行为不变：无根→409 CONFIG_REQUIRED；非法 world→400 BAD_WORLD；不传 world 用第一个世界；可按 agent 过滤；每项含 kind/gapMs/lastSeenAt/text，now 可注入。测试 +4（共12）。**累计 4/59 条 handler 逻辑抽出，其余仍内联。**
- **2026-12-15 T57 POST /config/model 抽取：** `applyConfigModel` 抽入 routes.mjs 并由 index 调用；无配置 409 CONFIG_REQUIRED、缺 provider/model 400 BAD_MODEL、trim 后保存、可选 reasoningEffort 写入但响应只回 provider/model、不凭空写入旧 reasoningEffort。测试 +4（共16）。**累计 5/59 条 handler 逻辑抽出。**
- **2026-12-15 T57 POST /config 抽取：** `applyRootConfig` 抽入 routes.mjs 并由 index 调用：相对/空 root→400 BAD_ROOT、mkdir 失败→400 ROOT_UNWRITABLE、合法 root 保存并保留 previous.allowedRoots、新 model 形状合法才覆盖且可带 reasoningEffort、非法回退 previous.model。测试 +4（共20）。**累计 6/59 条 handler 逻辑抽出。**
- **2026-12-15 T57 POST /browse/mkdir 抽取：** `applyBrowseMkdir` 抽入 routes.mjs 并由 index 调用：空/`.`/`..`/含路径分隔或非法字符→400 BAD_NAME 不建目录、mkdir 失败→400 MKDIR_FAILED、合法名递归建目录并回201+路径。测试 +3（共23）。**累计 7/59 条 handler 逻辑抽出。**
- **2026-12-15 T57 GET /agent-status 抽取：** `buildAgentStatusResponse` 抽入 routes.mjs 并由 index 调用：非法 agent→400、有 agent.json 用元信息、缺失回退 `{id,name=id}`、session 异步结果原样返回。测试 +2（共28）。**累计 9/59 条 handler 逻辑抽出。**
- **2026-12-15 T57 GET /agent-world 抽取：** `buildAgentWorldResponse` 抽入 routes.mjs 并由 index 调用：非法 agent→400、presence 优先于 turn.place、聚合位置/AP/回合开关/米钱邮票、缺字段为 null。测试 +3（共26）。**累计 8/59 条 handler 逻辑抽出。**
- **2026-12-15 T57 后续批量抽取（累计 29/59）：** 继续抽 /diary、POST/DELETE /posts、GET /schedule、GET /economy、GET /album、GET/POST /chronicle、GET /chronicle/ref、GET /settings/memory、GET /map、GET /photo 等路由至 routes.mjs（注入依赖，行为不变），控制台单测增至 59 例；并更新 T52 /map 与 T55 /world 旧源码契约。
- **2026-12-16 T57 POST /map 抽取：** applyMapPost 抽入 routes.mjs 并由 index 调用：world 守卫、places/roads 数组校验、地点 id/名字/重复校验、道路端点/自环/ap1–9/无向重复校验、autoRoads 自动补路、写 map.json 并回 places/roads/roadsAdded。测试 +4（console-routes 共63），并更新 T52 /map 源码契约。**累计 30/59 条 handler 逻辑抽出，其余 18 条仍内联。**
- **2026-12-16 T57 四路批量抽取：** GET /roster、POST /settings/memory、GET /watch、GET /browse 抽入 plugin/routes.mjs（buildRosterRouteResponse、applyMemorySettingsPost、buildWatchResponse、buildBrowseResponse）并由 index 调用；测试 +6（console-routes 共69）。**累计 34/59 条 handler 逻辑抽出，其余 14 条仍内联。**
- **2026-12-16 T57 三路批量抽取：** POST /schedule、POST /agent-say、POST /schedule/run 抽入 plugin/routes.mjs（applySchedulePost、handleAgentSay、handleScheduleRun）并由 index 调用；测试 +5（console-routes 共74）。**累计 37/59 条 handler 逻辑抽出，其余 11 条仍内联。**
- **2026-12-16 T57 POST /watch 抽取：** handleWatchPost 抽入 plugin/routes.mjs 并由 index 调用：无根409、有 sessionId 复用200、新会话创建201并原子写 agent.json、createAgentSession 失败500 WATCH_SESSION_FAILED 并 recordFault。测试 +3（console-routes 共77）。**累计 38/59 条 handler 逻辑抽出，其余 10 条仍内联。**
- **2026-12-16 T57 GET/PUT /file 抽取：** buildFileGetResponse、applyFilePut 抽入 plugin/routes.mjs 并由 index 调用；覆盖隐藏路径/可新建缺失/读取失败/成功，以及可编辑白名单（只 .md、禁隐藏/diary/space、who.md/prompt.md/world.md/lore 新建）、text 必填、writeText 失败、字节数返回。测试 +4（console-routes 共81）。**累计 40/59 条 handler 逻辑抽出，其余 8 条仍内联。**
- **2026-12-16 T57 POST /clock 抽取：** applyClockPost 抽入 plugin/routes.mjs 并由 index 调用：enabled/time/prompt/dailyBudget 校验与合并、dailyBudget 变更审计、tokenWorldLimit/AgentLimit 写 settings.tokens 并审计上限字段。测试 +4（console-routes 共85）。**累计 41/59 条 handler 逻辑抽出，其余 7 条仍内联。**
- **2026-12-16 T57 GET/DELETE /agent 抽取：** `buildAgentDetailResponse`、`applyAgentDelete` 抽入 `plugin/routes.mjs` 并由 index 调用；覆盖非法 agent、confirm 二次确认、删除失败、删除成功审计、详情聚合 meta/session/files/posts/diary/album/photos。测试 +2（console-routes 共87）。**累计 58/59 条路由分支（48 路径）已抽，其余 1 条内联。**
- **2026-12-16 T57 /persona 抽取：** `handlePersona` 抽入 `plugin/routes.mjs` 并由 index 调用：world/agent 校验、home 不存在404、GET 回六层字段/文本、POST 保存 fields、改名时同步 who.md。测试 +2（console-routes 共89）。**累计 58/59 条路由分支已抽，其余 1 条内联。**
- **2026-12-16 T57 GET /clock 与 GET /prompt/turn 抽取：** `buildClockGetResponse`、`buildPromptTurnResponse` 抽入 `plugin/routes.mjs` 并由 index 调用；覆盖时钟设置/花费/tokens/模型聚合与预览回合 prompt 组装。测试 +3（console-routes 共92）。**累计 58/59 条路由分支已抽，其余 1 条内联。**
- **2026-12-16 T57 POST /chronicle/run 与 /chronicle/promote 抽取：** `handleChronicleRun`、`applyChroniclePromote` 抽入 `plugin/routes.mjs` 并由 index 调用；覆盖手动触发/故障记录，以及升格校验、幂等 already、写 shared/lore、创世审计。测试 +3（console-routes 共95）。**累计 58/59 条路由分支已抽，其余 1 条内联。**
- **2026-12-16 T57 POST /watch/wake 与 /agent-wake 抽取：** `handleWatchWake`、`handleAgentWake` 抽入 `plugin/routes.mjs` 并由 index 调用；覆盖观察者会话/默认提示词/故障记录与 502，以及居民唤醒校验/NO_SESSION/ok·woke·error 透传与 manual/slot 来源。测试 +3（console-routes 共98）。**累计 58/59 条路由分支已抽，其余 1 条内联。**
- **2026-12-16 T57 POST /agent-stop 抽取：** `handleAgentStop` 抽入 `plugin/routes.mjs` 并由 index 调用：world/agent 校验、NO_SESSION、resolveAgent 无 agent/cancel→NO_AGENT、成功 cancel({kind:user})+trackState idle+回 sessionId、异常500。测试 +2（console-routes 共100）。**累计 58/59 条路由分支已抽，其余 1 条内联。**
- **2026-12-16 T57 /service-start|/service-stop 抽取：** `handleServiceToggle` 抽入 `plugin/routes.mjs` 并由 index 调用：只认检测出的服务 id、worldOps 互斥、启停分支、finally 释放锁、结果 ok→200否则500。测试 +3（console-routes 共103）。**累计 58/59 条路由分支已抽，其余 1 条内联。**
- **2026-12-16 T57 GET /prompt 抽取：** `buildPromptResponse` 抽入 `plugin/routes.mjs` 并由 index 调用；覆盖 agent 校验/404、无 liveAgent 诊断、身份变量注入与幂等挂载、systemPrompt 组装、install/assemble 错误保留。测试 +4（console-routes 共107）。**累计 58/59 条路由分支已抽，其余 1 条内联。**
- **2026-12-16 T57 POST /world-stop 抽取：** `handleWorldStop` 抽入 `plugin/routes.mjs` 并由 index 调用：先停服务（busy→409）、逐角色尽力取消并记录 no-session/no-agent/异常原因、最后 setWorldState stopped。测试 +2（console-routes 共109）。**累计 58/59 条路由分支已抽，其余 1 条内联。**
- **2026-12-16 T57 POST /world-start 抽取：** `handleWorldStart` 抽入 `plugin/routes.mjs` 并由 index 调用：先启服务（busy→409）、默认不唤醒、`wake:true` 时优先工作区记录→sessionStatus→新建会话并写 agent.json，逐个唤醒统计 woke，最后 setWorldState running。测试 +5（console-routes 共114）。**累计 58/59 条路由分支已抽，其余 1 条内联。**
- **2026-12-16 T57 POST /economy 抽取：** `applyEconomyPost` 抽入 `plugin/routes.mjs` 并由 index 调用：无根/world校验、迁移、经济数字键白名单、`updateEconomy`/`updateShops` 库存补丁、异常 BAD_ECONOMY、回生效 economy+preview。测试 +4（console-routes 共118）。**累计 58/59 条路由分支已抽，其余 1 条内联。**
- **2026-12-16 T57 POST /agent-session 抽取：** `handleAgentSession` 抽入 `plugin/routes.mjs` 并由 index 调用：无根/ID/404 校验；已有有效会话只唤醒复用；否则新建会话→按需唤醒→写回 agent.json 的 workspaceId/sessionId/woke/wokeAt/wakeError/wakeEvents，回201；异常500。测试 +4（console-routes 共122）。**累计 58/59 条路由分支已抽，其余 1 条内联。**
- **2026-12-16 T57 POST /agents 抽取：** `handleAgentCreate` 抽入 `plugin/routes.mjs` 并由 index 调用：id/world 校验、createAgentLayout、会话创建失败记 agent:session 故障仍201、唤醒并写回 agent.json、创世审计、model 白名单。测试 +4（console-routes 共126）。**累计 58/59 条路由分支已抽，其余 1 条内联。**
- **2026-12-15 T58 发布准备完成（本地）：** 三包同号 **0.1.0**；根 `dsh-zawaluduo` 保持 `private: true` 并补 `files` 白名单/`engines`；plugin 改名 **`dsh-zawaluduo-console`**、plugin/agent 去 `private`；三包均声明 `engines.node >=22.5` 与 `engines.dsh >=0.2.2-rc.5 <0.3.0-0`；`plugin/cordis.patch.yml` 同步新包名；新增根 `CHANGELOG.md`；docs04/11 更新安装示例，docs13 §9 发布清单八项全部完成（README/DETAIL 一致性复核、46 Markdown/281 链接缺失0、示例只含 CHANGE_ME/环境变量与回环地址、`git ls-files` 239 文件无可疑数据、本地 tag `v0.1.0`）。`tests/release-manifest.test.mjs` 7 例。**`npm pack --dry-run --json --ignore-scripts` 三包通过**：根 139 文件、console 8 文件、agent 4 文件。**仍未做**：push 到远端、真正 `npm publish`、全新 profile 安装验证；本轮仅本地发布准备。
- **尚未实现：** 三阶其余事项——多居民 Broker（T35–T39）、投诉/仲裁（T45–T46）、交易与雇佣（T47–T50，等 G1–G5）；VM/实体机自动接入、OS 居民账号、面向机器事件的定向投递。双 Agent 同机方案见 [25](docs/25-双Agent同机共存设计.md)。
- Node ≥ 22.5 用于网关、服务和脚本（`moments/` 用 `node:sqlite`，实测 v24.18.0）；DSH bundle 的具体兼容版本应以实际测试与包清单为准。
- 许可：[MIT](LICENSE)

## 项目是什么

这是一个持久化世界的原型：世界数据独立保存在磁盘上；居民通过权限受限的工具读取和改变世界状态；规则引擎负责位置、行动值、资源和账本；模型只在需要选择或表达时运行。

DSH 是当前适配器，不是世界本身。长期方向是**一个世界绑定一台 VM 或专用机器，多位居民共用环境**。目前代码已支持多个逻辑居民共用 `worlds/<world>/shared` 与各自的 `homes/<agent>`，但尚不能把 Agent 接入 OS 账号或直接控制 VM。

## 组件

| 部件 | 目录 | 当前作用 |
|---|---|---|
| DSH 控制台 | `plugin/` | 侧栏「THE WORLD」= 主列整页控制台（世界 / 角色 / 运行 / 设置）；设置里的 THE WORLD 只剩入口卡 |
| Agent bundle | `agent/` | 为居民注册 16 个工具（含 `world`、`promise`、`moments`、`memory_find`、`memory_read` 等）；`agent/watch.js` 另为观察者注册 3 个工具 |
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
| 回合世界 | 已实现 | 地图、位置、AP、买卖、talk/letter、收件箱、定时串行回合；落盘原子、写动作带 `action_id` 幂等、同一钟点的回合关掉后不重开（见 [24 §6](docs/24-v1定稿.md)）；二阶起 `slot`/`manual` 每回合吃米、`summary`/`user` 不吃，超时收尾也走统一结账点 |
| 二阶经济与通道 | 已实现 | 按回合吃米与日结拆分、经济八项设置与补货、城主钱包 `city.json`（房租/买米/邮资，只报偏差不自动修）、邮资、`give` 原子转移与回滚、`to-lord` 写 `homes/<id>/outbox/`、未读提示、`to:'me'` 自留提醒；见 [报告 36](docs/36-二阶实现与VM测试报告-2026-12-12.md) §2.1–§2.9 |
| 二阶记忆 | 已实现（待真实夜跑观察） | T28–T31：按天抄本 `homes/<id>/transcript/`、记忆块（只收最近 `chat`，通道 B 拼入唤醒消息）、`memory_find`/`memory_read` 与 `/v1/memory/*`、六项记忆设置、`/health.faults`、每日 00:30 抄本清理、`memory.scope:'world'`；自然定时触发与注入效果仍待真机观察 |
| 观察者与编年史 | 已实现（待真实夜跑观察） | T32–T34：独立 `preset-watch` + `agent/watch.js`（`world_overview`、`read_agent`、`chronicle_append`），花费单记 `data/watch-spend.json`；每日 00:10 增量写编年史、证据 ref 强校验、`GET /chronicle/ref` 回原文、`POST /chronicle/promote` 幂等升格；原文 `POST /chronicle` 仍 403 |
| 治理规则（T44） | 已实现（本地，待 VM 验收） | `plugin/lib/rules.mjs`：`shared/rules.md` 用通用版本块管理生成，三条规则（欠租/失信/承诺在身）只写后果；`debtLine(status)` 在 `turnPrompt` 中把负余额说成「你欠城主 N 元」；`relations.mjs` 将 `broken-promise` 记入失信者自己的关系行，追加半句「你答应过他的事没做」；不改结算、不加罚息、不向被失信方投影 |
| 控制台地图与建筑卡（T52 / T55） | 已实现（本地，待浏览器/VM 点验） | T52 全部：`/map` 两处带 `world`、缺 world 400；可选 `x,y`；曼哈顿距离 1–2 自动补双向路（已有路不覆盖）；自动道路预览；列表/格子切换、按类型着色、点击选中、旧地图缺坐标禁用提示。T55：`/world.places` 只读投影 + 总览「建筑」卡，无写按钮、`/map` 坏时仍显示；`plugin/lib/map-layout.mjs`、`plugin/lib/world-places.mjs`、`plugin/client.js`、`plugin/index.js` |
| 冒烟负例（T59） | 已实现（本地模拟验证，待 VM 真机） | `--expect-gateway-down` 仅在网关不可达时运行；断言建角色返回 `woke:false`/`wakeError:'GATEWAY_DOWN'` 并清理临时角色；`scripts/vm/check.sh` 串联停网关→负例→起网关→正例；`tests/smoke-gateway-down.test.mjs` 3 条假控制台行为测试（通过/假绿失败仍清理/网关仍活着不建角色） |
| 死信与故障面板（T51） | 已实现（本地，待浏览器/VM 点验） | `plugin/lib/roster.mjs` 的 `buildRosterView` 加 `deadLettersRecent`/`deadLettersTotal`（`now` 可注入；24h 边界含、未来/坏时间不算）；`client.js` 的 `RuntimeDeadLetters` 挂在「运行」页，读 `/roster` 与 `/health`，每条死信可展开，`/health.faults` 为空显示「正常」；`tests/roster.test.mjs` +2 聚合测试、`ui-contract.test.mjs` +2 源码契约；提交 `b734200` |
| 历史文档重核与形态登记（T64/T65） | 已完成（2026-12-15） | `docs/01` 节级未实现标注、`docs/02` 归档横幅 + `/opt/worldhost` 过期、`docs/03` 价格区间/日期、`docs/00` 附录 A 历史形态登记（4 条）；`tests/docs-history.test.mjs` 5 条契约；提交 `fedd1a7` |
| MCP 适配补齐（T56） | 已实现（本地模拟验证） | `gateway/mcp.mjs` 14 工具；world/promise 映射网关、moments 走第二 base；明确上游不可达错误；`tests/mcp.test.mjs` 7 条本地假 HTTP 服务行为测试；提交 `d75c11a` |
| 路由探针/审计/网关路由/E2E/handler（T57 部分） | 部分完成 | 探针6；审计+5；网关HTTP10并修 `/v1/audit` 500；路径契约+2；E2E1；方法契约+3；handler 抽取已累计 **29/48 条**（`routes.mjs` 29 个纯/注入型函数，index 实际调用）；**其余19条仍内联；未做完整控制台行为覆盖** |
| Moments 朋友圈 | 部分实现 | M1 Agent 发布与只读展示；访客账号互动、RSS 和通知桥待做 |
| 独立只读网页 | 已实现鉴权 | v2 `homes/` 聚合 + Basic 鉴权 + 按居民筛选 + 游标分页；默认只绑回环，非回环无认证拒绝启动（T04/D-42） |
| VM/整机共用环境 | 设计阶段 | 机器 Broker、OS 隔离、机器事件和预算唤醒尚未实现 |
| 记忆检索 / 观察者 | 已实现，待运行观察 | T28–T34：有聊天抄本、记忆块注入与核验正文 hash 的检索；独立观察者能带证据写编年史，控制台可看证据原文/升格。00:10 自动写、00:30 清理尚未自然触发，观察者花费折算待跑几天对照（报告 36 §6） |
| 自动化测试与发布 | 本地发布准备完成（未上线） | `npm run check` 本地一条命令：语法 **102 个文件** + **699/699 单测**（`npm test` 列出 41 个文件；T44 +19，T52/T55 +24，T59 +3，T51 +4，T64/T65 +5，T56 +7，T57 部分 +153，T58 +7）+ 路径字面量 + 路由对账（**48 条**）+ `git diff --check` + T4 尾声演示，零网络零花费；报告 36 记录二阶时 VM 七步共 **650 条断言全绿**。**T58 已完成本地发布准备：三包改名为可发布、engines/files/CHANGELOG、§9 八项、pack dry-run、tag `v0.1.0`（指向 2c83abf）；未 push、未 npm publish、未新 profile 安装**；本轮新增与界面手工点验、自然定时器等仍待 VM/真实运行补证 |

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
| 最近一次实现与验收 | [报告 36 · 二阶实现与 VM 测试（2026-12-12 深夜 → 13 凌晨）](docs/36-二阶实现与VM测试报告-2026-12-12.md) |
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
- Gateway 已具备 realpath 软链接防护、限流与 token 轮换（一阶 T02）；仍应核对网关 README 的剩余限制与部署侧文件权限。
- 世界文件包含人设、日记与活动记录；部署者负责备份和存储访问控制。

---

MIT License。世界观、居民人设和世界数据由使用者拥有；仓库提供实现与格式。
