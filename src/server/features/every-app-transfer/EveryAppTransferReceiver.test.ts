import { readdirSync, readFileSync } from "node:fs";
import { createClient, type Client, type InArgs } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { sort } from "remeda";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type * as ReceiverModule from "./EveryAppTransferReceiver";
import { SCHEMA_VERSION } from "./protocol";

// Real in-memory SQLite built from every shipped migration: who each moved
// row ends up belonging to is decided by the inserts and their conflicts,
// which a mocked database can't show. Only the Gateway's member list is
// stood in for.

const mocks = vi.hoisted(() => ({
  env: { DATABASE_PROVIDER: "d1" } as Record<string, unknown>,
  listMembers: vi.fn(),
}));

vi.mock("cloudflare:workers", () => ({ env: mocks.env }));
vi.mock("@every-app/sdk/server", () => ({ listMembers: mocks.listMembers }));
vi.mock("agents", () => ({ getAgentByName: vi.fn() }));

let client: Client;
let Receiver: typeof ReceiverModule.EveryAppTransferReceiver;

// The slice of D1's API the receiver uses, over the libsql client.
function d1(database: Client) {
  const statement = (sql: string, args: InArgs = []) => ({
    sql,
    args,
    bind: (...values: InArgs extends (infer T)[] ? T[] : never) =>
      statement(sql, values),
    all: async () => ({
      results: (await database.execute({ sql, args })).rows,
    }),
  });
  return {
    prepare: (sql: string) => statement(sql),
    batch: (statements: { sql: string; args: InArgs }[]) =>
      database.batch(statements, "write"),
  };
}

beforeAll(async () => {
  client = createClient({ url: "file::memory:" });
  const testDb = drizzle(client);
  // testDb only exists at runtime, so the module under test must load after
  // these mocks (the sanctioned doMock + dynamic import pattern).
  vi.doMock("@/db", () => ({ db: testDb }));
  vi.doMock("@/db/d1/client", () => ({ d1Db: testDb }));
  vi.doMock("@/db/pg/client", () => ({ pgDb: null }));
  mocks.env.DB = d1(client);

  const directory = new URL("../../../../drizzle/sqlite/", import.meta.url);
  const migrations = sort(
    readdirSync(directory).filter((name) => name.endsWith(".sql")),
    (a, b) => a.localeCompare(b),
  );
  for (const file of migrations) {
    await client.executeMultiple(
      readFileSync(new URL(file, directory), "utf8").replaceAll(
        "--> statement-breakpoint",
        "",
      ),
    );
  }
  ({ EveryAppTransferReceiver: Receiver } =
    await import("./EveryAppTransferReceiver"));
});

afterAll(() => client.close());

beforeEach(async () => {
  await client.executeMultiple(`
    DELETE FROM every_app_transfers;
    DELETE FROM projects;
    DELETE FROM "user";
    DELETE FROM organization;
    INSERT INTO organization (id, name, slug, created_at) VALUES ('shared-workspace', 'Shared organization', 'shared-workspace', 0);
    INSERT INTO "user" (id, name, email, email_verified) VALUES ('maker', 'maker', 'maker@acme.com', 1);
    INSERT INTO projects (id, organization_id, name) VALUES ('own-default', 'shared-workspace', 'Default');
  `);
  mocks.listMembers.mockResolvedValue({
    members: [
      { id: "maker", email: "maker@acme.com", name: "", role: "owner" },
      { id: "gw-ann", email: "ann@acme.com", name: "Ann", role: "member" },
    ],
  });
});

function makeCode() {
  return Receiver.createTransferCode({
    userId: "maker",
    origin: "https://openseo.acme.com",
  });
}

async function startMove() {
  const made = await makeCode();
  if (!made) throw new Error("No transfer code");
  const secret = made.code.split("#")[1];
  const send = (body: unknown) =>
    Receiver.handleTransferRequest(
      new Request("https://openseo.acme.com/api/every-app-transfer", {
        method: "POST",
        headers: { authorization: `Bearer ${secret}` },
        body: JSON.stringify(body),
      }),
    );
  const begun = await send({
    command: "begin",
    schema: SCHEMA_VERSION,
    users: [
      { id: "old-ann", email: "Ann@acme.com", name: "ann" },
      { id: "old-bob", email: "bob@acme.com", name: "bob" },
    ],
  });
  expect(begun.status).toBe(200);
  return send;
}

async function rows(sql: string) {
  return (await client.execute(sql)).rows.map((row) => ({ ...row }));
}

type Send = Awaited<ReturnType<typeof startMove>>;

// Sends rows from records: the first record's keys are the columns.
function sendRows(
  send: Send,
  table: string,
  ...records: Record<string, unknown>[]
) {
  return send({
    command: "rows",
    table,
    columns: Object.keys(records[0]),
    rows: records.map((record) => Object.values(record)),
  });
}

const acme = {
  id: "acme",
  organization_id: "delegated-old-admin",
  name: "Acme",
};

it("gives moved work to the member with the same email, else to the code's maker", async () => {
  const send = await startMove();
  await sendRows(send, "projects", { ...acme, domain: "acme.com" });
  await sendRows(
    send,
    "sam_sessions",
    { id: "chat-ann", project_id: "acme", user_id: "old-ann" },
    { id: "chat-bob", project_id: "acme", user_id: "old-bob" },
  );

  expect(
    await rows("SELECT id, organization_id FROM projects WHERE id = 'acme'"),
  ).toEqual([{ id: "acme", organization_id: "shared-workspace" }]);
  expect(
    await rows("SELECT id, user_id FROM sam_sessions ORDER BY id"),
  ).toEqual([
    { id: "chat-ann", user_id: "gw-ann" },
    { id: "chat-bob", user_id: "maker" },
  ]);
  expect(await rows(`SELECT id, email FROM "user" ORDER BY id`)).toEqual([
    { id: "gw-ann", email: "ann@acme.com" },
    { id: "maker", email: "maker@acme.com" },
  ]);
});

it("remaps the people on a moved growth action and its event", async () => {
  const send = await startMove();
  await sendRows(send, "projects", acme);
  await sendRows(send, "growth_actions", {
    id: "act-1",
    project_id: "acme",
    dedupe_key: "k",
    type: "content",
    origin: "system",
    status: "open",
    title: "Title",
    theme: "content",
    reason: "Reason",
    steps: "[]",
    opportunity: "high",
    effort: "low",
    assignee_user_id: "old-ann",
    last_event_id: "evt-1",
    created_at: "2026-01-01",
    updated_at: "2026-01-01",
  });
  await sendRows(send, "growth_action_events", {
    id: "evt-1",
    action_id: "act-1",
    to_status: "open",
    actor_kind: "user",
    actor_user_id: "old-bob",
    reason: "created",
    created_at: "2026-01-01",
  });
  await sendRows(send, "growth_action_baselines", {
    id: "base-1",
    action_id: "act-1",
    done_at: "2026-01-02",
  });

  expect(await rows("SELECT assignee_user_id FROM growth_actions")).toEqual([
    { assignee_user_id: "gw-ann" },
  ]);
  expect(await rows("SELECT actor_user_id FROM growth_action_events")).toEqual([
    { actor_user_id: "maker" },
  ]);
  expect(await rows("SELECT id FROM growth_action_baselines")).toEqual([
    { id: "base-1" },
  ]);
});

it("remaps the people in older columns, and keeps a report's client label", async () => {
  const send = await startMove();
  await sendRows(send, "projects", acme);
  await sendRows(send, "content_items", {
    id: "item-1",
    project_id: "acme",
    origin: "title",
    title: "Title",
    author_id: "old-ann",
    created_at: "2026-01-01",
    updated_at: "2026-01-01",
  });
  await sendRows(send, "content_versions", {
    id: "ver-1",
    item_id: "item-1",
    kind: "edited",
    body_markdown: "Body",
    created_by: "old-gone",
    created_at: "2026-01-01",
  });
  await sendRows(send, "reports", {
    id: "rep-1",
    project_id: "acme",
    title: "Title",
    summary: "Summary",
    html: "",
    created_by: "Claude Code",
    created_by_user_id: "old-ann",
    size_bytes: 0,
  });

  expect(await rows("SELECT author_id FROM content_items")).toEqual([
    { author_id: "gw-ann" },
  ]);
  expect(await rows("SELECT created_by FROM content_versions")).toEqual([
    { created_by: "maker" },
  ]);
  expect(await rows("SELECT created_by FROM reports")).toEqual([
    { created_by: "Claude Code" },
  ]);
});

it("moves a topic merged into a later topic", async () => {
  const send = await startMove();
  await sendRows(send, "projects", acme);
  // merged_into_topic_id has no FK: the sender sends in rowid order, so the
  // target can arrive after the topic that points at it.
  const topic = {
    project_id: "acme",
    origin: "user",
    recommendation: "new_page",
    reason_key: "not_scored",
    score: 0,
    created_at: "2026-01-01",
    updated_at: "2026-01-01",
  };
  await sendRows(
    send,
    "content_topics",
    {
      id: "early",
      name: "Early",
      status: "merged",
      merged_into_topic_id: "late",
      ...topic,
    },
    {
      id: "late",
      name: "Late",
      status: "active",
      merged_into_topic_id: null,
      ...topic,
    },
  );

  expect(
    await rows(
      "SELECT id, merged_into_topic_id FROM content_topics ORDER BY id",
    ),
  ).toEqual([
    { id: "early", merged_into_topic_id: "late" },
    { id: "late", merged_into_topic_id: null },
  ]);
});

it("renames a moved Default project beside this workspace's own", async () => {
  const send = await startMove();
  const response = await sendRows(send, "projects", {
    id: "old-default",
    organization_id: "delegated-old-admin",
    name: "Default",
    domain: null,
    archived_at: null,
  });

  expect(response.status).toBe(200);
  expect(await rows("SELECT id, name FROM projects ORDER BY id")).toEqual([
    { id: "old-default", name: "Default (self-hosted)" },
    { id: "own-default", name: "Default" },
  ]);
});

it("moves auto-numbered rows beside this install's own, once", async () => {
  await client.execute(
    "INSERT INTO keyword_metrics (id, project_id, keyword, location_code) VALUES (1, 'own-default', 'own keyword', 2840)",
  );
  const send = await startMove();
  await sendRows(send, "projects", acme);
  const metric = {
    id: 1,
    project_id: "acme",
    keyword: "moved keyword",
    location_code: 2840,
  };
  await sendRows(send, "keyword_metrics", metric);
  await sendRows(send, "keyword_metrics", metric);

  expect(
    await rows("SELECT project_id, keyword FROM keyword_metrics ORDER BY id"),
  ).toEqual([
    { project_id: "own-default", keyword: "own keyword" },
    { project_id: "acme", keyword: "moved keyword" },
  ]);
});

it("refuses excluded tables in any case", async () => {
  const send = await startMove();
  const response = await sendRows(send, "MEMBER", {
    id: "m1",
    organization_id: "shared-workspace",
    user_id: "maker",
    role: "owner",
    created_at: 0,
  });

  expect(response.status).toBe(400);
  expect(await rows("SELECT id FROM member")).toEqual([]);
});

it("pauses scheduled work only while a move sent something in the last hour", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    await startMove();
    expect(await Receiver.isTransferRunning()).toBe(true);

    vi.setSystemTime(Date.now() + 61 * 60 * 1000);
    expect(await Receiver.isTransferRunning()).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

it("makes no new code while a move is running", async () => {
  const send = await startMove();

  expect(await makeCode()).toBeNull();
  expect((await send({ command: "finish" })).status).toBe(200);
});

it("refuses a move from an install with other database migrations", async () => {
  const { code } = (await makeCode()) ?? { code: "" };
  const response = await Receiver.handleTransferRequest(
    new Request("https://openseo.acme.com/api/every-app-transfer", {
      method: "POST",
      headers: { authorization: `Bearer ${code.split("#")[1]}` },
      body: JSON.stringify({
        command: "begin",
        schema: "0000_older",
        users: [],
      }),
    }),
  );

  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ problem: "version_mismatch" });
});

it("stops taking requests once the move finishes", async () => {
  const send = await startMove();
  expect((await send({ command: "finish" })).status).toBe(200);

  const after = await sendRows(send, "projects", {
    id: "late",
    organization_id: "x",
    name: "Late",
  });
  expect(after.status).toBe(401);
  expect(await rows("SELECT id FROM projects WHERE id = 'late'")).toEqual([]);
});
