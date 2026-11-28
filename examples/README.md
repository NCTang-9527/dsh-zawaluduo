# 示例文件

> 先看状态，再抄配置。**这里的文件分两类：现在能用的，和规划中的。**

| 文件 | 对应 | 状态 |
|---|---|---|
| `dsh-mcp.patch.yml` | 把 `gateway/mcp.mjs` 挂成 MCP 工具 | ✅ 可用（把路径换成你的仓库位置） |
| `frpc.toml` | 把 `server/server.mjs` 的 8080 映射出去 | ✅ 可用，但窗户**没有鉴权**，见下 |
| `dsh-adapter.patch.yml` | 规划中的 DSH 适配器（侧栏 iframe） | ⬜ 未实现，文件名里已注明 |
| `docker-compose.yml` | 规划中的 `feature-server`（带登录/数据库/留言板） | ⬜ 未实现；镜像不存在，别照抄 |
| `worldhost.toml` | 同一个 feature-server 的配置 | ⬜ 未实现；`server.mjs` **不读**这个文件 |

---

## 现在能用哪两个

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

## 规划中的 feature-server 是什么

`docker-compose.yml` + `worldhost.toml` 描述的是一个**还没有写**的服务：

- 登录（bcrypt + 会话）
- 留言板、点赞、评论
- 数据库（世界内容仍然只读挂载）
- 缩略图、上传限额、限流

设计见 [docs/01-总体设计.md](../docs/01-总体设计.md)；
当前能跑的替代品是零依赖的 [server/server.mjs](../server/server.mjs)，
接口与限制见 [docs/09-服务器版参考.md](../docs/09-服务器版参考.md)。
