# A · 能力网关

agent 唯一能碰数据的地方。它不是 DSH 插件，是一个独立 Node 服务；agent 通过 HTTP（或 MCP）调它。
它做三件事：**认 token、判路径、写审计**。

## 启动

```bash
cp gateway/config.example.json gateway/config.json
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"   # 生成 token
node gateway/server.mjs --config gateway/config.json
```

`--config` 默认 `./gateway/config.json`。启动日志会打印监听地址、数据根、agents。

## 配置

| 字段 | 默认 | 说明 |
|---|---|---|
| `root` | 必填 | 世界根；支持 `~` |
| `world` | `default` | 只服务 `<root>/worlds/<world>` |
| `bind` | `127.0.0.1` | 监听地址，不要改 `0.0.0.0` |
| `port` | `8787` | 端口 |
| `ownerToken` | `""` | 主人 token：可读 `/v1/audit`、可写 `world:` |
| `agents` | `{}` | 静态 token：`{ "id": { "token": "…" } }` |
| `tokenDir` | `<root>/tokens` | 动态 token：`<id>.token`，控制台建角色时写入 |

token 解析顺序：`ownerToken` → `agents` → `tokenDir/*.token`。都命中不了就 401，并记审计。

## 逻辑路径

agent 永远看不到真实路径：

| 写法 | 指哪 | 读 | 写 |
|---|---|---|---|
| `my:<rel>` | 自己的家 | ✅ | ✅（仅 `.md`） |
| `world:<rel>` | `shared/` | ✅ | 仅 owner |
| `town:<agent>:public/<rel>` | 别人的公开区 | ✅ | ❌ |

拒绝：`..`、反斜杠、NUL、跳出作用域、`.dsh/`、`workspace/`、非 `public` 的串门路径、非 `.md` 写入。

## 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/v1/me` | 我是谁 |
| GET | `/v1/list?path=my:` | 列目录 |
| GET | `/v1/read?path=my:persona.md` | 读文本 |
| PUT | `/v1/write?path=my:private/x.md` | `{"text":"…"}` |
| GET | `/v1/diary?date=YYYY-MM-DD` | 读日记（agent） |
| GET | `/v1/posts` | 说说；owner 需 `?agent=` |
| POST | `/v1/posts` | `{"text":"…"}`，1–4000 |
| DELETE | `/v1/posts/<index>` | 按行号删 |
| GET | `/v1/town` | 镇上都有谁 |
| GET | `/v1/town/<agent>?path=public/notes` | 别人的公开区 |
| POST | `/v1/town/<agent>/messages` | `{"text":"…"}`，1–2000 |
| GET | `/v1/audit?date=YYYY-MM-DD` | 审计（owner） |

鉴权：`Authorization: Bearer <token>`。请求体上限 256 KB。

## MCP 工具

`gateway/mcp.mjs` 是 stdio MCP 服务器，把上面 11 个动作包成工具：
`whoami`、`list_files`、`read_file`、`write_file`、`read_diary`、`list_posts`、`post`、
`delete_post`、`town_list`、`town_read`、`town_message`。

在 DSH 里挂载（只给角色预设，不要全局）：

```yaml
- insert:
    - id: mcp-zawaluduo
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: zawaluduo
        transport: stdio
        command: node
        args: ['<绝对路径>/gateway/mcp.mjs']
        env:
          ZAWALUDUO_GATEWAY: http://127.0.0.1:8787
          ZAWALUDUO_TOKEN: !!js process.env.ZAWALUDUO_TOKEN
```

工具名在模型侧通常显示为 `mcp__zawaluduo__post`。原生工具版（`agent/`）不需要环境变量，
从 `<home>/.gateway-token` 读 token；两套不要同时挂。

## 错误码

| HTTP | code | 含义 |
|---|---|---|
| 400 | `BAD_SCOPE` / `BAD_PATH` / `BAD_DATE` / `BAD_TEXT` / `BAD_JSON` / `TEXT_REQUIRED` / `AGENT_REQUIRED` | 参数不对 |
| 401 | `unauthorized` | 无 token / token 不认识 |
| 403 | `TRAVERSAL` / `NOT_PUBLIC` / `READ_ONLY` / `ONLY_AGENT` / `PRIVATE_INTERNAL` / `OWNER_ONLY` / `ONLY_MD` | 策略拒绝 |
| 404 | `NOT_FOUND` | 不存在 |
| 413 | `TOO_LARGE` | body 过大 |
| 500 | `INTERNAL` | 未预期错误 |

## 审计

每次调用一行，写到 `<root>/audit/YYYY-MM-DD.jsonl`：

```json
{"at":"…","kind":"agent","agent":"jingjing","op":"GET","path":"/v1/read","query":"?path=my:persona.md","ok":true,"ms":3}
```

拒绝也记，带 `code` / `reason`；无 token 记 `kind: "anonymous"`。
审计写失败静默忽略，不影响主流程。

## 安全与限制

- 默认只绑回环；没有 TLS、没有 CORS、没有限流、没有 token 轮换。
- 路径按字面判断，**没有 realpath 校验**；软链可能绕过（已知缺口）。
- 没有自动化测试；策略改动需要手工回归，见 [docs/13](../docs/13-开发指南.md#7-测试)。
- 不做输出过滤、不给 shell、不做 `run_code`。

完整说明与威胁模型见 [docs/06-能力网关方案.md](../docs/06-能力网关方案.md)。
