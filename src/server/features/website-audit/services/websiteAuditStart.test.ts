import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuditService } from "@/server/features/audit/services/AuditService";
import { KeywordResearchService } from "@/server/features/keywords/services/KeywordResearchService";
import { ReadinessService } from "@/server/features/readiness/services/ReadinessService";
import { AppError } from "@/server/lib/errors";
import { websiteAuditStartInputSchema } from "@/types/schemas/websiteAudit";
import { estimateWebsiteAudit, startWebsiteAudit } from "./websiteAuditStart";

const {
  rankedKeywords,
  serpCompetitors,
  createDataforseoClient,
  getOverview,
  profileOverview,
} = vi.hoisted(() => ({
  rankedKeywords: vi.fn(),
  serpCompetitors: vi.fn(),
  createDataforseoClient: vi.fn(),
  getOverview: vi.fn(),
  profileOverview: vi.fn(),
}));

vi.mock("cloudflare:workers", () => ({ env: {}, waitUntil: vi.fn() }));
vi.mock("@/server/lib/runtime-env", () => ({
  isHostedServerAuthMode: vi.fn().mockResolvedValue(true),
}));
vi.mock("@/server/billing/subscription", () => ({
  checkUsageCreditsDepleted: vi.fn().mockResolvedValue({ depleted: false }),
}));
vi.mock("@/server/features/ai-search/services/access", () => ({
  assertPaidAiSearchPlan: vi.fn(),
}));
vi.mock("@/server/features/ai-search/services/brandLookup", () => ({
  getBrandLookup: vi.fn(),
}));
vi.mock("@/server/features/audit/services/AuditService", () => ({
  AuditService: { resolveAuditLimitTier: vi.fn(), startAudit: vi.fn() },
}));
vi.mock("@/server/features/readiness/services/ReadinessService", () => ({
  ReadinessService: { startAudit: vi.fn() },
}));
vi.mock("@/server/features/domain/services/DomainService", () => ({
  DomainService: { getOverview },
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
  getOverview.mockResolvedValue({
    organicTraffic: 1200,
    organicKeywords: 340,
  });
  vi.mocked(KeywordResearchService.research).mockResolvedValue({
    rows: [],
    source: "blended",
    usedFallback: false,
  });
  rankedKeywords.mockResolvedValue({ items: [], totalCount: 0 });
  serpCompetitors.mockResolvedValue([]);
  createDataforseoClient.mockReturnValue({
    domain: { rankedKeywords },
    labs: { serpCompetitors },
  });
});

describe("website audit start", () => {
  it("estimates for free: nothing starts and the total is the sum of its parts", async () => {
    const estimate = await estimateWebsiteAudit(
      input({ includeAiVisibility: true }),
      ctx,
    );

    expect(AuditService.startAudit).not.toHaveBeenCalled();
    expect(createDataforseoClient).not.toHaveBeenCalled();
    expect(estimate.providerUsd).toBeCloseTo(
      estimate.parts.reduce((sum, part) => sum + part.usd, 0),
      9,
    );
    expect(estimate.parts.map((part) => part.label)).toContain(
      "AI visibility in ChatGPT and Google AI Overviews",
    );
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
    expect(getOverview).not.toHaveBeenCalled();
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
    expect(result.visibility.overview).toEqual({
      organicTraffic: 1200,
      organicKeywords: 340,
    });
    expect(result.readinessAuditId).toBe(READINESS_AUDIT_ID);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ section: "backlinks" });
    expect(result.errors[0]?.message).toContain("Backlinks are down.");
  });
});
