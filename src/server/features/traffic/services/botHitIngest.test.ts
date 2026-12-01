import { beforeEach, expect, it, vi } from "vitest";
import { TrafficService } from "./TrafficService";
import { ingestBotHits } from "./botHitIngest";

const { testDb } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return { testDb: await createTestDb() };
});
vi.mock("cloudflare:workers", () => {
  const kv = new Map<string, unknown>([
    ["bot-ip-ranges:GPTBot", ["192.0.2.0/24"]],
  ]);
  return {
    env: {
      DATABASE_PROVIDER: "d1",
      KV: {
        get: async (key: string) => kv.get(key) ?? null,
        put: async (key: string, value: string) => {
          kv.set(key, value);
        },
      },
    },
  };
});
vi.mock("@/db", () => ({ db: testDb.db }));
vi.mock("@/db/runBatch", () => ({ runBatch: testDb.runBatch }));

const OPENAI_IP = "192.0.2.10";
const SPOOF_IP = "198.51.100.1";

beforeEach(async () => {
  vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
  await testDb.seedProject();
});

const post = (token: string, events: object[], idempotencyKey?: string) =>
  ingestBotHits(
    new Request("https://app.test/api/bot-hits", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        ...(idempotencyKey && { "idempotency-key": idempotencyKey }),
      },
      body: JSON.stringify({ events }),
    }),
    undefined,
  );

const event = (
  ip: string,
  host: string,
  ts: string,
  ua = "Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)",
) => ({
  ts,
  ua,
  ip,
  host,
  path: "/blog",
  status: 200,
});

it("looks tokens up by hash, never by the raw token", async () => {
  const raw = `osb_${"a".repeat(43)}`;
  await testDb.client.execute({
    sql: `INSERT INTO traffic_sites (id, project_id, method, token_hash, token_hint, created_at)
          VALUES ('site', 'project', 'snippet', ?, 'hint', '2026-01-01')`,
    args: [raw],
  });

  expect((await post(raw, [])).status).toBe(401);
});

it("excludes spoofed bots, counts unverifiable ones as unverifiable, ignores foreign hosts, and keeps IPs out of storage", async () => {
  const { token } = await TrafficService.connect(
    { projectId: "project", organizationId: "organization" },
    "snippet",
    "https://app.test",
  );
  const yesterday = new Date(Date.now() - 86_400_000);
  const ts = yesterday.toISOString();
  const day = ts.slice(0, 10);

  const response = await post(token, [
    event(OPENAI_IP, "blog.openseo.so", ts),
    event(SPOOF_IP, "blog.openseo.so", ts),
    event(OPENAI_IP, "evil.example", ts),
    event(
      SPOOF_IP,
      "blog.openseo.so",
      ts,
      "Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)",
    ),
  ]);
  expect(response.status).toBe(202);
  expect(await response.json()).toEqual({ accepted: 3, ignored: 1 });

  const traffic = await TrafficService.getAiTraffic(
    { projectId: "project", organizationId: "organization" },
    { from: day, to: day },
  );
  expect(traffic.totals).toMatchObject({ visits: 2, unverifiableVisits: 1 });
  expect(traffic.platforms.map((p) => [p.botId, p.unverifiable])).toEqual(
    expect.arrayContaining([
      ["GPTBot", false],
      ["ClaudeBot", true],
    ]),
  );

  for (const table of ["bot_hits", "bot_hit_daily", "traffic_sites"]) {
    const rows = await testDb.client.execute(`SELECT * FROM ${table}`);
    const stored = JSON.stringify(rows.rows);
    expect(stored).not.toContain(OPENAI_IP);
    expect(stored).not.toContain(SPOOF_IP);
  }
});

it("stores a retried batch once when it repeats its Idempotency-Key", async () => {
  const { token } = await TrafficService.connect(
    { projectId: "project", organizationId: "organization" },
    "snippet",
    "https://app.test",
  );
  const ts = new Date(Date.now() - 86_400_000).toISOString();
  const events = [event(OPENAI_IP, "blog.openseo.so", ts)];

  const first = await post(token, events, "retry-1");
  expect(await first.json()).toEqual({ accepted: 1, ignored: 0 });
  const retry = await post(token, events, "retry-1");
  expect(retry.status).toBe(202);
  expect(await retry.json()).toEqual({ accepted: 0, ignored: 0 });

  const rows = await testDb.client.execute(
    "SELECT count(*) AS n FROM bot_hits",
  );
  expect(Number(rows.rows[0].n)).toBe(1);
});
