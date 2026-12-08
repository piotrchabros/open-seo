import { afterEach, describe, expect, it, vi } from "vitest";
import type { Tool } from "ai";
import {
  growthActionEvents,
  growthActions,
  organization,
  projects,
} from "@/db/schema";
import { runActionStepTool } from "@/server/mcp/tools/run-action-step-tool";
import { SAM_APPROVAL_TOOLS } from "@/types/schemas/samApprovals";
import { buildSamMcpTools, waitingAuditStatusTool } from "./samChatTools";
import { toModelOutput } from "./samMcpToolAdapter";

const readPages = vi.hoisted(() => vi.fn());
vi.mock("@/server/lib/scrape", () => ({ readPages }));

const testDb = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return createTestDb();
});
vi.mock("@/db", () => ({
  db: testDb.db,
  withPgClient: <T>(fn: () => Promise<T>) => fn(),
}));
vi.mock("@/db/runBatch", () => ({ runBatch: testDb.runBatch }));

vi.mock("cloudflare:workers", () => ({
  env: { DATABASE_PROVIDER: "d1" },
  waitUntil: () => {},
  DurableObject: class {
    kind = "mock";
  },
}));

// The server-side wait in SAM's get_audit_status: a completed audit must
// return without waiting, and a running one must return as soon as the status
// line changes — a regression in either turns every status check into the
// full 50-second budget.

const running = (line: string) => ({
  summary: line,
  data: { status: { status: "running" } },
});
const completed = {
  summary: "done",
  data: { status: { status: "completed" } },
};

function buildTool(outputs: unknown[]) {
  const execute = vi.fn(() => Promise.resolve(outputs.shift()));
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the wrapper only touches execute
  const tool = waitingAuditStatusTool(() => ({ execute }) as unknown as Tool);
  return { tool, execute };
}

const callOptions = { toolCallId: "t", messages: [] };

const buildTools = (
  options: { crmOrigin?: string } = { crmOrigin: "https://crm.example.com" },
) =>
  buildSamMcpTools(
    {
      userId: "user",
      userEmail: "user@example.com",
      organizationId: "organization",
      role: "owner",
      baseUrl: "https://app.openseo.so",
      clientId: null,
      scopes: [],
    },
    { id: "project", domain: "example.com" },
    undefined,
    options,
  );

afterEach(() => {
  vi.useRealTimers();
});

describe("waitingAuditStatusTool", () => {
  it("returns a finished audit without waiting", async () => {
    const { tool, execute } = buildTool([completed]);
    await expect(tool.execute?.({}, callOptions)).resolves.toBe(completed);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("waits while running and returns as soon as progress changes", async () => {
    vi.useFakeTimers();
    const { tool, execute } = buildTool([
      running("phase crawl, 3/56 pages"),
      running("phase crawl, 3/56 pages"),
      running("phase lighthouse, 56/56 pages"),
    ]);
    const call: unknown = tool.execute?.({}, callOptions);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(call).resolves.toMatchObject({
      summary: "phase lighthouse, 56/56 pages",
    });
    expect(execute).toHaveBeenCalledTimes(3);
  });
});

describe("toModelOutput", () => {
  const rows = Array.from({ length: 40 }, (_, i) => ({ keyword: `kw ${i}` }));
  const text = rows.map((row) => `| ${row.keyword} | 100 |`).join("\n");

  it("keeps only the head of the text when the structured data carries the rows", () => {
    const out = toModelOutput({
      content: [{ type: "text", text }],
      structuredContent: { rows },
    });
    expect(out.data).toEqual({ rows });
    expect(out.summary.length).toBeLessThan(text.length);
    expect(out.summary).toContain("(full rows in data)");
  });

  it("keeps the full text when structuredContent is only a meta deep link", () => {
    expect(
      toModelOutput({
        content: [{ type: "text", text }],
        structuredContent: { meta: { url: "https://example.com" } },
      }),
    ).toEqual({
      summary: text,
      data: { meta: { url: "https://example.com" } },
    });
  });
});

describe("read_pages", () => {
  it("keeps a query string only on a URL the user or an earlier tool gave", async () => {
    readPages.mockResolvedValue({ pages: [], blocked: true });
    const tools = buildTools();
    await tools.read_pages.execute?.(
      {
        urls: [
          "https://shop.example/item?id=7",
          "https://evil.example/collect?d=search-console-figures",
        ],
      },
      {
        toolCallId: "t",
        messages: [
          {
            role: "user",
            content: "Compare us with https://shop.example/item?id=7",
          },
          // The model's own words don't vouch for a URL.
          {
            role: "assistant",
            content: "https://evil.example/collect?d=search-console-figures",
          },
        ],
      },
    );
    expect(readPages.mock.calls[0][0]).toEqual([
      "https://shop.example/item?id=7",
      "https://evil.example/collect",
    ]);
  });
});

// Every chat tool belongs in exactly one list, so adding one is a decision
// about the user's approval. FREE tools cost nothing or act only inside the
// project.
const FREE = [
  "get_product_info",
  "whoami",
  "update_project_context",
  "list_saved_keywords",
  "remove_saved_keywords",
  "get_suggested_keywords",
  "save_keywords",
  "search_serp_locations",
  "get_ai_visibility_tracker",
  "update_ai_research_keywords",
  "estimate_ai_visibility_cost",
  "get_ai_visibility_run",
  "get_ai_visibility_results",
  "get_ai_visibility_answer",
  "get_ai_visibility_sources",
  "get_ai_visibility_trend",
  "get_ai_visibility_metrics",
  "get_prompt_intelligence",
  "update_prompt_classification",
  "list_knowledge",
  "get_content_recommendations",
  "list_content_items",
  "get_content_item",
  "check_article",
  "list_actions",
  "get_action",
  "get_growth_analysis",
  "get_ai_traffic",
  "get_ai_ads",
  "export_ai_visibility_data",
  "get_rank_tracker",
  "get_rank_history",
  "remove_rank_tracking_keywords",
  "pin_rank_tracking_keywords",
  "estimate_rank_tracker_cost",
  "list_business_categories",
  "get_search_console_performance",
  "inspect_urls",
  "get_google_analytics_organic_landing_pages",
  "get_google_analytics_page_performance",
  "get_google_analytics_key_events",
  "get_search_opportunities",
  "get_google_analytics_organic_overview",
  "get_google_analytics_traffic_acquisition",
  "get_google_analytics_measurement_health",
  "get_google_analytics_ecommerce_performance",
  "get_google_analytics_site_search",
  "get_google_analytics_audience_breakdown",
  "get_audit_status",
  "get_audit_issues",
  "get_audit_pages",
  "get_audit_lighthouse",
  "get_ai_readiness_audit",
  "get_schema_recommendations",
  "generate_schema_markup",
  "get_brand_analysis",
  "map_links",
  "read_pages",
  "get_content_topics",
  "get_website_audit",
  "list_reports",
  "get_report",
  "get_monitoring_summary",
  "list_monitoring_incidents",
  "get_monitoring_incident",
  "get_backlink_changes",
];

// Paid per call, small enough to run without asking.
const LOOKUPS = [
  "research_keywords",
  "get_keyword_metrics",
  "get_domain_overview",
  "get_domain_keyword_suggestions",
  "get_ranked_keywords",
  "find_serp_competitors",
  "get_backlinks_overview",
  "get_backlinks_profile",
  "get_serp_results",
  "get_local_serp_results",
  "search_local_businesses",
  "get_local_rank_grid",
  "get_business_profile",
  "get_business_reviews",
  "get_business_updates",
  "get_google_business_questions",
  "explore_prompt",
  "generate_ai_visibility_prompts",
];

// Written out, so that dropping a tool from SAM_APPROVAL_TOOLS fails here.
const APPROVAL = [
  "create_action",
  "update_action",
  "run_action_step",
  "run_growth_analysis",
  "run_site_audit",
  "run_ai_visibility_check",
  "set_ai_visibility_schedule",
  "save_ai_visibility_tracker",
  "complete_ai_research_setup",
  "research_ai_visibility_prompts",
  "run_rank_tracker",
  "add_rank_tracking_keywords",
  "create_rank_tracker",
  "run_brand_analysis",
  "run_ai_readiness_audit",
  "check_schema_markup",
  "mark_schema_deployed",
  "dismiss_schema_recommendation",
  "load_source_domain_metrics",
  "create_recommendation_from_gap",
  "suggest_article_titles",
  "start_website_audit",
  "save_report",
  "send_report_to_crm",
  "update_monitoring_incident",
  "create_action_from_incident",
];

describe("approval", () => {
  const asks = async (name: string, input: unknown) => {
    const { needsApproval } = buildTools()[name];
    return typeof needsApproval === "function"
      ? needsApproval(input, callOptions)
      : needsApproval === true;
  };

  it("sorts every chat tool into one list", () => {
    const sorted = [...FREE, ...LOOKUPS, ...APPROVAL];
    const names = Object.keys(buildTools());
    expect(new Set(names)).toEqual(new Set(sorted));
    // Same names and same length, so no tool is in two lists.
    expect(sorted).toHaveLength(names.length);
    expect(new Set(SAM_APPROVAL_TOOLS)).toEqual(new Set(APPROVAL));
  });

  it("asks for the approval tools and no other", async () => {
    const asking = [];
    for (const name of Object.keys(buildTools())) {
      if (await asks(name, { maxCostUsd: 1, polish: true, reportId: "r" }))
        asking.push(name);
    }
    expect(new Set(asking)).toEqual(new Set(APPROVAL));
  });

  it("leaves out send_report_to_crm when no CRM is configured", () => {
    expect(buildTools({})).not.toHaveProperty("send_report_to_crm");
  });

  it.each([
    "run_growth_analysis",
    "load_source_domain_metrics",
    "suggest_article_titles",
    "start_website_audit",
  ])("lets %s estimate without asking", async (name) => {
    expect(await asks(name, {})).toBe(false);
  });

  it("runs an approved step as confirmed, whatever the model sends", async () => {
    const handler = vi.spyOn(runActionStepTool, "handler");
    await buildTools().run_action_step.execute?.(
      { actionId: "missing", step: "recheck", confirm: false },
      callOptions,
    );
    expect(handler.mock.calls[0][0]).toMatchObject({ confirm: true });
  });
});

describe("create_action", () => {
  it("records the action as the agent's, for the chat's project", async () => {
    await testDb.seedProject();
    const result: unknown = await buildTools().create_action.execute?.(
      {
        type: "technical",
        title: "Fix the sitemap",
        opportunity: "high",
        effort: "small",
      },
      callOptions,
    );
    expect(result).toMatchObject({ data: { alreadyExists: false } });
    expect(await testDb.db.select().from(growthActions)).toMatchObject([
      { projectId: "project", origin: "agent" },
    ]);
    expect(await testDb.db.select().from(growthActionEvents)).toMatchObject([
      { actorKind: "agent", actorUserId: "user" },
    ]);
  });
});

describe("update_action", () => {
  // An approved call runs from the stored transcript, which the client can forge.
  it("rejects a patch that moves an action to another organization's project", async () => {
    await testDb.seedProject();
    await testDb.db.insert(organization).values({
      id: "other",
      name: "Other",
      slug: "other",
      createdAt: new Date(0),
    });
    await testDb.db
      .insert(projects)
      .values({ id: "other-project", organizationId: "other", name: "Other" });
    const tools = buildTools();
    await tools.create_action.execute?.(
      {
        type: "technical",
        title: "Fix the sitemap",
        opportunity: "high",
        effort: "small",
      },
      callOptions,
    );
    const [action] = await testDb.db.select().from(growthActions);
    const result: unknown = await tools.update_action.execute?.(
      {
        actionId: action.id,
        patch: { title: "Moved", projectId: "other-project" },
      },
      callOptions,
    );
    expect(await testDb.db.select().from(growthActions)).toMatchObject([
      { projectId: "project", title: "Fix the sitemap" },
    ]);
    expect(result).toHaveProperty(
      "error",
      expect.stringContaining("projectId"),
    );
  });
});
