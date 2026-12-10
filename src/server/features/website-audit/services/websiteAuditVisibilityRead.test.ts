import { beforeEach, expect, it, vi } from "vitest";
import { getVisibilityPart } from "./websiteAuditVisibilityRead";

const mocks = vi.hoisted(() => ({
  getAudit: vi.fn(),
  getRun: vi.fn(),
  getResults: vi.fn(),
  getSources: vi.fn(),
  getPromptIntelligence: vi.fn(),
  getBrandAnalysis: vi.fn(),
  getProject: vi.fn(),
  getTracker: vi.fn(),
}));
vi.mock(
  "@/server/features/website-audit/repositories/WebsiteAuditRepository",
  () => ({ WebsiteAuditRepository: { get: mocks.getAudit } }),
);
vi.mock("@/server/features/ai-visibility/services/AiVisibilityService", () => ({
  AiVisibilityService: {
    getRun: mocks.getRun,
    getResults: mocks.getResults,
    getSources: mocks.getSources,
    getTracker: mocks.getTracker,
  },
}));
vi.mock(
  "@/server/features/ai-visibility/repositories/AiVisibilityRepository",
  () => ({ AiVisibilityRepository: { getProject: mocks.getProject } }),
);
vi.mock(
  "@/server/features/prompt-intelligence/services/PromptIntelligenceService",
  () => ({
    PromptIntelligenceService: {
      getPromptIntelligence: mocks.getPromptIntelligence,
    },
  }),
);
vi.mock(
  "@/server/features/brand-analysis/services/BrandAnalysisService",
  () => ({ BrandAnalysisService: { get: mocks.getBrandAnalysis } }),
);

const PROJECT = "00000000-0000-4000-8000-000000000002";
const AI_RUN = "00000000-0000-4000-8000-000000000001";
const TRACKED_RUN = "00000000-0000-4000-8000-000000000003";
const input = {
  projectId: PROJECT,
  organizationId: "organization",
  websiteAuditId: "audit",
};

// A stored audit with no organic data, its AI run and a planned brand analysis.
const storedAudit = {
  id: "audit",
  projectId: PROJECT,
  host: "shop.example",
  aiRunId: AI_RUN,
  brandAnalysisPlanned: true,
  brandAnalysisRunId: "brand-run",
  brandAnalysisError: null,
  organicTraffic: null,
  organicKeywords: null,
  top3: null,
  top10: null,
  top50: null,
  aiOverviewCitedKeywords: null,
  backlinks: null,
  referringDomains: null,
  backlinkRank: null,
  securityChecked: false,
  keywords: [],
  competitors: [],
  plugins: [],
  errors: [],
};

beforeEach(() => {
  mocks.getAudit.mockResolvedValue(storedAudit);
  mocks.getRun.mockResolvedValue({
    id: AI_RUN,
    status: "completed",
    createdAt: "2026-12-01T10:00:00.000Z",
    completedAt: "2026-12-01T10:05:00.000Z",
  });
  mocks.getResults.mockResolvedValue({
    rows: [],
    summaries: [],
    coverage: { expected: 0, completed: 0, noAnswer: 0, failed: 0 },
  });
  mocks.getSources.mockResolvedValue({
    rows: [],
  });
  mocks.getPromptIntelligence.mockResolvedValue({
    ratingsAvailable: true,
    prompts: [],
  });
  mocks.getBrandAnalysis.mockResolvedValue({
    run: { id: "brand-run", status: "completed" },
    brandMentioned: true,
    topics: [],
    statements: [],
  });
});

it("reports running while the AI check runs", async () => {
  mocks.getRun.mockResolvedValue({
    id: AI_RUN,
    status: "running",
    expected: 30,
    completed: 12,
    failed: 0,
  });

  const part = await getVisibilityPart(input);

  expect(part.state).toBe("running");
  expect(part.progress).toBe("AI visibility: 12/30 answers.");
  expect(mocks.getResults).not.toHaveBeenCalled();
});

it("leaves out a brand analysis with no gaps and no conflicting statements", async () => {
  const part = await getVisibilityPart(input);

  expect(part.state).toBe("ready");
  expect(part.brandAnalysis).toBeNull();
  expect(part.brandAnalysisNote).toMatch(/no topics/);
});

it("leaves out Prompt Intelligence when no prompt is rated", async () => {
  const part = await getVisibilityPart(input);

  expect(part.promptIntelligence).toBeNull();
  expect(part.promptIntelligenceNote).toMatch(/not rated yet/);
});

it("reads the project's Prompt Tracking when the audit skipped its own AI check", async () => {
  mocks.getAudit.mockResolvedValue({
    ...storedAudit,
    aiRunId: null,
    brandAnalysisPlanned: false,
  });
  mocks.getProject.mockResolvedValue({ domain: "www.shop.example" });
  mocks.getTracker.mockResolvedValue({
    recentRuns: [
      { id: "running-run", status: "running" },
      {
        id: TRACKED_RUN,
        status: "completed",
        createdAt: "2026-12-07T08:00:00.000Z",
        completedAt: null,
      },
    ],
  });

  const part = await getVisibilityPart(input);

  expect(part.aiVisibility?.runId).toBe(TRACKED_RUN);
  expect(part.aiVisibilityNote).toMatch(/already tracks AI visibility/);
  expect(part.brandAnalysis).toBeNull();
});

it("does not read Prompt Tracking of a project for another website", async () => {
  mocks.getAudit.mockResolvedValue({
    ...storedAudit,
    aiRunId: null,
  });
  mocks.getProject.mockResolvedValue({ domain: "other.example" });

  const part = await getVisibilityPart(input);

  expect(part.aiVisibility).toBeNull();
  expect(mocks.getTracker).not.toHaveBeenCalled();
});
