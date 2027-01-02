import { checkValues, type EnvValues } from "./check.ts";

/** 启动校验：组合错误（例如非正式环境设 live）直接抛错，不带任何值。 */
export function assertStartupEnv(values: EnvValues = process.env): void {
  const problems = checkValues(values);
  if (problems.length === 0) return;
  const lines = problems.map((p) => `${p.name}：${p.message}。怎么改：${p.fix}`);
  throw new Error(`启动校验没过：\n${lines.join("\n")}`);
}
