// Pure: turns checked cited pages into outreach candidates, one per page.
import { sortBy, uniqueBy } from "remeda";
import type {
  listTopCitedPages,
  listWindowCitingAnswers,
} from "@/server/features/ai-visibility/repositories/aiResultsWindowRepository";
import type { GrowthActionImportRepository } from "@/server/features/growth-actions/repositories/growthActionImportRepository";
import type {
  ActionCandidate,
  CandidateEvidence,
  CandidateTarget,
} from "@/server/features/growth-actions/types";
import { actionKeyOutreach, actionUrlKey } from "@/shared/action-keys";
import { AI_ENGINE_LABELS, aiEngineList } from "@/shared/ai-visibility";
import type { ActionSourceState } from "@/types/schemas/growthActions";
import { clamp } from "./auditFindings";

const SMALL_SAMPLE_ANSWERS = 10;
const MAX_PROMPT_TARGETS = 10;
const MAX_NAMED_COMPETITORS = 5;
const MAX_ANSWERS = 3;

type CitedPageRow = Awaited<
  ReturnType<typeof GrowthActionImportRepository.listCitedPageFindings>
>[number];
type TopCitedPage = Awaited<ReturnType<typeof listTopCitedPages>>[number];
type CitingAnswer = Awaited<ReturnType<typeof listWindowCitingAnswers>>[number];

type PageCitations = {
  answers: number;
  lastCitedAt: string;
  /** The newest answer per url spelling, prompt and engine. */
  citing: CitingAnswer[];
};
/** A prompt that is still asked; `priority` is 1 to 5. */
type CitingPrompt = { id: string; text: string; priority: number | null };

const STEPS =
  '1. Open the page and look for your brand by hand, also behind filters and "load more" buttons.\n2. Find the author, the editor or the form for adding a company.\n3. Ask them to add your brand, and give the facts their readers need to compare it with the companies already listed.\n4. When they have updated the page, check it again in Prompt Tracking, under Citations, Brand check.';

/** What the last check says. Null when it says nothing about the brand. */
function checkedState(row: CitedPageRow): ActionSourceState | null {
  if (row.class !== "listicle" && row.class !== "directory") return "withdrawn";
  // An unreadable page is never evidence that the brand is missing.
  if (row.checkStatus !== "checked" || row.brandPresent === null) return null;
  if (row.brandPresent) return "resolved";
  return row.competitors.length > 0 ? "open" : "withdrawn";
}

/** Pages whose citations decide whether outreach is worth proposing. */
export function outreachUrlKeys(rows: CitedPageRow[]): Set<string> {
  return new Set(
    rows.flatMap((row) => (checkedState(row) === "open" ? [row.urlKey] : [])),
  );
}

/** Citations per `actionUrlKey`, from rows that group urls only roughly. */
export function citationsByUrlKey(
  pages: TopCitedPage[],
  answers: CitingAnswer[],
): Map<string, PageCitations> {
  const byKey = new Map<string, PageCitations>();
  for (const page of pages) {
    const urlKey = actionUrlKey(page.url);
    if (!urlKey) continue;
    const seen = byKey.get(urlKey);
    byKey.set(urlKey, {
      // One answer can cite two spellings of a page, so a sum could overstate.
      answers: Math.max(page.answers, seen?.answers ?? 0),
      lastCitedAt:
        seen && seen.lastCitedAt > page.lastCitedAt
          ? seen.lastCitedAt
          : page.lastCitedAt,
      citing: seen?.citing ?? [],
    });
  }
  for (const answer of answers) {
    byKey.get(actionUrlKey(answer.url) ?? "")?.citing.push(answer);
  }
  return byKey;
}

type CitedPageInput = {
  projectId: string;
  rows: CitedPageRow[];
  /** The stored action's key for a known source key, so keys stay sticky. */
  dedupeKeyOf: (sourceKey: string) => string | undefined;
  citations: Map<string, PageCitations>;
  /** False when the citation list was cut off, so a missing page is unknown. */
  citationsComplete: boolean;
  prompts: CitingPrompt[];
  /** First day of the citation window. */
  from: string;
};

function competitorNames({ competitors }: CitedPageRow): string {
  const names = competitors
    .slice(0, MAX_NAMED_COMPETITORS)
    .map((competitor) => competitor.name);
  const more = competitors.length - names.length;
  return names.join(", ") + (more > 0 ? ` and ${more} more` : "");
}

// Prompts only: a page target is measured in the user's own Search Console.
function targetsOf(prompts: CitingPrompt[]): CandidateTarget[] {
  return prompts.slice(0, MAX_PROMPT_TARGETS).map((prompt) => ({
    kind: "prompt",
    targetKey: `prompt:${prompt.id}`,
    label: prompt.text,
    promptId: prompt.id,
    url: null,
    keyword: null,
  }));
}

/**
 * The newest answers of the most important prompts. The key is the prompt and
 * engine, so a newer answer replaces the stored one instead of adding a row.
 */
function answerEvidence(
  sourceKey: string,
  citations: PageCitations,
  prompts: CitingPrompt[],
  projectId: string,
): CandidateEvidence[] {
  const answers = prompts.flatMap((prompt) =>
    uniqueBy(
      sortBy(
        citations.citing.filter((answer) => answer.promptId === prompt.id),
        (answer) => answer.engine,
        [(answer) => answer.answeredAt, "desc"],
        (answer) => answer.observationId,
      ),
      (answer) => answer.engine,
    ).map((answer) => ({ ...answer, prompt })),
  );
  return answers.slice(0, MAX_ANSWERS).map((answer, i) => ({
    evidenceKey: `answer:${answer.promptId}:${answer.engine}:${sourceKey}`,
    sourceKey,
    position: 2 + i,
    kind: "answer",
    label: answer.prompt.text.slice(0, 300),
    valueText: "Cites this page",
    provenance: "measured",
    fromDate: null,
    observedAt: answer.answeredAt,
    sampleSize: null,
    engines: AI_ENGINE_LABELS[answer.engine],
    href: `/p/${projectId}/ai-visibility/prompts/${answer.promptId}`,
    observationId: answer.observationId,
  }));
}

function evidenceOf(
  row: CitedPageRow,
  sourceKey: string,
  citations: PageCitations,
  prompts: CitingPrompt[],
  input: CitedPageInput,
): CandidateEvidence[] {
  return [
    {
      evidenceKey: `page:${sourceKey}`,
      sourceKey,
      position: 0,
      kind: "page",
      label: (row.title || row.url).slice(0, 300),
      valueText: `Names ${competitorNames(row)}, not your brand`,
      provenance: "measured",
      fromDate: null,
      observedAt: row.checkedAt ?? row.updatedAt,
      sampleSize: null,
      engines: null,
      href: row.url,
    },
    {
      evidenceKey: `answers:${sourceKey}`,
      sourceKey,
      position: 1,
      kind: "metric",
      label: "AI answers that cite this page",
      valueText: `Cited in ${citations.answers} ${citations.answers === 1 ? "answer" : "answers"}`,
      provenance: "measured",
      fromDate: input.from,
      observedAt: citations.lastCitedAt,
      sampleSize: citations.answers,
      engines:
        aiEngineList(citations.citing.map((answer) => answer.engine)) || null,
      href: `/p/${input.projectId}/ai-visibility?tab=citations`,
    },
    ...answerEvidence(sourceKey, citations, prompts, input.projectId),
  ];
}

function candidateOf(
  row: CitedPageRow,
  input: CitedPageInput,
): ActionCandidate | null {
  const citations = input.citations.get(row.urlKey);
  let state = checkedState(row);
  if (state === "open" && !citations) {
    state = input.citationsComplete ? "withdrawn" : null;
  }
  if (!state) return null;

  const sourceKey = `cited:${row.urlKey}`;
  const label = `Get your brand listed on ${row.domain}: ${row.title || row.url}`;
  const citingIds = new Set(citations?.citing.map((answer) => answer.promptId));
  const prompts = sortBy(
    input.prompts.filter((prompt) => citingIds.has(prompt.id)),
    [(prompt) => prompt.priority ?? 0, "desc"],
    (prompt) => prompt.id,
  );
  const priority = prompts[0]?.priority ?? null;

  return {
    dedupeKey: input.dedupeKeyOf(sourceKey) ?? actionKeyOutreach(row.urlKey),
    type: "outreach",
    theme: "Outreach",
    title: label.slice(0, 200),
    reason: `AI answers cite this ${row.class === "directory" ? "directory" : "list"}. It names ${competitorNames(row)}, but not your brand.`,
    steps: `Page to approach: ${row.url}\n${STEPS}`,
    effort: "medium",
    factors: {
      demand: citations ? clamp(citations.answers / 20) : null,
      gap: 1,
      business: priority === null ? null : clamp(priority / 5),
    },
    smallSample:
      citations !== undefined && citations.answers < SMALL_SAMPLE_ANSWERS,
    sources: [
      {
        sourceKey,
        kind: "cited_page",
        state,
        closedAs: null,
        label: label.slice(0, 300),
        seenAt: row.updatedAt,
        contentRecommendationId: null,
        schemaRecommendationId: null,
        auditId: null,
        issueType: null,
        citedPageId: row.id,
      },
    ],
    targets: targetsOf(prompts),
    evidence: citations
      ? evidenceOf(row, sourceKey, citations, prompts, input)
      : [],
  };
}

export function citedPageCandidates(input: CitedPageInput): ActionCandidate[] {
  return input.rows.flatMap((row) => candidateOf(row, input) ?? []);
}
