import { beforeEach, expect, it, vi } from "vitest";
import { AppError } from "@/server/lib/errors";
import { startWebsiteAuditBrandAnalysis } from "./websiteAuditFollowUp";

const mocks = vi.hoisted(() => ({
  findByAiRunId: vi.fn(),
  setBrandAnalysis: vi.fn(),
  getRun: vi.fn(),
  start: vi.fn(),
}));
vi.mock(
  "@/server/features/website-audit/repositories/WebsiteAuditRepository",
  () => ({
    WebsiteAuditRepository: {
      findByAiRunId: mocks.findByAiRunId,
      setBrandAnalysis: mocks.setBrandAnalysis,
    },
  }),
);
vi.mock(
  "@/server/features/ai-visibility/repositories/AiVisibilityRepository",
  () => ({ AiVisibilityRepository: { getRun: mocks.getRun } }),
);
vi.mock(
  "@/server/features/brand-analysis/services/BrandAnalysisService",
  () => ({ BrandAnalysisService: { start: mocks.start } }),
);

const customer = {
  organizationId: "organization",
  userId: "user",
  userEmail: "user@example.com",
};

beforeEach(() => {
  // Only the fields the follow-up reads.
  mocks.findByAiRunId.mockResolvedValue({
    id: "audit",
    projectId: "project",
    brandAnalysisPlanned: true,
    brandAnalysisRunId: null,
    brandAnalysisError: null,
  });
  mocks.getRun.mockResolvedValue({ createdAt: "2026-12-01T22:10:00.000Z" });
  mocks.start.mockResolvedValue({ runId: "brand-run" });
});

it("starts the planned brand analysis over the run's day and stores its id", async () => {
  await startWebsiteAuditBrandAnalysis("ai-run", customer);

  expect(mocks.start).toHaveBeenCalledExactlyOnceWith({
    customer: { ...customer, projectId: "project" },
    from: "2026-12-01",
    to: new Date().toISOString().slice(0, 10),
  });
  expect(mocks.setBrandAnalysis).toHaveBeenCalledWith("audit", {
    runId: "brand-run",
  });
});

it("stores a refusal's code instead of throwing", async () => {
  mocks.start.mockRejectedValue(new AppError("ALLOWANCE_EXHAUSTED"));

  await startWebsiteAuditBrandAnalysis("ai-run", customer);

  expect(mocks.setBrandAnalysis).toHaveBeenCalledWith("audit", {
    error: "ALLOWANCE_EXHAUSTED",
  });
});

it("leaves a run without a website audit alone", async () => {
  mocks.findByAiRunId.mockResolvedValue(null);

  await startWebsiteAuditBrandAnalysis("ai-run", customer);

  expect(mocks.start).not.toHaveBeenCalled();
});
