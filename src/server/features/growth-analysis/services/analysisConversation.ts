// The AI Agent's way into a growth analysis: a chat that starts with the stored
// result, and starter questions. Both are built by rules; no model is called.
import { env } from "cloudflare:workers";
import { getAgentByName } from "agents";
import { capitalize, firstBy, isTruthy } from "remeda";
import { countWindowRuns } from "@/server/features/ai-visibility/repositories/aiVisibilityMetricsRepository";
import { GrowthActionRepository } from "@/server/features/growth-actions/repositories/GrowthActionRepository";
import { GrowthAnalysisRepository } from "@/server/features/growth-analysis/repositories/GrowthAnalysisRepository";
import { GrowthAnalysisService } from "@/server/features/growth-analysis/services/GrowthAnalysisService";
import { GscConnectionRepository } from "@/server/features/gsc/repositories/GscConnectionRepository";
import { RankTrackingRepository } from "@/server/features/rank-tracking/repositories/RankTrackingRepository";
import type { SamChatAgent } from "@/server/features/sam/SamChatAgent";
import { SamSessionRepository } from "@/server/features/sam/SamSessionRepository";
import { AppError } from "@/server/lib/errors";
import { formatMcpCell } from "@/server/mcp/table";
import { buildDashboardUrl } from "@/server/mcp/urls";
import { SAM_SUGGESTIONS } from "@/shared/sam-suggestions";
import type {
  AnalysisStatus,
  GrowthAnalysisResult,
} from "@/types/schemas/growthAnalysis";
import { DAY_MS } from "./signalCandidate";

const MAX_TABLE_ROWS = 20;
const MAX_QUESTIONS = 4;
const MAX_QUESTION_TITLE_CHARS = 80;
// Enough to look past runs that are active, interrupted or skipped.
const RECENT_ANALYSES = 20;

const MISSING_REASONS = {
  empty: "no data in this analysis",
  missing: "not set up",
  failed: "could not be read",
};

const hasResult = (status: AnalysisStatus) =>
  status === "completed" || status === "partial";

const label = (value: string) => capitalize(value.replaceAll("_", " "));

/**
 * Stored text as one line of plain Markdown text. Titles and summaries can quote
 * third-party pages, so they must not add links, images or table cells. GFM also
 * links bare URLs, even escaped ones, so those lose their scheme and "www.".
 */
function plainText(text: string) {
  return formatMcpCell(text)
    .replace(/(?<![a-z])(?:https?:\/\/|www\.)/gi, "")
    .replace(/[\\`*_~[\]<>&#!]/g, "\\$&");
}

type Evidence = Awaited<ReturnType<typeof GrowthActionRepository.listEvidence>>;

/** The answers, engines and period behind an action, from its first AI evidence. */
function answerSample(evidence: Evidence, actionId: string) {
  const row = evidence.find(
    (item) =>
      item.actionId === actionId && item.sampleSize !== null && item.engines,
  );
  if (!row) return "—";
  const to = row.observedAt.slice(0, 10);
  const period = row.fromDate ? `${row.fromDate} to ${to}` : to;
  return `${row.sampleSize} ${row.sampleSize === 1 ? "answer" : "answers"}, ${plainText(row.engines ?? "")}, ${period}`;
}

function analysisMessage(
  projectId: string,
  { analysis, inputs, actions }: GrowthAnalysisResult,
  origin: string,
  evidence: Evidence,
) {
  const url = (actionId?: string) =>
    buildDashboardUrl(origin, `/p/${projectId}/actions`, {
      tab: "analysis",
      analysisId: analysis.id,
      actionId,
    });
  const used = inputs
    .filter((row) => row.status === "used")
    .map((row) => {
      const period = [row.fromDate, row.toDate].filter(Boolean).join(" to ");
      const answers =
        row.source === "ai_visibility" && row.rowCount !== null
          ? `: ${row.rowCount} answers`
          : "";
      return `- ${row.label}${period && ` (${period})`}${answers}`;
    });
  const missing = inputs.flatMap((row) =>
    row.status === "used"
      ? []
      : `- ${row.label} (${MISSING_REASONS[row.status]}): ${row.adds}`,
  );
  const more = actions.length - MAX_TABLE_ROWS;

  return [
    `## Growth analysis of ${analysis.createdAt.slice(0, 10)}`,
    `${label(analysis.trigger)} analysis. Status: ${label(analysis.status)}${
      analysis.partialReason ? ` (${label(analysis.partialReason)})` : ""
    }. [Open the analysis](${url()})`,
    analysis.summary && plainText(analysis.summary),
    "### Ranked actions",
    actions.length === 0
      ? "The analysis found no actions."
      : [
          "| Rank | Action | Type | Opportunity | Effort | Status | AI answers behind it |",
          "| --- | --- | --- | --- | --- | --- | --- |",
          ...actions
            .slice(0, MAX_TABLE_ROWS)
            .map(
              (row) =>
                `| ${row.rank} | [${plainText(row.title)}](${url(row.actionId)}) | ${label(row.type)} | ${label(row.opportunity)} | ${label(row.effort)} | ${label(row.status)} | ${answerSample(evidence, row.actionId)} |`,
            ),
        ].join("\n"),
    more > 0 && `${more} more in the analysis.`,
    "Findings from AI answers cover only the tracked prompts and engines listed, not all AI models.",
    "### Data used",
    used.join("\n") || "None.",
    "### Data missing",
    missing.join("\n") || "None.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export async function startAnalysisConversation(input: {
  projectId: string;
  userId: string;
  analysisId: string;
  origin: string;
}): Promise<{ sessionId: string }> {
  const { projectId, userId, analysisId, origin } = input;
  const result = await GrowthAnalysisService.get(projectId, analysisId);
  if (!result) throw new AppError("NOT_FOUND", "Analysis not found.");
  const { status, createdAt } = result.analysis;
  if (status === "queued" || status === "running")
    throw new AppError("CONFLICT", "This analysis is still running.");
  if (!hasResult(status))
    throw new AppError("VALIDATION_ERROR", "This analysis has no result.");

  const evidence = await GrowthActionRepository.listEvidence(projectId);
  const text = analysisMessage(projectId, result, origin, evidence);
  const session = await SamSessionRepository.createSession({
    projectId,
    userId,
    title: `Analysis of ${createdAt.slice(0, 10)}`,
  });
  if (!session)
    throw new AppError("INTERNAL_ERROR", "Failed to create chat session");
  try {
    const namespace =
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- env.d.ts declares the DO binding untyped; it is this class
      env.SAM_CHAT as unknown as DurableObjectNamespace<SamChatAgent>;
    const agent = await getAgentByName(namespace, session.id);
    // The default model answers a history that starts with an assistant
    // message (checked on 2026-12-03). If another model rejects it, import a
    // short user message first ("Show me the results of this analysis").
    await agent.importTranscript([
      {
        id: `analysis-${analysisId}`,
        role: "assistant",
        parts: [{ type: "text", text }],
      },
    ]);
  } catch (error) {
    await SamSessionRepository.archiveSession(session.id);
    throw error;
  }
  return { sessionId: session.id };
}

/** Only asks about data the project has; static questions fill the rest. */
export async function getAgentSuggestions(
  projectId: string,
): Promise<{ questions: string[] }> {
  const [analyses, actions, aiRuns, gsc, rankTrackers] = await Promise.all([
    GrowthAnalysisRepository.list(projectId, RECENT_ANALYSES),
    GrowthActionRepository.listActions(projectId),
    countWindowRuns({
      projectId,
      start: new Date(0).toISOString(),
      end: new Date(Date.now() + DAY_MS).toISOString(),
    }),
    GscConnectionRepository.getByProjectId(projectId),
    RankTrackingRepository.getConfigsForProject(projectId),
  ]);
  const topAction = firstBy(
    actions.filter(({ status }) => status === "proposed" || status === "open"),
    [(action) => action.score ?? 0, "desc"],
    (action) => action.id,
  );
  const title = topAction?.title.replace(/\s+/g, " ").trim() ?? "";
  const shortTitle =
    title.length > MAX_QUESTION_TITLE_CHARS
      ? `${title.slice(0, MAX_QUESTION_TITLE_CHARS - 1)}…`
      : title;

  const questions = [
    analyses.some((run) => hasResult(run.status)) &&
      "What should I do first from my latest analysis?",
    shortTitle && `How do I do "${shortTitle}"?`,
    aiRuns > 0 && "Where do competitors appear in AI answers and we don't?",
    gsc && "Which pages lost clicks recently?",
    rankTrackers.length > 0 && "Which tracked keywords dropped?",
    ...SAM_SUGGESTIONS.filter(
      (question) => gsc || !question.includes("Search Console"),
    ),
  ].filter(isTruthy);
  return { questions: questions.slice(0, MAX_QUESTIONS) };
}
