/**
 * The website audit's third read: organic visibility stored with the audit,
 * the AI answers of its one-off check, Prompt Intelligence and Brand Analysis.
 * Free: it only reads what the start and the AI run's follow-up stored, and
 * never starts paid work. A section that shows nothing is null with a one-line
 * note saying why. Every read is scoped to the project.
 */
import { sort } from "remeda";
import { AiVisibilityRepository } from "@/server/features/ai-visibility/repositories/AiVisibilityRepository";
import { AiVisibilityService } from "@/server/features/ai-visibility/services/AiVisibilityService";
import { BrandAnalysisService } from "@/server/features/brand-analysis/services/BrandAnalysisService";
import { PromptIntelligenceService } from "@/server/features/prompt-intelligence/services/PromptIntelligenceService";
import { WebsiteAuditRepository } from "@/server/features/website-audit/repositories/WebsiteAuditRepository";
import {
  recordToStartData,
  type WebsiteAuditRecord,
} from "@/server/features/website-audit/repositories/websiteAuditRecord";
import { AppError } from "@/server/lib/errors";
import type {
  AiEngine,
  AiObservationRow,
  AiResults,
  AiRun,
} from "@/shared/ai-visibility";
import type { ErrorCode } from "@/shared/error-codes";
import {
  aiResultsSchema,
  aiSourcesSchema,
} from "@/types/schemas/ai-visibility";
import type { WebsiteAuditVisibility } from "@/types/schemas/websiteAuditVisibility";

type Visibility = WebsiteAuditVisibility;
type AiSection = NonNullable<Visibility["aiVisibility"]>;

const MAX_PROMPTS = 10;
const MAX_SOURCES = 10;
const MAX_TOPICS = 8;
const MAX_STATEMENTS = 5;
// The AI run's last step starts the brand analysis; give it time to show up.
const BRAND_ANALYSIS_START_MS = 10 * 60_000;

const BRAND_ANALYSIS_REFUSALS: Partial<Record<ErrorCode, string>> = {
  ALLOWANCE_EXHAUSTED:
    "Brand analysis did not run: this month's brand analyses are used up.",
  INSUFFICIENT_CREDITS: "Brand analysis did not run: not enough credits.",
  VALIDATION_ERROR:
    "Brand analysis did not run: the AI check had no answers to analyse.",
};

/**
 * The stored website audit a read covers: by its id, else by its crawl, else
 * the project's latest. An unknown website audit id is an error; a crawl
 * without a record is not (crawls started on their own have none).
 */
export async function resolveWebsiteAuditRecord(
  projectId: string,
  ids: { websiteAuditId?: string; siteAuditId?: string },
): Promise<WebsiteAuditRecord | null> {
  if (ids.websiteAuditId) {
    const record = await WebsiteAuditRepository.get(
      projectId,
      ids.websiteAuditId,
    );
    if (!record)
      throw new AppError(
        "NOT_FOUND",
        "No website audit found in this project.",
      );
    return record;
  }
  if (ids.siteAuditId)
    return WebsiteAuditRepository.getBySiteAudit(projectId, ids.siteAuditId);
  return WebsiteAuditRepository.getLatest(projectId);
}

function own(row: AiObservationRow) {
  return row.brands.find((b) => b.own);
}

/** Position 1 = named first in the answer, among the brands it names. */
function ownPosition(row: AiObservationRow): number | null {
  const order = sort(
    row.brands.filter((b) => b.firstMention !== null),
    (a, b) => (a.firstMention ?? 0) - (b.firstMention ?? 0),
  );
  const index = order.findIndex((b) => b.own);
  return index < 0 ? null : index + 1;
}

function summarizeAnswers(
  projectId: string,
  run: AiRun,
  results: AiResults,
  sources: Awaited<ReturnType<typeof AiVisibilityService.getSources>>,
): AiSection {
  const engines = [...new Set(results.rows.map((row) => row.engine))];
  const answered = results.rows.filter((r) => r.answerStatus === "answered");
  const prompts = new Map<string, AiSection["prompts"][number]>();
  for (const row of results.rows) {
    const prompt = prompts.get(row.promptId) ?? {
      promptId: row.promptId,
      text: row.prompt,
      topic: row.topic,
      engines: [],
    };
    prompt.engines.push({
      engine: row.engine,
      status: row.answerStatus ?? row.status,
      ownMentioned: own(row)?.mentioned ?? false,
      ownCited: own(row)?.cited ?? false,
      position: ownPosition(row),
      competitorsMentioned: row.brands
        .filter((b) => !b.own && b.mentioned)
        .map((b) => b.name),
    });
    prompts.set(row.promptId, prompt);
  }
  return {
    runId: run.id,
    // A partial run finished; its failed answers show in coverage.
    status: run.status === "partial" ? "completed" : run.status,
    checkedAt: run.completedAt ?? run.createdAt,
    engines,
    promptCount: prompts.size,
    coverage: {
      expected: results.coverage.expected,
      completed: results.coverage.completed,
      failed: results.coverage.failed,
      noAnswer: results.coverage.noAnswer,
    },
    brands: results.summaries.map((s) => ({
      name: s.name,
      domain: s.domain,
      own: s.own,
      answers: s.answers,
      mentions: s.mentions,
      citations: s.citations,
      avgPosition:
        s.positionCount > 0
          ? Math.round((s.positionTotal / s.positionCount) * 10) / 10
          : null,
    })),
    perEngine: engines.map((engine: AiEngine) => {
      const rows = answered.filter((r) => r.engine === engine);
      return {
        engine,
        answers: rows.length,
        ownMentions: rows.filter((r) => own(r)?.mentioned).length,
        ownCitations: rows.filter((r) => own(r)?.cited).length,
      };
    }),
    prompts: [...prompts.values()].slice(0, MAX_PROMPTS),
    topSources: sources.rows.slice(0, MAX_SOURCES).map((s) => ({
      domain: s.domain,
      ownership: s.ownership,
      answers: s.answerCount,
    })),
    appPath: `/p/${projectId}/ai-visibility`,
  };
}

async function readPromptIntelligence(
  projectId: string,
  run: AiRun,
  promptIds: Set<string>,
): Promise<Pick<Visibility, "promptIntelligence" | "promptIntelligenceNote">> {
  const intelligence = await PromptIntelligenceService.getPromptIntelligence({
    projectId,
    from: run.createdAt.slice(0, 10),
    to: new Date().toISOString().slice(0, 10),
    archived: false,
  });
  const prompts = intelligence.prompts.filter((p) => promptIds.has(p.promptId));
  const rated = prompts.filter((p) => p.classification);
  if (rated.length === 0)
    return {
      promptIntelligence: null,
      promptIntelligenceNote: intelligence.ratingsAvailable
        ? "The prompts are not rated yet; ratings arrive a few minutes after the prompts are saved."
        : "Prompt ratings need an AI model key, and none is configured.",
    };
  return {
    promptIntelligence: {
      rated: rated.length,
      awaiting: prompts.length - rated.length,
      health: intelligence.summary.health,
      leastCoveredStage: intelligence.leastCoveredStage,
      prompts: sort(rated, (a, b) => (b.priority ?? 0) - (a.priority ?? 0))
        .slice(0, MAX_PROMPTS)
        .map((p) => ({
          text: p.text,
          priority: p.priority,
          funnelStage: p.funnelStage,
          health: p.classification?.health ?? null,
          healthFactor: p.classification?.healthFactor ?? null,
          visibility: p.visibility,
        })),
    },
    promptIntelligenceNote: null,
  };
}

type BrandAnalysisRead =
  | { running: true }
  | ({ running: false } & Pick<
      Visibility,
      "brandAnalysis" | "brandAnalysisNote"
    >);

function none(note: string): BrandAnalysisRead {
  return { running: false, brandAnalysis: null, brandAnalysisNote: note };
}

async function readBrandAnalysis(
  record: WebsiteAuditRecord,
  organizationId: string,
  run: AiRun,
): Promise<BrandAnalysisRead> {
  if (!record.brandAnalysisPlanned)
    return none(
      "Brand analysis was not part of this audit: it needs an AI model key.",
    );
  if (record.brandAnalysisError)
    return none(
      BRAND_ANALYSIS_REFUSALS[record.brandAnalysisError] ??
        `Brand analysis did not run (${record.brandAnalysisError}).`,
    );
  if (!record.brandAnalysisRunId) {
    const finishedAt = Date.parse(run.completedAt ?? run.createdAt);
    return Date.now() - finishedAt < BRAND_ANALYSIS_START_MS
      ? { running: true }
      : none("Brand analysis did not start after the AI check.");
  }
  const view = await BrandAnalysisService.get({
    projectId: record.projectId,
    organizationId,
    runId: record.brandAnalysisRunId,
  });
  const analysis = view.run;
  if (analysis?.status === "queued" || analysis?.status === "running")
    return { running: true };
  if (analysis?.status !== "completed")
    return none(
      `Brand analysis failed${analysis?.error ? ` (${analysis.error})` : ""}.`,
    );
  const topics = view.topics.filter((t) => t.gapPct > 0);
  if (topics.length === 0 && view.statements.length === 0)
    return none(
      "Brand analysis found no topics where a tracked competitor leads and no statements that conflict with the project's facts.",
    );
  return {
    running: false,
    brandAnalysis: {
      runId: analysis.id,
      windowStart: analysis.windowStart,
      windowEnd: analysis.windowEnd,
      brandMentioned: view.brandMentioned,
      topics: topics.slice(0, MAX_TOPICS).map((t) => ({
        topic: t.topic,
        leaderName: t.leaderName,
        gapPct: t.gapPct,
        severity: t.severity,
        whyLeaderWins: t.whyLeaderWins,
        whyWeMiss: t.whyWeMiss,
      })),
      statements: view.statements.slice(0, MAX_STATEMENTS).map((s) => ({
        statement: s.statement,
        conflictsWith: s.conflictsWithLabel,
        explanation: s.explanation,
      })),
    },
    brandAnalysisNote: null,
  };
}

/**
 * The audit skips its own AI check when the project already tracks AI
 * visibility, so the report would have no AI section at all. The tracker's
 * latest finished check covers the same brand and market; it is read only
 * when the project's website is the audited site, since the answers are
 * matched against the project's brand.
 */
async function latestTrackedRun(
  projectId: string,
  host: string,
): Promise<AiRun | null> {
  const project = await AiVisibilityRepository.getProject(projectId);
  const projectHost = project?.domain?.toLowerCase().replace(/^www\./, "");
  if (projectHost !== host) return null;
  const tracker = await AiVisibilityService.getTracker({ projectId });
  return (
    tracker.recentRuns.find(
      (run) => run.status === "completed" || run.status === "partial",
    ) ?? null
  );
}

/**
 * Reads the visibility part. While the AI check or its brand analysis still
 * runs it returns organic data and progress only; once both have settled it
 * returns every section.
 */
export async function getVisibilityPart(input: {
  projectId: string;
  organizationId: string;
  websiteAuditId?: string;
  siteAuditId?: string;
}): Promise<WebsiteAuditVisibility> {
  const { projectId } = input;
  const record = await resolveWebsiteAuditRecord(projectId, input);
  const empty = {
    aiVisibility: null,
    promptIntelligence: null,
    promptIntelligenceNote: null,
    brandAnalysis: null,
    brandAnalysisNote: null,
  };
  if (!record)
    return {
      websiteAuditId: null,
      state: "ready",
      progress: null,
      organic: null,
      ...empty,
      aiVisibilityNote:
        "This crawl was not started as a website audit, so nothing about its visibility was stored.",
    };
  const base = {
    websiteAuditId: record.id,
    organic: recordToStartData(record).visibility,
  };
  // Without its own AI check, the audit reads the project's Prompt Tracking.
  const fromTracker = !record.aiRunId;
  const run = record.aiRunId
    ? await AiVisibilityService.getRun({ projectId, runId: record.aiRunId })
    : await latestTrackedRun(projectId, record.host);
  if (!run)
    return {
      ...base,
      state: "ready",
      progress: null,
      ...empty,
      aiVisibilityNote: "No AI visibility check ran for this audit.",
    };
  if (run.status === "queued" || run.status === "running")
    return {
      ...base,
      state: "running",
      progress: `AI visibility: ${run.completed + run.failed}/${run.expected} answers.`,
      ...empty,
      aiVisibilityNote: null,
    };
  const brandAnalysis: BrandAnalysisRead = fromTracker
    ? none(
        "Brand analysis was not part of this audit: the project already tracks AI visibility.",
      )
    : await readBrandAnalysis(record, input.organizationId, run);
  if (brandAnalysis.running)
    return {
      ...base,
      state: "running",
      progress: "AI visibility checked; brand analysis is running.",
      ...empty,
      aiVisibilityNote: null,
    };

  const [results, sources] = await Promise.all([
    AiVisibilityService.getResults(
      aiResultsSchema.parse({ projectId, runId: run.id, limit: 50 }),
    ),
    AiVisibilityService.getSources(
      aiSourcesSchema.parse({
        projectId,
        runId: run.id,
        groupBy: "domain",
        limit: MAX_SOURCES,
      }),
    ),
  ]);
  const intelligence = await readPromptIntelligence(
    projectId,
    run,
    new Set(results.rows.map((row) => row.promptId)),
  );
  return {
    ...base,
    state: "ready",
    progress: null,
    aiVisibility: summarizeAnswers(projectId, run, results, sources),
    aiVisibilityNote: fromTracker
      ? "The audit did not run its own AI check because the project already tracks AI visibility; these are the latest finished Prompt Tracking results."
      : null,
    ...intelligence,
    brandAnalysis: brandAnalysis.brandAnalysis,
    brandAnalysisNote: brandAnalysis.brandAnalysisNote,
  };
}
