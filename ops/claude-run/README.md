# 调用桥（订阅通道，计划 1.17、CR-002）

后台批量整理经这里调用服务器上的官方 Claude Code。桥以单独的系统用户 `ar-claude` 运行，
采集器和开发会话只能经两个本机套接字请它干活，读不到订阅凭证。

- `/run/auto-research/claude-prod.sock`（属组 `ar-claude-prod`，组里只有正式采集器用户）
- `/run/auto-research/claude-test.sock`（属组 `ar-claude-test`，组里只有开发用户）；只在开着场次时服务

## 安装（D1）

```sh
sudo useradd --create-home --shell /bin/bash ar-claude      # 不给 sudo，不进 docker 组
sudo chmod 700 /home/ar-claude
sudo groupadd --force ar-claude-prod
sudo groupadd --force ar-claude-test
sudo usermod -aG ar-claude-test <开发用户>
sudo -u ar-claude mkdir -p /home/ar-claude/state /home/ar-claude/work /home/ar-claude/.claude-run /home/ar-claude/.config/ar-claude
```

1. **装固定版本的 Claude Code**（以 `ar-claude` 身份，用官方安装方式指定版本），关掉自动更新；
   把版本号记进下面配置的 `PINNED_VERSION`。
2. **放凭证**：`/home/ar-claude/.config/ar-claude/oauth.env`，权限 600，只有一行 `CLAUDE_CODE_OAUTH_TOKEN=…`
   （用 `claude setup-token` 生成）。这个文件里不要放别的变量；有 `ANTHROPIC_API_KEY` 一类的变量时桥拒绝启动（CC-01）。
3. **装桥和配置**（从一份可信的仓库副本）：

```sh
sudo mkdir -p /opt/auto-research-claude-run /etc/auto-research/claude-run.sessions
sudo cp -r ops/claude-run/bridge.ts ops/claude-run/window.ts ops/claude-run/window ops/claude-run/lib ops/claude-run/routes.json ops/claude-run/package.json /opt/auto-research-claude-run/
sudo chown -R root:root /opt/auto-research-claude-run
sudo cp ops/claude-run/claude-run.conf.example /etc/auto-research/claude-run.conf   # 然后改里面的值
sudo cp ops/claude-run/auto-research-claude-run-*.socket ops/claude-run/auto-research-claude-run-*@.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now auto-research-claude-run-prod.socket auto-research-claude-run-test.socket
```

4. **核对**：`sudo bash ops/systemd/check-isolation.sh`。不占调用次数的读回：以开发用户身份在测试场次开着时发
   `{"op":"verify"}`，应回认证方式和版本核对通过。

## 打开测试窗口（场次）

测试入口只在场次开着、且在夜间窗口之外时服务；次数在启动命令行之前扣，用完或到点就拒绝。

```sh
sudo /opt/auto-research-claude-run/window open --name E3-1 --commit <受测提交号> --hours 2 --calls 3
sudo /opt/auto-research-claude-run/window list
sudo /opt/auto-research-claude-run/window close E3-1
```

G2 的正式探针开在正式入口：`window open --entry prod --name G2-1 --commit <提交号> --hours 0.5 --calls 1`。

## 换凭证

1. `claude setup-token` 生成新凭证，替换 `oauth.env` 里那一行（这份和本人别处复用的凭证要一起换，CR-003）。
2. 把配置里的 `TOKEN_ISSUED_ON` 改成今天。
3. 在工作台"运行状态"页点"恢复订阅通道"：下一轮核对通过后恢复。

## 换版本

先开一个测试场次，装新版本，重做 CC 各行的低成本核对和一次最小调用；通过后改 `PINNED_VERSION`，
复制新桥文件到 `/opt/auto-research-claude-run/`。版本对不上时订阅通道会停下并提醒（CC-16）。

## 回退和停用

- 回退桥：用旧提交的 `ops/claude-run/` 重做上面第 3 步；回退命令行：装回旧版本并改 `PINNED_VERSION`。
- 停掉订阅通道：`sudo systemctl disable --now auto-research-claude-run-prod.socket auto-research-claude-run-test.socket`。
  停掉后整理任务排队，不自动改走 API。
- 状态文件：`/home/ar-claude/state/quota.json`（当天次数、场次、到上限状态），不含任何凭证。
