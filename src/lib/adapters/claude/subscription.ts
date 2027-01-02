// 订阅通道：经 Unix 套接字问调用桥（ops/claude-run/）。应用和夹具都不直接起 claude 命令行。
import { createConnection } from "node:net";
import type {
  BridgeRequest,
  BridgeResponse,
  RunRequest,
  RunResponse,
} from "../../../../ops/claude-run/lib/protocol.ts";
import type { BridgeStep } from "../../fixtures/mock-scripts.ts";
import type { EnvLike } from "../../runtime/environment.ts";
import type { MockStore } from "../mock/store.ts";
import { mockResult } from "./mock.ts";
import type { ClaudeScript } from "../../fixtures/mock-scripts.ts";
import type { ClaudeRequest } from "./types.ts";

export type { BridgeRequest, BridgeResponse, RunRequest, RunResponse };

export class BridgeUnavailable extends Error {}

export type Bridge = {
  run(request: RunRequest, context: ClaudeRequest): Promise<RunResponse>;
  ask(request: Extract<BridgeRequest, { op: "status" | "verify" }>): Promise<BridgeResponse>;
};

export const bridgeSocket = (env: EnvLike): string =>
  env.AR_ENV === "production" ? "/run/auto-research/claude-prod.sock" : "/run/auto-research/claude-test.sock";

function exchange(path: string, line: string, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ path });
    let buffer = "";
    let connected = false;
    const timer = setTimeout(() => socket.destroy(new Error("timeout")), timeoutMs);
    socket.setEncoding("utf8");
    socket.on("connect", () => {
      connected = true;
      socket.write(`${line}\n`);
    });
    socket.on("data", (chunk: string) => {
      buffer += chunk;
    });
    socket.on("error", (error) => {
      clearTimeout(timer);
      // 没连上：请求肯定没发出去。连上以后出错：结果不明。
      reject(connected ? error : new BridgeUnavailable("调用桥连不上"));
    });
    socket.on("end", () => {
      clearTimeout(timer);
      resolve(buffer);
    });
  });
}

export function socketBridge(path: string): Bridge {
  const call = async (request: BridgeRequest, timeoutMs: number) =>
    JSON.parse((await exchange(path, JSON.stringify(request), timeoutMs)).split("\n")[0] ?? "") as BridgeResponse;
  return {
    async run(request) {
      const base = { op: "run" as const, taskId: request.taskId, attempt: request.attempt, ok: false };
      let response: BridgeResponse;
      try {
        response = await call({ op: "run", ...request }, (request.timeoutMs ?? 600_000) + 30_000);
      } catch (error) {
        if (error instanceof BridgeUnavailable) throw error;
        return { ...base, errorKind: "timeout" };
      }
      if (response.op === "run") return response;
      return { ...base, errorKind: response.op === "error" ? response.errorKind : "other" };
    },
    ask: (request) => call(request, 60_000),
  };
}

type FakeBridgeState = { steps: BridgeStep[]; next: number };

/** 夹具的模拟桥：按种入的步骤依次返回；成功时输出取 mocks.claude 的脚本。 */
export function fakeBridge(options: {
  scripts: Record<string, ClaudeScript> | undefined;
  store: MockStore;
  now: () => Date;
  /** 取下一步（原子地前移），没有就返回 null（按成功算）。 */
  takeStep: () => Promise<BridgeStep | null>;
  advanceClock: (seconds: number) => Promise<void>;
}): Bridge {
  return {
    async run(request, context) {
      await options.store.record("call", {
        service: "claude",
        operation: "bridge.run",
        backend: "subscription",
        route: request.route,
        model: request.model,
      });
      const step = await options.takeStep();
      if (step?.advanceClockSeconds) await options.advanceClock(step.advanceClockSeconds);
      const base = { op: "run" as const, taskId: request.taskId, attempt: request.attempt };
      if (step?.error) {
        const nextEligibleAt =
          step.nextEligibleInSeconds === undefined
            ? undefined
            : new Date(options.now().getTime() + step.nextEligibleInSeconds * 1000).toISOString();
        return { ...base, ok: false, errorKind: step.error, ...(nextEligibleAt ? { nextEligibleAt } : {}) };
      }
      const result = await mockResult(options.scripts, options.store, context);
      if (!result.ok) {
        const errorKind = result.errorKind === "timeout" ? "timeout" : result.errorKind === "errored" ? "other" : "invalid_output";
        return { ...base, ok: false, errorKind };
      }
      return {
        ...base,
        ok: true,
        structuredOutput: result.output,
        costMicroUsdEstimate: 12_300,
        usage: result.usage,
        cliVersion: "mock",
      };
    },
    async ask(request) {
      if (request.op === "verify") return { op: "verify", ok: true, reason: null, cliVersion: "mock" };
      return { op: "error", ok: false, errorKind: "other", detail: "mock_has_no_status" };
    },
  };
}

export type { FakeBridgeState };
