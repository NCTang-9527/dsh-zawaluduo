# WebUI 稳定入口代理（VM）

> **用途：** DSH 每次启动都会更换 `?token=` 登录引导 token；本代理在 VM 上监听固定端口，对浏览器只认一个**固定私钥**，由代理自己读取 DSH 启动日志、抓当前 token、换 `dsh-auth-*` cookie 并反向代理。浏览器重启后仍可用同一个收藏地址。
>
> 实现：`scripts/vm/webui-proxy.mjs`；测试：`tests/webui-proxy.test.mjs`。

## 结构

```text
浏览器 ──固定私钥/代理 cookie──▶ VM :5618 代理 ──自动抓日志 token + dsh-auth cookie──▶ DSH :5617
                                                     └─ HTTP / SSE / WebSocket 原样转发
```

- 外部入口：`http://192.168.116.129:5618/`
- 私钥：首次打开 `http://192.168.116.129:5618/?key=<固定私钥>`；代理校验后种下自己的 `zw_proxy_auth`（HttpOnly、一年）并 302 回 `/`。
- 之后浏览器只需访问/收藏 `http://192.168.116.129:5618/`；DSH 重启换 token 时，代理读取日志发现 token 变化会自动重新登录，用户无需换链接。
- 代理不透传自己的 cookie 给 DSH；发往上游的 Cookie 只含 DSH 的 `dsh-auth-*`。Host/Origin/Referer 改写成上游地址。
- 上游 401 时（如 DSH 密钥轮换）GET/HEAD 与 WebSocket 会强制刷新登录并重试一次。

## VM 配置

配置文件默认 `~/.config/zawaluduo-webui-proxy.json`，权限 600，**不进仓库**：

```json
{
  "listenHost": "0.0.0.0",
  "listenPort": 5618,
  "upstream": "http://192.168.116.129:5617",
  "logPath": "/home/nctang/logs/dsh-web.log",
  "key": "<随机固定私钥，至少24字符>"
}
```

私钥可用 Node 生成：`node -e "console.log('zwp_'+require('crypto').randomBytes(32).toString('base64url'))"`。不要把真实私钥写进 README、日志或 Git。

### systemd 用户服务（已安装）

`~/.config/systemd/user/zawaluduo-webui-proxy.service`：

```ini
[Unit]
Description=ZAWALUDUO stable WebUI proxy (fixed private key, auto-refresh DSH token)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=/home/nctang/node/bin/node /home/nctang/dsh-zawaluduo/scripts/vm/webui-proxy.mjs
Restart=always
RestartSec=3
Environment=ZAWALUDUO_WEBUI_PROXY_CONFIG=/home/nctang/.config/zawaluduo-webui-proxy.json

[Install]
WantedBy=default.target
```

已执行 `systemctl --user enable --now zawaluduo-webui-proxy.service` 与 `loginctl enable-linger nctang`，VM 重启后用户服务可自启。若 DSH 本体没有运行，代理会回 `502 DSH_UNAVAILABLE`；需要按 `scripts/vm/restart.sh` 或后续开机自启方案拉起 DSH。

## 验证

- 无 key/cookie：`GET http://192.168.116.129:5618/` → **401**。
- `GET /?key=<私钥>` → **302** 到 `/`，`Set-Cookie: zw_proxy_auth=…; HttpOnly`。
- 带代理 cookie 请求 `/` → **200**，HTML 含 `dsh-zawaluduo-console/client.js`，静态 JS 资源 200。
- 实际重启 VM 上 DSH 后，上游 token 已更换；用同一个固定私钥入口/cookie 再次请求仍 **200**，证明代理自动重登成功。
- 真机浏览器（ego lite）通过 `:5618` 打开并点击 **THE WORLD**，看到默认世界、成员与各卡片。

## 安全边界

- 仅适合可信局域网；HTTP 明文，不要把 5618 直接映射到公网。需要公网时请在代理前加 HTTPS/隧道与额外访问控制。
- 固定私钥是长期凭证，泄露后应改配置文件里的 `key` 并 `systemctl --user restart zawaluduo-webui-proxy.service`；已有 `zw_proxy_auth` cookie 由旧 key 派生，会同时失效。
- 代理只读 DSH 启动日志和转发请求，不修改世界数据，也不绕过 DSH 自身鉴权：它用当前进程随机 token 正常登录 DSH。
