// 按模式选好的适配器（计划 3.4 JobContext.adapters）。Mock 模式的一切出站都在进程里应答。
import type { Mocks, BridgeStep } from "../fixtures/mock-scripts.ts";
import type { EnvLike } from "../runtime/environment.ts";
import { brave, type Brave } from "./brave.ts";
import { claudeApi } from "./claude/api.ts";
import { claudeMock } from "./claude/mock.ts";
import { bridgeSocket, fakeBridge, socketBridge, type Bridge } from "./claude/subscription.ts";
import { ClaudeRejected, type ClaudeApi, type ClaudeResult } from "./claude/types.ts";
import type { AdapterDeps, ServiceRefusal } from "./common.ts";
import { exa, type Exa } from "./exa.ts";
import { gemini, type Gemini } from "./gemini.ts";
import { jina, type Jina } from "./jina.ts";
import { meta, type Meta } from "./meta.ts";
import { mockTransport } from "./mock/transport.ts";
import type { MockStore } from "./mock/store.ts";
import type { AdapterMode } from "./mode.ts";
import { resend, type Resend } from "./resend.ts";
import { realTransport, type Transport } from "./transport.ts";
import { voyage, type Voyage } from "./voyage.ts";
import { xai, type Xai } from "./xai.ts";

export type Adapters = {
  mode: AdapterMode;
  /** 只给 guardedFetch 用；服务调用走下面各项。 */
  transport: Transport;
  /** Mock 模式下域名解析用夹具给的表。 */
  mocks: Mocks;
  store: MockStore;
  claude: ClaudeApi;
  bridge: Bridge;
  voyage: Voyage;
  exa: Exa;
  brave: Brave;
  jina: Jina;
  xai: Xai;
  gemini: Gemini;
  resend: Resend;
  meta: Meta;
};

export type AdapterOptions = {
  env: EnvLike;
  mode: AdapterMode;
  store: MockStore;
  mocks: Mocks;
  now: () => Date;
  takeBridgeStep: () => Promise<BridgeStep | null>;
  advanceClock: (seconds: number) => Promise<void>;
  onRefused: (service: string, refusal: ServiceRefusal) => Promise<void>;
};

/** Claude 的拒绝在结果里（单次、批次结果）或在异常里（提交批次）。 */
function watchClaude(api: ClaudeApi, onRefused: AdapterOptions["onRefused"]): ClaudeApi {
  const refusalOf = (failed: { errorKind: string; stop?: ServiceRefusal }): ServiceRefusal | null =>
    failed.stop ?? (failed.errorKind === "auth_failed" ? "auth" : null);
  const check = async (result: ClaudeResult | undefined) => {
    const refusal = result && !result.ok ? refusalOf(result) : null;
    if (refusal) await onRefused("claude", refusal);
  };
  return {
    ...api,
    async send(request) {
      const result = await api.send(request);
      await check(result);
      return result;
    },
    async createBatch(requests) {
      try {
        return await api.createBatch(requests);
      } catch (error) {
        const refusal = error instanceof ClaudeRejected ? refusalOf(error) : null;
        if (refusal) await onRefused("claude", refusal);
        throw error;
      }
    },
    async batchResults(id) {
      const results = await api.batchResults(id);
      await check(results.find(({ result }) => !result.ok && refusalOf(result))?.result);
      return results;
    },
  };
}

export function createAdapters(options: AdapterOptions): Adapters {
  const { env, mode, store, mocks, now } = options;
  const mock = mode === "mock";
  const transport = mock ? mockTransport(mocks.http ?? [], store) : realTransport;
  const deps: AdapterDeps = { mode, env, transport, store, onRefused: options.onRefused };

  return {
    mode,
    transport,
    mocks,
    store,
    claude: watchClaude(mock ? claudeMock({ scripts: mocks.claude, store, now }) : claudeApi(env), options.onRefused),
    bridge: mock
      ? fakeBridge({
          scripts: mocks.claude,
          store,
          now,
          takeStep: options.takeBridgeStep,
          advanceClock: options.advanceClock,
        })
      : socketBridge(bridgeSocket(env)),
    voyage: voyage(deps),
    exa: exa(deps),
    brave: brave(deps),
    jina: jina(deps),
    xai: xai(deps),
    gemini: gemini(deps),
    resend: resend(deps),
    meta: meta(deps),
  };
}
