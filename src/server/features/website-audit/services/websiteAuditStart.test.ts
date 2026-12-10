import { beforeEach, describe, expect, it, vi } from "vitest";
import { generateAiPrompts } from "@/server/features/ai-visibility/services/aiPromptSuggestions";
import { aiCostForAnswers } from "@/server/features/ai-visibility/services/aiVisibilityCost";
import { saveTracker } from "@/server/features/ai-visibility/services/aiVisibilitySetup";
import { AuditService } from "@/server/features/audit/services/AuditService";
import { KeywordResearchService } from "@/server/features/keywords/services/KeywordResearchService";
import { ReadinessService } from "@/server/features/readiness/services/ReadinessService";
import { AppError } from "@/server/lib/errors";
import { websiteAuditStartInputSchema } from "@/types/schemas/websiteAudit";
import { estimateWebsiteAudit, startWebsiteAudit } from "./websiteAuditStart";
import type { KeywordResearchRow } from "@/types/keywords";

const {
  rankOverview,
  rankedKeywords,
  serpCompetitors,
  createDataforseoClient,
  profileOverview,
  getTracker,
  getConfiguration,
  startRun,
  createWebsiteAudit,
  saveStartData,
  setAiRun,
} = vi.hoisted(() => ({
  rankOverview: vi.fn(),
  rankedKeywords: vi.fn(),
  serpCompetitors: vi.fn(),
  createDataforseoClient: vi.fn(),
  profileOverview: vi.fn(),
  getTracker: vi.fn(),
  getConfiguration: vi.fn(),
  startRun: vi.fn(),
  createWebsiteAudit: vi.fn(),
  saveStartData: vi.fn(),
  setAiRun: vi.fn(),
}));

vi.mock("cloudflare:workers", () => ({ env: {}, waitUntil: vi.fn() }));
vi.mock("@/server/lib/runtime-env", () => ({
  isHostedServerAuthMode: vi.fn().mockResolvedValue(true),
  getWorkersEnv: vi.fn().mockResolvedValue({}),
}));
vi.mock("@/server/lib/openrouter", () => ({
  getOpenRouterAccess: () => ({ apiKey: "key" }),
}));
vi.mock("@/server/lib/provider-access", () => ({
  hasDataforseoAccess: vi.fn().mockResolvedValue(true),
}));
vi.mock(
  "@/server/features/ai-visibility/repositories/AiVisibilityRepository",
  () => ({
    AiVisibilityRepository: { getTracker, getConfiguration },
  }),
);
vi.mock("@/server/features/ai-visibility/services/aiPromptSuggestions", () => ({
  generateAiPrompts: vi.fn(),
}));
vi.mock("@/server/features/ai-visibility/services/aiVisibilitySetup", () => ({
  saveTracker: vi.fn(),
}));
vi.mock("@/server/features/ai-visibility/services/aiVisibilityRuns", () => ({
  startRun,
}));
vi.mock(
  "@/server/features/project-context/repositories/ProjectContextRepository",
  () => ({
    ProjectContextRepository: {
      listCompetitors: vi.fn().mockResolvedValue([{ domain: "rival.pl" }]),
    },
  }),
);
vi.mock(
  "@/server/features/project-context/services/ProjectContextService",
  () => ({ applyContextUpdates: vi.fn() }),
);
vi.mock(
  "@/server/features/website-audit/repositories/WebsiteAuditRepository",
  () => ({
    WebsiteAuditRepository: {
      create: createWebsiteAudit,
      saveStartData,
      setAiRun,
    },
  }),
);
vi.mock("@/server/features/website-audit/services/siteSecurityProbe", () => ({
  probeSiteSecurity: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/server/billing/subscription", () => ({
  checkUsageCreditsDepleted: vi.fn().mockResolvedValue({ depleted: false }),
}));
vi.mock("@/server/features/audit/services/AuditService", () => ({
  AuditService: { resolveAuditLimitTier: vi.fn(), startAudit: vi.fn() },
}));
vi.mock("@/server/features/readiness/services/ReadinessService", () => ({
  ReadinessService: { startAudit: vi.fn() },
}));
vi.mock("@/server/features/backlinks/services/BacklinksService", () => ({
  BacklinksService: { profileOverview },
}));
vi.mock("@/server/features/keywords/services/KeywordResearchService", () => ({
  KeywordResearchService: { research: vi.fn() },
}));
vi.mock("@/server/lib/dataforseo", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createDataforseoClient,
}));

const SITE_AUDIT_ID = "00000000-0000-4000-8000-000000000001";
const READINESS_AUDIT_ID = "00000000-0000-4000-8000-000000000002";
const AI_RUN_ID = "00000000-0000-4000-8000-000000000003";
const TRACKER = { tracker: { id: "tracker" } };

// One organic block of a rank overview, by position range.
const organicMetrics = (counts: number[]) => {
  const [pos_1, pos_2_3, pos_4_10, pos_11_20, pos_21_30, pos_31_40, pos_41_50] =
    counts;
  return [
    {
      metrics: {
        organic: {
          etv: 1200,
          count: 340,
          pos_1,
          pos_2_3,
          pos_4_10,
          pos_11_20,
          pos_21_30,
          pos_31_40,
          pos_41_50,
        },
      },
    },
  ];
};

const ctx = {
  billing: { organizationId: "org", userId: "user", userEmail: "u@x.com" },
  project: { domain: "example.com", locationCode: 2616, languageCode: "pl" },
  actorUserId: "user",
};

const input = (overrides: Record<string, unknown> = {}) => ({
  ...websiteAuditStartInputSchema.parse({
    seedKeywords: ["rowery"],
    ...overrides,
  }),
  projectId: "project",
});

beforeEach(() => {
  vi.mocked(AuditService.resolveAuditLimitTier).mockResolvedValue("paid");
  vi.mocked(AuditService.startAudit).mockResolvedValue({
    auditId: SITE_AUDIT_ID,
  });
  vi.mocked(ReadinessService.startAudit).mockResolvedValue({
    auditId: READINESS_AUDIT_ID,
    urlCount: 1,
  });
  rankOverview.mockResolvedValue(organicMetrics([1, 2, 3, 4, 5, 6, 7]));
  profileOverview.mockResolvedValue({
    overview: {
      summary: { backlinks: 10, referringDomains: 5, rank: 20 },
      trends: [],
      newLostTrends: [],
    },
  });
  getTracker.mockResolvedValue(null);
  getConfiguration.mockResolvedValue(TRACKER);
  vi.mocked(generateAiPrompts).mockImplementation(async ({ topic }) => ({
    topic: topic ?? "General",
    prompts: [`best ${topic}`, `${topic} near me`],
    basedOn: [],
    scores: [],
  }));
  startRun.mockResolvedValue({ id: AI_RUN_ID });
  vi.mocked(KeywordResearchService.research).mockResolvedValue({
    rows: [],
    source: "blended",
    usedFallback: false,
  });
  rankedKeywords.mockResolvedValue({ items: [], totalCount: 0 });
  serpCompetitors.mockResolvedValue([]);
  createDataforseoClient.mockReturnValue({
    backlinks: {
      referringDomains: async () => ({ items: [] }),
      rows: async () => ({ items: [] }),
      summary: async () => ({
        backlinks: 900,
        referring_domains: 80,
        rank: 40,
      }),
    },
    domain: { rankOverview, rankedKeywords },
    labs: { serpCompetitors },
  });
});

const researchRow = (
  keyword: string,
  searchVolume: number,
): KeywordResearchRow => ({
  keyword,
  searchVolume,
  trend: [],
  keywordDifficulty: null,
  cpc: null,
  competition: null,
  intent: "commercial",
});

describe("website audit start", () => {
  it("estimates for free: the total is the sum of the parts not billed as used", async () => {
    const estimate = await estimateWebsiteAudit(
      input({ seedKeywords: ["rowery", "rowery elektryczne"] }),
      ctx,
    );

    expect(AuditService.startAudit).not.toHaveBeenCalled();
    expect(createDataforseoClient).not.toHaveBeenCalled();
    expect(estimate.providerUsd).toBeCloseTo(
      estimate.parts
        .filter((part) => !part.billedAsUsed)
        .reduce((sum, part) => sum + part.usd, 0),
      9,
    );
    expect(estimate.parts.some((part) => part.billedAsUsed)).toBe(true);
    const answers = aiCostForAnswers(
      Array.from(
        { length: 10 },
        () => ["chatgpt", "google_ai_overview", "google_ai_mode"] as const,
      ).flat(),
      true,
      "live",
    );
    expect(estimate.parts).toContainEqual({
      label:
        "AI answers: 10 prompts × 3 engines (ChatGPT, Google AI Overviews, Google AI Mode), checked once",
      usd: answers.providerCostUsd,
    });
    expect(estimate.parts.map((part) => part.label)).toEqual(
      expect.arrayContaining([
        "AI Overview citations",
        "Competitor rankings (up to 5 domains)",
      ]),
    );
  });

  // A project with Prompt Tracking used to get an empty AI section when its
  // tracker had no finished check yet.
  it("checks the prompts the project already tracks once more", async () => {
    getTracker.mockResolvedValue({});
    getConfiguration.mockResolvedValue({
      tracker: { id: "tracker", chatgpt: true },
      prompts: [
        { id: "p1", text: "lody włoskie", topic: "lody" },
        { id: "p2", text: "maszyna do lodów", topic: "lody", paused: true },
      ],
    });

    const estimate = await estimateWebsiteAudit(input(), ctx);
    expect(estimate.parts).toContainEqual({
      label:
        "AI answers: the project's 1 tracked prompts × 1 engines (ChatGPT), checked once",
      usd: aiCostForAnswers(["chatgpt"], true, "live").providerCostUsd,
    });

    const result = await startWebsiteAudit(
      input({ maxCostUsd: estimate.providerUsd }),
      ctx,
    );

    expect(generateAiPrompts).not.toHaveBeenCalled();
    expect(saveTracker).not.toHaveBeenCalled();
    expect(startRun).toHaveBeenCalledWith(
      expect.objectContaining({
        tracker: expect.objectContaining({ id: "tracker" }),
      }),
      "manual",
      ctx.billing,
    );
    expect(setAiRun).toHaveBeenCalledWith(result.websiteAuditId, {
      aiRunId: AI_RUN_ID,
      brandAnalysisPlanned: true,
    });
    expect(result.visibility.aiVisibility).toMatchObject({
      status: "started",
      runId: AI_RUN_ID,
      prompts: ["lody włoskie"],
    });
  });

  it("saves the prompts as a paused tracker, checks them once and stores the run", async () => {
    const { providerUsd } = await estimateWebsiteAudit(input(), ctx);

    const result = await startWebsiteAudit(
      input({ maxCostUsd: providerUsd }),
      ctx,
    );

    expect(saveTracker).toHaveBeenCalledWith(
      {
        projectId: "project",
        engines: ["chatgpt", "google_ai_overview", "google_ai_mode"],
        prompts: [
          { text: "best rowery", topic: "rowery" },
          { text: "rowery near me", topic: "rowery" },
        ],
      },
      ctx.billing,
      { startPaused: true },
    );
    expect(startRun).toHaveBeenCalledWith(TRACKER, "baseline", ctx.billing);
    expect(setAiRun).toHaveBeenCalledWith(result.websiteAuditId, {
      aiRunId: AI_RUN_ID,
      brandAnalysisPlanned: true,
    });
    expect(result.visibility.aiVisibility).toMatchObject({
      status: "started",
      runId: AI_RUN_ID,
      trackerId: "tracker",
    });
    expect(result.errors).toEqual([]);
  });

  it("counts TOP 3, 10 and 50 from the position ranges, for the site and its competitors", async () => {
    serpCompetitors.mockResolvedValue([
      { domain: "rival.pl", avg_position: 4, keywords_count: 12 },
    ]);
    const { providerUsd } = await estimateWebsiteAudit(input(), ctx);

    const { visibility } = await startWebsiteAudit(
      input({ maxCostUsd: providerUsd, includeAiVisibility: false }),
      ctx,
    );

    const buckets = { organicKeywords: 340, top3: 3, top10: 6, top50: 28 };
    expect(visibility.overview).toEqual({ organicTraffic: 1200, ...buckets });
    expect(visibility.competitors).toEqual([
      {
        domain: "rival.pl",
        avgPosition: 4,
        sharedKeywords: 12,
        backlinks: { backlinks: 900, referringDomains: 80, rank: 40 },
        ...buckets,
      },
    ]);
  });

  // A Polish ice-cream machine maker got olx, allegro and youtube as its top
  // competitors, and "myjnia samoobsługowa" as a keyword idea.
  it("leaves marketplaces out of the competitors and unrelated ideas out of the opportunities", async () => {
    serpCompetitors.mockResolvedValue([
      { domain: "www.olx.pl", avg_position: 2, keywords_count: 4 },
      { domain: "www.youtube.com", avg_position: 3, keywords_count: 4 },
      { domain: "rival.pl", avg_position: 4, keywords_count: 4 },
    ]);
    vi.mocked(KeywordResearchService.research).mockResolvedValue({
      rows: [
        researchRow("maszyna do popcornu", 18_100),
        researchRow("maszyna do lodów", 27_100),
        researchRow("maszynka do lodów włoskich", 5_400),
      ],
      source: "blended",
      usedFallback: false,
    });
    const seeds = { seedKeywords: ["maszyny do lodów włoskich"] };
    const { providerUsd } = await estimateWebsiteAudit(input(seeds), ctx);

    const { visibility } = await startWebsiteAudit(
      input({ ...seeds, maxCostUsd: providerUsd, includeAiVisibility: false }),
      ctx,
    );

    expect(visibility.competitors?.map((row) => row.domain)).toEqual([
      "rival.pl",
    ]);
    expect(
      visibility.opportunities?.[0]?.ideas.map((idea) => idea.keyword),
    ).toEqual(["maszyna do lodów", "maszynka do lodów włoskich"]);
  });

  it("spends nothing when the crawl is refused", async () => {
    vi.mocked(AuditService.startAudit).mockRejectedValue(
      new AppError("AUDIT_CAPACITY_REACHED"),
    );
    const { providerUsd } = await estimateWebsiteAudit(input(), ctx);

    await expect(
      startWebsiteAudit(input({ maxCostUsd: providerUsd }), ctx),
    ).rejects.toMatchObject({ code: "AUDIT_CAPACITY_REACHED" });
    expect(ReadinessService.startAudit).not.toHaveBeenCalled();
    expect(createWebsiteAudit).not.toHaveBeenCalled();
    expect(createDataforseoClient).not.toHaveBeenCalled();
  });

  it("reports a failed lookup as an error and returns the other sections", async () => {
    profileOverview.mockRejectedValue(
      new AppError("UPSTREAM_UNAVAILABLE", "Backlinks are down."),
    );
    const { providerUsd } = await estimateWebsiteAudit(input(), ctx);

    const result = await startWebsiteAudit(
      input({ maxCostUsd: providerUsd }),
      ctx,
    );

    expect(result.visibility.backlinks).toBeNull();
    expect(result.visibility.overview).toMatchObject({ organicKeywords: 340 });
    expect(result.readinessAuditId).toBe(READINESS_AUDIT_ID);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ section: "backlinks" });
    expect(result.errors[0]?.message).toContain("Backlinks are down.");
    expect(saveStartData).toHaveBeenCalledWith(
      result.websiteAuditId,
      expect.objectContaining({ errors: result.errors }),
    );
  });
});
