import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      // Next 的 "server-only" 在普通 Node 里直接抛错，测试里换成空模块。
      "server-only": at("./src/lib/testing/server-only.ts"),
      "@": at("./src"),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.{ts,tsx}", "scripts/**/*.test.ts", "ops/**/*.test.ts", "e2e/support/**/*.test.ts"],
    exclude: ["node_modules/**", "local/**", "e2e/acceptance/**", "e2e/features/**"],
    setupFiles: ["./vitest.setup.ts"],
    testTimeout: 20000,
    // 进程内 Postgres 建库要几秒，几个测试文件并行时更慢。
    hookTimeout: 60000,
  },
});
