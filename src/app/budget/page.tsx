import type { Metadata } from "next";
import { Table, TableBody, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireMaintainerPage } from "@/lib/auth/guard";

export const metadata: Metadata = { title: "预算" };

export default async function BudgetPage() {
  await requireMaintainerPage();
  return (
    <>
      <h1 className="font-heading text-2xl font-semibold">预算</h1>
      <Table aria-label="本月预算">
        <TableHeader>
          <TableRow>
            <TableHead>项目</TableHead>
            <TableHead>金额</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody />
      </Table>
    </>
  );
}
