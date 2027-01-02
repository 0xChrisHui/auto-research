// 能力闸门（计划 1.10）：人在状态页点按钮打开，记下谁、什么时候。没有行就是关着。夹具按运行编号各算各的。
import type { Tx } from "../db/types.ts";

export const GATES = ["voyage_training_off", "x_smoke_passed"] as const;
export type GateName = (typeof GATES)[number];

export type Gates = {
  isOpen(gate: GateName): Promise<boolean>;
  open(gate: GateName, by: string): Promise<void>;
};

export function createGates(options: { tx: <T>(work: (tx: Tx) => Promise<T>) => Promise<T>; run: string | null; now: () => Date }): Gates {
  return {
    async isOpen(gate) {
      return options.tx(async (t) => (await t.one<{ open: boolean }>("select open from capability_gates where gate = $1", [gate]))?.open === true);
    },
    async open(gate, by) {
      const at = options.now().toISOString();
      await options.tx((t) =>
        t.exec(
          "insert into capability_gates (gate, open, opened_by, opened_at, updated_at, fixture_run) values ($1, true, $2, $3, $3, $4) " +
            "on conflict ((coalesce(fixture_run, '')), gate) do update set open = true, opened_by = excluded.opened_by, opened_at = excluded.opened_at, updated_at = excluded.updated_at " +
            "where capability_gates.open = false",
          [gate, by, at, options.run],
        ),
      );
    },
  };
}
