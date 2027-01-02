// 预算闸的公共入口（W-07、计划第 5 节）。业务代码经 context.budget 预留和结算，类型和函数从这里取。
import type { Budget, ReserveInput } from "./gate.ts";

export { createBudget, type Budget, type BudgetUsage, type Line, type Purpose, type RefusalReason, type Reservation, type ReserveInput } from "./gate.ts";

export const reserve = (budget: Budget, input: ReserveInput) => budget.reserve(input);

export const settle = (budget: Budget, id: string, actualMicro: number | null, note?: string) => budget.settle(id, actualMicro, note);
