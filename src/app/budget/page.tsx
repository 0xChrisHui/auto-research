// 预算页（计划 1.8）。金额按微美元记账，显示向上取整到美分。
import type { Metadata } from "next";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { loadBudget } from "@/features/foundation/budget-view";
import { requireMaintainerPage } from "@/lib/auth/guard";
import { formatUsd } from "@/lib/format";

export const metadata: Metadata = { title: "预算" };
export const dynamic = "force-dynamic";

const money = (micro: number | null) => (micro === null ? "未知" : formatUsd(micro));

export default async function BudgetPage() {
  const me = await requireMaintainerPage();
  const budget = await loadBudget(me.run);
  return (
    <>
      <h1 className="font-heading text-2xl font-semibold">预算</h1>
      <p className="text-sm text-muted-foreground">
        计费周期 {budget.period}，自然月 {budget.month}（UTC）。到 80% 提醒，到 100% 只停受影响的服务。
      </p>
      <Table aria-label="本月预算">
        <TableHeader>
          <TableRow>
            <TableHead>项目</TableHead>
            <TableHead>已用</TableHead>
            <TableHead>上限</TableHead>
            <TableHead>说明</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {budget.rows.map((row) => (
            <TableRow key={row.key}>
              <TableCell>{row.label}</TableCell>
              <TableCell>{row.key === "vercel" ? "—" : money(row.usedMicro)}</TableCell>
              <TableCell>{row.limitMicro === null ? "—" : formatUsd(row.limitMicro)}</TableCell>
              <TableCell>
                <span className="text-muted-foreground">{row.note}</span>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}
