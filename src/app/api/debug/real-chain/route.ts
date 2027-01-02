// GET /api/debug/real-chain（附录 B.2、计划“最小真实链路”）：只在开了开关的预览上响应，只认 x-real-chain-token。
// ?op=revision 报受测版本；?op=lookup&kind=&id= 查业务记录；?op=echo 回显来源判断。
import { z } from "zod";
import { echoRequest, LOOKUP_KINDS, lookupRecord, realChainEnabled } from "@/features/foundation/real-chain";
import { serverDb } from "@/lib/db/server";
import { tokenMatches } from "@/lib/fixtures/gate";
import { databaseNotice } from "@/lib/http";

export const dynamic = "force-dynamic";

const Lookup = z.strictObject({ kind: z.enum(LOOKUP_KINDS), id: z.string().regex(/^[A-Za-z0-9._:-]{1,80}$/) });

const badRequest = () => Response.json({ error: "bad_request" }, { status: 400 });

export const GET = databaseNotice(async (request: Request): Promise<Response> => {
  if (!realChainEnabled(process.env)) return new Response(null, { status: 404 });
  if (!tokenMatches(request.headers.get("x-real-chain-token"), process.env.REAL_CHAIN_TOKEN)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const params = new URL(request.url).searchParams;
  switch (params.get("op")) {
    case "revision":
      return Response.json({ revision: process.env.VERCEL_GIT_COMMIT_SHA ?? "" });
    case "echo":
      return Response.json(echoRequest(request));
    case "lookup": {
      const query = Lookup.safeParse({ kind: params.get("kind"), id: params.get("id") });
      return query.success ? Response.json(await lookupRecord(serverDb(), query.data.kind, query.data.id)) : badRequest();
    }
    default:
      return badRequest();
  }
});
