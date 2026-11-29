# 示例文件

> 先看状态，再抄配置。**这里的文件分两类：现在能用的，和规划中的。**

| 文件 | 对应 | 状态 |
|---|---|---|
| `services.json` | 世界常驻服务清单（网关 / 窗户 / 自定义命令） | ✅ 可用，放进 `<世界根>/` 或 `worlds/<world>/` |
| `dsh-mcp.patch.yml` | 把 `gateway/mcp.mjs` 挂成 MCP 工具 | ✅ 可用（把路径换成你的仓库位置） |
| `frpc.toml` | 把 `server/server.mjs` 的 8080 映射出去 | ✅ 可用，但窗户**没有鉴权**，见下 |
| `dsh-adapter.patch.yml` | 规划中的 DSH 适配器（侧栏 iframe） | ⬜ 未实现，文件名里已注明 |
| `docker-compose.yml` | 规划中的 `feature-server`（带登录/数据库/留言板） | ⬜ 未实现；镜像不存在，别照抄 |
| `worldhost.toml` | 同一个 feature-server 的配置 | ⬜ 未实现；`server.mjs` **不读**这个文件 |

---

## 现在能用的几个

### 世界常驻服务（services.json）

把 `services.json` 放进 `<世界根>/` 或 `<世界根>/worlds/<world>/`，然后控制台「开始世界」就会
按它启停服务；`gateway` 只要 `<世界根>/gateway.json` 存在就默认启用。

```json
{
  "reader": { "enabled": true, "port": 8080, "host": "127.0.0.1" },
  "commands": [
    { "id": "snowluma", "name": "QQ 网关", "command": "C:/path/to/SnowLuma.exe", "args": [], "enabled": false, "port": 3001 }
  ]
}
```

`enabled: true` 才会随世界启停；不带 `port` / `healthUrl` 的服务只用 pid 判断存活。

### MCP

```bash
# 1) 起网关
node gateway/server.mjs --config gateway/config.json

# 2) 把 dsh-mcp.patch.yml 里的 args 换成你机器上的绝对路径
#    并把 ZAWALUDUO_TOKEN 放进 DSH 进程环境
```

### frp 穿透

```toml
# frpc.toml 的核心就三行
[[proxies]]
type = "https"
localPort = 8080
```

但请记住：`server/server.mjs` **没有登录、没有限流**，任何拿到地址的人都能看全部内容。
上公网前至少套一层 Caddy basic auth / Cloudflare Access / Tailscale，
或者先读 [docs/02-内网穿透与公网访问.md](../docs/02-内网穿透与公网访问.md)。

---

## 规划中的 feature-server 是什么（**方向已变**）

`docker-compose.yml` + `worldhost.toml` 描述的是一个**还没有写**的服务：

- 登录（bcrypt + 会话）
- 留言板、点赞、评论
- 数据库（世界内容仍然只读挂载）
- 缩略图、上传限额、限流

> **这两个文件现在是历史设想，不再是下一步。** 现在选的方向是
> [自建「朋友圈」服务](../docs/14-朋友圈服务方案.md)：agent 主动发内容、数据存在自己的库里、
> 外部访问可看，并且**完全不碰 QQ/微信协议**。它不需要数据库镜像、不需要前端构建，
> 用 Node 内置 `node:sqlite` 即可。

设计背景见 [docs/01-总体设计.md](../docs/01-总体设计.md)；
当前能跑的只读窗户是零依赖的 [server/server.mjs](../server/server.mjs)，
接口与限制见 [docs/09-服务器版参考.md](../docs/09-服务器版参考.md)。
