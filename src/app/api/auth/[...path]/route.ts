// Neon Auth 的处理入口固定在 /api/auth/*（计划 1.13）。模拟登录的部署上这里是 404。
import { authAdapter } from "@/lib/auth/config";
import { neonAuth } from "@/lib/auth/neon";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ path: string[] }> };
type Method = "GET" | "POST" | "PUT" | "DELETE" | "PATCH";

function handle(method: Method) {
  return async (request: Request, context: Context): Promise<Response> => {
    const auth = authAdapter(process.env) === "neon" ? neonAuth() : null;
    if (!auth) return new Response(null, { status: 404 });
    return auth.handler()[method](request, context);
  };
}

export const GET = handle("GET");
export const POST = handle("POST");
export const PUT = handle("PUT");
export const DELETE = handle("DELETE");
export const PATCH = handle("PATCH");
