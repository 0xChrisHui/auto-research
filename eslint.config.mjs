import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";
import { plugin as shadcn } from "@shadcn/lint";
import playwright from "eslint-plugin-playwright";

const secretPublicName = "/^NEXT_PUBLIC_.*(KEY|TOKEN|SECRET|PASSWORD|DATABASE)/";

export default defineConfig([
  globalIgnores([
    ".next/**",
    "node_modules/**",
    "local/**",
    "coverage/**",
    "playwright-report/**",
    "test-results/**",
    "next-env.d.ts",
    // 模板自带的脚本和工作流暂存副本，由模板和守卫维护，不在本项目的 lint 范围。
    ".ai/**",
    ".claude/**",
    ".codex/**",
    ".gemini/**",
    ".github/**",
    "stage0/**",
  ]),
  ...nextVitals,
  ...nextTypescript,
  {
    // 行内 eslint-disable 一律失效；改规则只改这个文件（受保护路径）。
    linterOptions: { noInlineConfig: true },
  },
  {
    files: ["**/*.{ts,tsx,mts}"],
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/ban-ts-comment": ["error", { "ts-ignore": true, "ts-expect-error": true, "ts-nocheck": true }],
      "no-restricted-syntax": [
        "error",
        {
          selector: `MemberExpression[object.object.name='process'][object.property.name='env'][property.name=${secretPublicName}]`,
          message: "怎么改：密钥变量不能以 NEXT_PUBLIC_ 开头（会进浏览器包）。改用不带前缀的名字，只在服务端读。",
        },
      ],
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    plugins: { shadcn },
    settings: { shadcn: { note: "设计规则见 DESIGN.md" } },
    rules: {
      "shadcn/no-raw-colors": "error",
      "shadcn/no-arbitrary-values": "error",
      "shadcn/no-inline-styles": "error",
      "shadcn/no-restyle": ["error", { allow: ["layout"] }],
    },
  },
  {
    files: ["e2e/**/*.ts"],
    plugins: { playwright },
    rules: {
      "playwright/no-skipped-test": "error",
      "playwright/no-focused-test": "error",
      "playwright/expect-expect": ["error", { assertFunctionPatterns: ["^expect", "^assert"] }],
    },
  },
  {
    // 交付开关：非地基的锁定用例在板块交付前整组跳过（skipUnlessDelivered）。
    files: ["e2e/support/**/*.ts"],
    rules: { "playwright/no-skipped-test": ["error", { allowConditional: true }] },
  },
]);
