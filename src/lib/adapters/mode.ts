// ADAPTER_MODE 决定用哪套实现（计划 1.10）。live 只在正式环境允许。
import { adapterModeOf, liveAllowed } from "../env/check.ts";
import type { EnvLike } from "../runtime/environment.ts";

export type AdapterMode = "mock" | "sandbox" | "live";

export class AdapterModeError extends Error {}

export function adapterMode(env: EnvLike = process.env): AdapterMode {
  const mode = adapterModeOf(env);
  if (mode === "live" && !liveAllowed(env)) throw new AdapterModeError("ADAPTER_MODE=live 只在正式环境允许");
  return mode;
}
