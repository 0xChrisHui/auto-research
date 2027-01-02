import { expect, test as base } from "@playwright/test";
import { createFx, runId, type Fx } from "./fixtures";

export { expect };
export { skipUnlessDelivered } from "./delivered";

type Fixtures = {
  // 页面里未捕获的错误，公共断言用。
  pageErrors: string[];
  // 开一个独立的夹具运行（同一条用例里要两个互不相干的运行时用）。
  newRun: (label: string, existingRun?: string) => Fx;
  // 本条用例的默认运行。
  fx: Fx;
};

export const test = base.extend<Fixtures>({
  pageErrors: async ({ page }, provide) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await provide(errors);
  },
  newRun: async ({ request, page }, provide, testInfo) => {
    const made: Fx[] = [];
    await provide((label, existingRun) => {
      const fx = createFx(request, page, existingRun ?? runId(testInfo, label));
      made.push(fx);
      return fx;
    });
    // 不论成功失败都清理自己开的运行。
    for (const fx of made) {
      if (fx.used) await fx.cleanup();
    }
  },
  fx: async ({ newRun }, provide) => {
    await provide(newRun("a"));
  },
});
