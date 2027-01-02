// POST /status/claude-sub/resume（计划 1.17）：网页只写一条恢复请求，采集器下一轮向调用桥核对后才放开。
import { maintainerForRoute } from "@/lib/auth/guard";
import { originRefused, sameOrigin } from "@/lib/auth/origin";
import { serverDb } from "@/lib/db/server";
import { databaseNotice } from "@/lib/http";

export const POST = databaseNotice(async (request: Request): Promise<Response> => {
  const me = await maintainerForRoute();
  if (me instanceof Response) return me;
  if (!sameOrigin(request)) return originRefused();
  const created = await serverDb().tx(me.run, async (t) => {
    // 连点两下、两个页面同时点，都只有一条待处理的请求。
    await t.query("select pg_advisory_xact_lock(hashtextextended('claude-sub-resume:' || coalesce($1, ''), 0))", [me.run]);
    if (await t.one("select 1 from claude_sub_resume_requests where status = 'pending' limit 1")) return false;
    const state = await t.one<{ state: string }>("select state from claude_sub_status order by updated_at desc limit 1");
    if (!state || state.state === "ok") return false;
    await t.insert("claude_sub_resume_requests", { stop_reason: state.state, requested_by: me.userId, fixture_run: me.run });
    return true;
  });
  return Response.json({ created, message: created ? "已提交，等采集器下一轮核对" : "已经提交过，或者通道没有停" });
});
