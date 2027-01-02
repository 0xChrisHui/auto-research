// 服务器部署件的静态核对：限额、身份、套接字权限、只放行出站；配置样例能被桥读进去。
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseConfig } from "../lib/config.ts";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

describe("部署件", () => {
  it("每个服务单元都设了限额、以专用用户运行、不能监听网络端口", () => {
    const services = [
      ["systemd/auto-research-collector.service", "ar-collector"],
      ["systemd/auto-research-update.service", "ar-collector"],
      ["claude-run/auto-research-claude-run-prod@.service", "ar-claude"],
      ["claude-run/auto-research-claude-run-test@.service", "ar-claude"],
    ] as const;
    for (const [file, user] of services) {
      const unit = read(file);
      for (const line of [`User=${user}`, "NoNewPrivileges=yes", "ProtectSystem=strict", "SocketBindDeny=any", "KillMode=control-group"]) {
        expect(unit, file).toContain(line);
      }
      for (const limit of ["CPUQuota=", "MemoryMax=", "TasksMax="]) expect(unit, file).toMatch(new RegExp(`^${limit}\\S`, "m"));
    }
  });

  it("两个套接字 0660、各自的属组；服务按套接字定入口", () => {
    for (const env of ["prod", "test"]) {
      const socket = read(`claude-run/auto-research-claude-run-${env}.socket`);
      expect(socket).toContain(`ListenStream=/run/auto-research/claude-${env}.sock`);
      expect(socket).toContain(`SocketGroup=ar-claude-${env}`);
      expect(socket).toContain("SocketMode=0660");
      expect(read(`claude-run/auto-research-claude-run-${env}@.service`)).toContain(`bridge.ts --env ${env}`);
    }
    // 只有正式采集器能进正式套接字的组。
    expect(read("systemd/auto-research-collector.service")).toContain("SupplementaryGroups=ar-claude-prod");
    expect(read("systemd/auto-research-update.service")).not.toContain("ar-claude-prod");
  });

  it("配置样例能直接读进去", () => {
    const config = parseConfig(read("claude-run/claude-run.conf.example"));
    expect(config).toMatchObject({ prodDailyCap: 150, tokenIssuedOn: null, sessionsDir: "/etc/auto-research/claude-run.sessions" });
  });
});
