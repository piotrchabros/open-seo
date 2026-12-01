import { env } from "cloudflare:workers";
import { clamp, reverse } from "remeda";
import {
  claimAllowance,
  getAllowanceUsage,
  releaseAllowance,
} from "@/server/billing/allowances";
import {
  getOrCreateOrganizationCustomer,
  getUsageCreditsRemaining,
  type BillingCustomerContext,
} from "@/server/billing/subscription";
import { BrandAnalysisRepository } from "@/server/features/brand-analysis/repositories/BrandAnalysisRepository";
import { addGapRecommendation } from "@/server/features/content/services/contentRecommendations";
import { ProjectContextService } from "@/server/features/project-context/services/ProjectContextService";
import { AppError } from "@/server/lib/errors";
import { getOpenRouterAccess } from "@/server/lib/openrouter";
import { isHostedServerAuthMode } from "@/server/lib/runtime-env";
import {
  isWorkflowActive,
  readWorkflowStatus,
  STUCK_RUN_AFTER_MS,
  terminateStuckWorkflow,
} from "@/server/lib/startWorkflow";
import { finishGrowthJob, startGrowthJob } from "@/server/workflows/growthJobs";
import { aiDayWindow } from "@/shared/ai-visibility-metrics";
import {
  gapSeverity,
  type BrandAnalysisEstimate,
  type BrandAnalysisView,
  type BrandGapEvidenceAnswer,
} from "@/types/schemas/brandAnalysis";
import {
  CUSTOM_SECTION_KEY_PREFIX,
  PROJECT_CONTEXT_SECTION_KEYS,
  PROJECT_CONTEXT_SECTION_LABELS,
} from "@/types/schemas/projectContext";

const ALLOWANCE = "brand_analysis";
const DEFAULT_WINDOW_DAYS = 28;
// Mirrors the job: one explanation per gap topic, capped, plus the audit.
const MAX_TOPICS = 25;
const CREDITS_PER_CALL = 15;

type WindowInput = { from?: string; to?: string };

/** Inclusive UTC days; defaults to the last 28 days ending today. */
function resolveWindow(input: WindowInput) {
  const to = input.to ?? new Date().toISOString().slice(0, 10);
  let from = input.from;
  if (!from) {
    const first = new Date(`${to}T00:00:00.000Z`);
    first.setUTCDate(first.getUTCDate() - (DEFAULT_WINDOW_DAYS - 1));
    from = first.toISOString().slice(0, 10);
  }
  if (from > to)
    throw new AppError(
      "VALIDATION_ERROR",
      "The start date must be on or before the end date.",
    );
  return { from, to, ...aiDayWindow(from, to) };
}

async function estimateWindow(projectId: string, input: WindowInput) {
  const window = resolveWindow(input);
  const { answers, topics } = await BrandAnalysisRepository.countWindowAnswers(
    projectId,
    window.start,
    window.end,
  );
  const calls = Math.min(topics, MAX_TOPICS) + 1;
  const credits = calls * CREDITS_PER_CALL;
  const result: BrandAnalysisEstimate = {
    from: window.from,
    to: window.to,
    answers,
    topics,
    estimatedCredits: (await isHostedServerAuthMode()) ? credits : null,
    estimatedSeconds: 10 + calls * 15,
  };
  return { window, credits, result };
}

async function estimate(
  input: { projectId: string } & WindowInput,
): Promise<BrandAnalysisEstimate> {
  return (await estimateWindow(input.projectId, input)).result;
}

const STARTUP_GRACE_MS = 60_000;

/**
 * Fails the project's active run when its workflow stopped before its fail step
 * (or is stuck), and frees its allowance slot, so it no longer blocks a new run.
 * Mirrors reconcileAiRun in aiVisibilityRuns.ts.
 */
async function takeOverStaleRun(projectId: string, organizationId: string) {
  // Newest first: the one-active-run index means an active run is always the latest.
  const [run] = await BrandAnalysisRepository.listRuns(projectId, 1);
  if (!run || (run.status !== "queued" && run.status !== "running")) return;
  const status = await readWorkflowStatus(env.GROWTH_JOB_WORKFLOW, run.id);
  const ageMs = Date.now() - Date.parse(run.createdAt);
  // A failed lookup says nothing about the workflow: treat it as still active.
  if (status === null || (status !== "missing" && isWorkflowActive(status))) {
    if (ageMs < STUCK_RUN_AFTER_MS) return;
    // A stuck instance may still be running: stop it so it makes no more paid calls.
    await terminateStuckWorkflow(env.GROWTH_JOB_WORKFLOW, run.id);
  } else if (status === "missing" && ageMs < STARTUP_GRACE_MS) return;
  console.warn(`[brand-analysis] ${run.id} workflow stopped; failing the run`);
  if (
    !(await BrandAnalysisRepository.completeRun(projectId, run.id, {
      status: "failed",
      answersAnalysed: null,
      completedAt: new Date().toISOString(),
      error: "INTERNAL_ERROR",
    }))
  )
    return;
  await releaseAllowance({
    organizationId,
    allowance: ALLOWANCE,
    subjectId: run.id,
  });
  await finishGrowthJob(projectId, run.id);
}

async function start(
  input: {
    customer: BillingCustomerContext & { projectId: string };
  } & WindowInput,
) {
  const { customer } = input;
  const { projectId, organizationId } = customer;
  if (!getOpenRouterAccess(env))
    throw new AppError(
      "VALIDATION_ERROR",
      "Brand analysis needs an OpenRouter API key (OPENROUTER_API_KEY).",
    );
  const {
    window,
    credits: requiredCredits,
    result: cost,
  } = await estimateWindow(projectId, input);
  if (!cost.answers)
    throw new AppError(
      "VALIDATION_ERROR",
      "No tracked AI answers in this period",
    );

  if (await isHostedServerAuthMode()) {
    // getOrCreate: an org's first analysis can come before its Autumn customer.
    const { id } = await getOrCreateOrganizationCustomer(customer);
    const credits = await getUsageCreditsRemaining(id);
    // Clamp at 0: research setup can overdraw monthly credits, and top-up
    // credits still pay for the analysis.
    const available =
      Math.max(credits.monthlyRemaining, 0) +
      Math.max(credits.topupRemaining, 0);
    if (available < requiredCredits)
      throw new AppError(
        "INSUFFICIENT_CREDITS",
        "Not enough credits for this brand analysis.",
      );
  }

  await takeOverStaleRun(projectId, organizationId);

  const runId = crypto.randomUUID();
  const release = () =>
    releaseAllowance({
      organizationId,
      allowance: ALLOWANCE,
      subjectId: runId,
    });

  await claimAllowance({
    organizationId,
    allowance: ALLOWANCE,
    subjectIds: [runId],
  });

  try {
    await BrandAnalysisRepository.createRun({
      id: runId,
      projectId,
      windowStart: window.start,
      windowEnd: window.end,
      createdBy: customer.userId,
      createdAt: new Date().toISOString(),
    });
  } catch (error) {
    await release();
    throw error;
  }

  try {
    await startGrowthJob(env, {
      kind: "brandAnalysis",
      projectId,
      organizationId,
      subjectId: runId,
      customer,
    });
  } catch (error) {
    await BrandAnalysisRepository.completeRun(projectId, runId, {
      status: "failed",
      answersAnalysed: null,
      completedAt: new Date().toISOString(),
      error: "INTERNAL_ERROR",
    });
    await release();
    throw error;
  }

  return {
    runId,
    estimatedCredits: cost.estimatedCredits,
    estimatedSeconds: cost.estimatedSeconds,
  };
}

/** Readable name of the context section a statement conflicts with. */
async function sectionLabels(projectId: string, keys: string[]) {
  const customTitles = new Map<string, string>();
  if (keys.some((key) => key.startsWith(CUSTOM_SECTION_KEY_PREFIX))) {
    const context = await ProjectContextService.getProjectContext(projectId);
    for (const custom of context.customSections)
      customTitles.set(
        `${CUSTOM_SECTION_KEY_PREFIX}${custom.slug}`,
        custom.title ?? custom.slug,
      );
  }
  return (key: string) => {
    const typed = PROJECT_CONTEXT_SECTION_KEYS.find((k) => k === key);
    if (typed) return PROJECT_CONTEXT_SECTION_LABELS[typed];
    if (key === "profile") return "Company profile";
    return customTitles.get(key) ?? key;
  };
}

async function get(input: {
  projectId: string;
  organizationId: string;
  runId?: string;
}): Promise<BrandAnalysisView> {
  const { projectId } = input;
  const [usage, runs] = await Promise.all([
    getAllowanceUsage(input.organizationId, ALLOWANCE),
    BrandAnalysisRepository.listRuns(projectId),
  ]);
  const summaries = runs.map(
    ({ critical: _c, moderate: _m, low: _l, ...run }) => run,
  );
  const gapsBySeverity = reverse(
    runs.filter((run) => run.status === "completed"),
  ).map((run) => ({
    runId: run.id,
    createdAt: run.createdAt,
    critical: run.critical,
    moderate: run.moderate,
    low: run.low,
  }));

  let run: BrandAnalysisView["run"] = summaries[0] ?? null;
  if (input.runId) {
    const found = await BrandAnalysisRepository.getRun(projectId, input.runId);
    if (!found)
      throw new AppError(
        "NOT_FOUND",
        "Brand analysis run not found in this project.",
      );
    run = {
      id: found.id,
      status: found.status,
      windowStart: found.windowStart,
      windowEnd: found.windowEnd,
      answersAnalysed: found.answersAnalysed,
      createdAt: found.createdAt,
      completedAt: found.completedAt,
      consistencyAudited: found.consistencyAudited,
      error: found.error,
    };
  }

  if (!run)
    return {
      usage,
      runs: summaries,
      run: null,
      gapsBySeverity,
      sentimentTrend: [],
      brandMentioned: false,
      counts: { topics: 0, uniqueLeaders: 0, gaps: 0, statements: 0 },
      topics: [],
      statements: [],
    };

  // A failed run may have saved topics before it broke; they are not results.
  const completed = run.status === "completed";
  const [topics, statements, sentiment, brandMentioned] = await Promise.all([
    completed ? BrandAnalysisRepository.listTopics(projectId, run.id) : [],
    completed ? BrandAnalysisRepository.listStatements(projectId, run.id) : [],
    BrandAnalysisRepository.getSentimentTrend(
      projectId,
      run.windowStart,
      run.windowEnd,
    ),
    BrandAnalysisRepository.hasOwnMention(
      projectId,
      run.windowStart,
      run.windowEnd,
    ),
  ]);
  const labelFor = await sectionLabels(
    projectId,
    statements.map((s) => s.conflictsWith),
  );

  return {
    usage,
    runs: summaries,
    run,
    gapsBySeverity,
    sentimentTrend: sentiment.flatMap((point) => {
      const mentions = point.positive + point.neutral + point.negative;
      if (!mentions) return [];
      return [
        {
          day: point.day,
          mentions,
          positive: point.positive / mentions,
          neutral: point.neutral / mentions,
          negative: point.negative / mentions,
        },
      ];
    }),
    brandMentioned,
    counts: {
      topics: topics.length,
      uniqueLeaders: new Set(topics.map((t) => t.leaderDomain)).size,
      gaps: topics.filter((t) => t.gapPct > 0).length,
      statements: statements.length,
    },
    topics: topics.map((topic) => ({
      ...topic,
      severity: gapSeverity(topic.gapPct),
    })),
    statements: statements.map((statement) => ({
      ...statement,
      conflictsWithLabel: labelFor(statement.conflictsWith),
    })),
  };
}

async function getEvidence(
  projectId: string,
  topicId: string,
): Promise<BrandGapEvidenceAnswer[]> {
  return BrandAnalysisRepository.getEvidence(projectId, topicId);
}

/** Turns a gap into a write recommendation for the prompt its evidence answers most. */
async function createRecommendationFromGap(input: {
  projectId: string;
  topicId: string;
  gapPct: number;
}): Promise<{ recommendationId: string }> {
  const evidence = await BrandAnalysisRepository.getEvidence(
    input.projectId,
    input.topicId,
  );
  // Map keeps insertion order, so a tie goes to the first prompt seen.
  const counts = new Map<string, number>();
  for (const row of evidence)
    counts.set(row.promptId, (counts.get(row.promptId) ?? 0) + 1);
  let promptId: string | null = null;
  for (const [id, count] of counts)
    if (promptId === null || count > (counts.get(promptId) ?? 0)) promptId = id;
  if (promptId === null)
    throw new AppError(
      "VALIDATION_ERROR",
      "This gap has no supporting answers to write for.",
    );
  return addGapRecommendation(input.projectId, {
    promptId,
    gapPct: clamp(input.gapPct, { min: 0, max: 100 }),
  });
}

export const BrandAnalysisService = {
  estimate,
  start,
  get,
  getEvidence,
  createRecommendationFromGap,
};
