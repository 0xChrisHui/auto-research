import { choose, entry } from "../support/actions";
import { item, unique } from "../support/data";
import { enterWithTicket, issueTicket } from "../support/manual";
import { pnpm, startMcp } from "../support/process";
import { expect, skipUnlessDelivered, test } from "../support/test";
import { label, main, ui } from "../support/ui";

// access 板块锁定用例。约定：
// - 设置页 /settings → 令牌页 /settings/tokens；完整令牌形如 ar_ 加至少 32 个 base64url 字符。
// - /api/v1 出错时响应体正好是 { error: 代码 }；投喂 POST /api/v1/ingest { kind, text|url } 返回 202。
// - MCP 工具的 structuredContent 用计划 3.4 节的 search、ask 形状。
skipUnlessDelivered("access");

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

test("access:token-create-revoke 页面生成只读令牌，按运行限域，吊销后失效", async ({ page, request, newRun }) => {
  const ticket = await issueTicket(request);
  const mine = newRun("manual", ticket.run);
  const other = newRun("other");
  const title = unique("同名示例");
  const own = item(title, { state: "stored" });
  await mine.seed({ rows: { items: [own] } });
  await other.seed({ rows: { items: [item(title, { state: "stored" })] } });
  await mine.runJobIfRegistered("library.index");
  await other.runJobIfRegistered("library.index");

  await enterWithTicket(page, ticket.url);
  await page.goto("/settings");
  await ui(page, "settings.menu.tokens").click();
  await ui(page, "tokens.list.create").click();
  await ui(page, "tokens.form.name").fill("示例令牌");
  await choose(page, page, "tokens.form.scope", label("tokens.form.scopeRead"));
  await ui(page, "tokens.form.confirm").click();
  await expect(ui(page, "tokens.form.once")).toBeVisible();
  const token = ((await main(page).textContent()) ?? "").match(/ar_[A-Za-z0-9_-]{32,}/)?.[0];
  expect(token).toBeDefined();
  await page.reload();
  await expect(main(page)).toContainText(token!.slice(0, 8));
  await expect(main(page)).not.toContainText(token!);

  const search = () => request.get("/api/v1/search", { params: { q: title }, headers: bearer(token!) });
  const found = await search();
  expect(found.status()).toBe(200);
  const body = (await found.json()) as { results: { itemId: string }[] };
  expect(body.results.map((row) => row.itemId)).toEqual([own.id]);

  await ui(entry(main(page), token!.slice(0, 8)), "tokens.list.revoke").click();
  await expect.poll(async () => (await search()).status()).toBe(401);
  expect(await (await search()).json()).toEqual({ error: "token_revoked" });
});

test("access:api-no-token 没有有效令牌一律 401", async ({ page, request, fx }) => {
  const missing = await request.get("/api/v1/search?q=x");
  expect(missing.status()).toBe(401);
  expect(await missing.json()).toEqual({ error: "missing_token" });
  const invalid = await request.get("/api/v1/search?q=x", { headers: bearer("ar_does-not-exist") });
  expect(invalid.status()).toBe(401);
  expect(await invalid.json()).toEqual({ error: "invalid_token" });
  await fx.login();
  const cookieOnly = await page.request.get("/api/v1/search?q=x");
  expect(cookieOnly.status()).toBe(401);
});

test("access:scope-enforced 投喂令牌只能投喂", async ({ request, fx }) => {
  const headers = bearer(await fx.token("ingest"));
  const denied = await request.post("/api/v1/ask", { headers, data: { question: "示例问题" } });
  expect(denied.status()).toBe(403);
  expect(await denied.json()).toEqual({ error: "insufficient_scope" });
  const before = (await fx.rows("fetch_requests")).length;
  const accepted = await request.post("/api/v1/ingest", { headers, data: { kind: "text", text: unique("投喂") } });
  expect(accepted.status()).toBe(202);
  expect(await fx.rows("fetch_requests")).toHaveLength(before + 1);
});

test("access:mcp-ask MCP 提问带出处", async ({ baseURL, fx }) => {
  const token = await fx.token("read");
  const source = item(unique("示例问题资料"), { state: "stored" });
  await fx.seed({
    rows: { items: [source] },
    mocks: { claude: { "library.ask": { default: { output: { answer: "示例回答 [1]", citations: [{ n: 1, itemId: source.id, quote: String(source.title) }] } } } } },
  });
  await fx.runJobIfRegistered("library.index");
  const mcp = await startMcp({ AR_BASE_URL: baseURL, AR_TOKEN: token });
  try {
    const tools = (await mcp.listTools()).map((tool) => tool.name);
    expect(tools).toEqual(expect.arrayContaining(["search", "ask"]));
    const result = await mcp.callTool("ask", { question: "示例问题是什么？" });
    const answer = result.structuredContent as { answer: string; refused: boolean; citations: Record<string, unknown>[] };
    expect(answer.refused).toBe(false);
    expect(answer.citations.length).toBeGreaterThan(0);
    for (const citation of answer.citations) expect(citation).toMatchObject({ n: expect.any(Number), itemId: expect.any(String), url: expect.any(String), quote: expect.any(String) });
  } finally {
    mcp.close();
  }
});

test("access:cli-search 命令行检索每条一行", async ({ baseURL, fx }) => {
  const token = await fx.token("read");
  const records = ["示例资料甲", "示例资料乙"].map((name) => item(unique(name), { state: "stored", credibility: "B2" }));
  await fx.seed({ rows: { items: records } });
  await fx.runJobIfRegistered("library.index");
  const found = await pnpm(["ar", "search", "示例"], { AR_BASE_URL: baseURL, AR_TOKEN: token });
  expect(found.code, found.stderr).toBe(0);
  for (const record of records) {
    const line = found.stdout.split("\n").find((row) => row.includes(String(record.title)));
    expect(line).toContain("B2");
    expect(line).toContain(String(record.url));
  }
  const missing = await pnpm(["ar", "search", "示例"], { AR_BASE_URL: baseURL, AR_TOKEN: undefined });
  expect(missing.code).toBe(1);
  expect(`${missing.stderr}${missing.stdout}`).toContain("没有设置 AR_TOKEN");
  expect(`${missing.stderr}${missing.stdout}`).toContain("设置 > 令牌");
});
