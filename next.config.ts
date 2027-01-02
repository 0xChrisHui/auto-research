import type { NextConfig } from "next";
import { assertStartupEnv } from "./src/lib/env/startup";

// next dev / build / start 时先做启动校验（计划 1.10：非正式环境设 live 直接报错）。
assertStartupEnv(process.env);

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // jsdom 读自己目录里的资源文件，pg 带原生可选依赖，都不打进服务端包。
  serverExternalPackages: ["jsdom", "pg"],
  // 入场码只在地址里用一次：开发服务器不打印带它的请求，页面不缓存、不带来源（计划 3.5）。
  logging: { incomingRequests: { ignore: [/[?&]ticket=/] } },
  headers: async () => [
    {
      source: "/login",
      has: [{ type: "query", key: "ticket" }],
      headers: [
        { key: "Cache-Control", value: "no-store" },
        { key: "Referrer-Policy", value: "no-referrer" },
      ],
    },
  ],
  experimental: {
    // 403、401 页面用 forbidden()、unauthorized()。
    authInterrupts: true,
    // 不让框架在开发时往 AGENTS.md 写升级提醒：升级公共依赖归地基。
    agentUpgrade: false,
  },
};

export default nextConfig;
