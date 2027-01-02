# 服务器上的安装步骤（地基合并后，D1）

这台服务器上要有：Node 24（`/usr/bin/node`）、`corepack`、`git`、`systemd` 249 以上。命令里的 `ar-collector` 是正式采集器的系统用户。
调用桥另见 `ops/claude-run/README.md`；两边都装好、`check-isolation.sh` 全部 PASS 之后才启用定时器（RK-007）。

## 1. 建用户

```sh
sudo useradd --create-home --shell /bin/bash ar-collector
sudo chmod 700 /home/ar-collector
sudo groupadd --force ar-claude-prod
sudo usermod -aG ar-claude-prod ar-collector   # 这个组里只放采集器用户
```

采集器用户不给 sudo，不进 docker 组。

## 2. 环境文件

`/home/ar-collector/.config/auto-research/collector.env`，属主 `ar-collector`、权限 600。
要填哪些变量看 `.env.example` 里目标含"collector"的项；至少有：

- `WORKER_DATABASE_URL`（正式库 `prod_worker`，带 `sslmode=verify-full`）、`MAINTAINER_USER_ID`、`ALERT_RECIPIENTS`
- `ADAPTER_MODE=live`、`CLAUDE_BACKEND=subscription`（后一项在 G2 正式探针通过后才写）
- `AR_REPO_URL`（仓库的 HTTPS 地址）

不要放 `CLAUDE_CODE_OAUTH_TOKEN`。检查：`node scripts/check-stage0.mjs --env-file <这个文件>`。

## 3. 第一个版本

正式库先跑完迁移。然后以 `ar-collector` 身份，从一份可信的仓库副本执行（`<提交号>` 是 `main` 上要上线的那个）：

```sh
set -a; . ~/.config/auto-research/collector.env; set +a
export AR_ENV=production
sh ops/systemd/prepare-release.sh <提交号>
sh ops/systemd/switch-release.sh <提交号>      # 需要的表列都在、冒烟通过才会把 ~/current 指过去
```

## 4. 装单元和日志、数据上限

```sh
sudo cp ops/systemd/auto-research-*.service ops/systemd/auto-research-*.timer /etc/systemd/system/
sudo mkdir -p /etc/systemd/journald.conf.d
printf '[Journal]\nSystemMaxUse=500M\n' | sudo tee /etc/systemd/journald.conf.d/size.conf
sudo systemctl restart systemd-journald
sudo systemctl daemon-reload
sudo mkdir -p /home/ar-collector/state && sudo chown ar-collector: /home/ar-collector/state
```

数据目录要有大小上限，二选一：把 `/home/ar-collector` 单独挂载（固定大小的卷）；或在它所在的文件系统开用户配额并
`sudo setquota -u ar-collector 18G 20G 0 0 <挂载点>`（数值按磁盘大小定）。

## 5. 隔离检查，通过后启用

```sh
sudo bash ops/systemd/check-isolation.sh       # 每一项都要 PASS
sudo systemctl enable --now auto-research-collector.timer auto-research-update.timer
```

首次正式上线（G2）时，定时器在调用桥正式探针通过后才启用（计划 1.16、1.17 节）。

## 日常

- 看最近一轮：`journalctl -u auto-research-collector -n 50`
- 当前版本：`cat /home/ar-collector/state/release.json`；切换记录在工作台"运行状态"页。
- 数据库连不上时的去重状态：`/home/ar-collector/state/collector-status.json`（连上后自动删除）。

## 回退和停用

```sh
# 回退到一个还保留着的版本（最近 3 个），以 ar-collector 身份、带上环境文件
sh ~/current/ops/systemd/switch-release.sh --rollback <提交号>
# 停掉
sudo systemctl disable --now auto-research-collector.timer auto-research-update.timer
```

回退只换代码；迁移按"先加后删"写，旧代码能跑在新表结构上。回退后更新定时器会再切回 `main` 的最新提交，
要停在旧版本就先停用更新定时器。

## E3 演练

`sudo bash ops/systemd/drill-limits.sh`：故意吃满内存上限和 CPU 限额，两项都要 PASS。
