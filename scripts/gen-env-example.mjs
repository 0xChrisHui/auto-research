// 从变量清单生成 .env.example：node scripts/gen-env-example.mjs
import { writeFileSync } from "node:fs";
import { renderEnvExample } from "../src/lib/env/manifest.ts";

writeFileSync(new URL("../.env.example", import.meta.url), renderEnvExample());
console.log("已写 .env.example");
