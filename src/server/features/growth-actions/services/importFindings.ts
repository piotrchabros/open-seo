import { groupBy, sortBy, uniqueBy } from "remeda";
import {
  listTopCitedPages,
  listWindowCitingAnswers,
} from "@/server/features/ai-visibility/repositories/aiResultsWindowRepository";
import {
  getPromptBrandTallies,
  listPromptAnswerEngines,
} from "@/server/features/ai-visibility/repositories/aiVisibilityMetricsRepository";
import { BrandAnalysisRepository } from "@/server/features/brand-analysis/repositories/BrandAnalysisRepository";
import { ContentRepository } from "@/server/features/content/repositories/ContentRepository";
import { ContentPlanRepository } from "@/server/features/content-plan/repositories/ContentPlanRepository";
import { GrowthActionImportRepository } from "@/server/features/growth-actions/repositories/growthActionImportRepository";
import { GrowthActionRepository } from "@/server/features/growth-actions/repositories/GrowthActionRepository";
import type {
  ActionCandidate,
  CandidateSource,
} from "@/server/features/growth-actions/types";
import { ProjectContextRepository } from "@/server/features/project-context/repositories/ProjectContextRepository";
import { PromptClassificationRepository } from "@/server/features/prompt-intelligence/repositories/PromptClassificationRepository";
import { normalizeUrl } from "@/server/lib/audit/url-utils";
import { actionUrlKey } from "@/shared/action-keys";
import { aiEngineList } from "@/shared/ai-visibility";
import { aiDayWindow } from "@/shared/ai-visibility-metrics";
import { auditCandidates, auditHost, MAX_TARGETS } from "./auditFindings";
import { brandStatementCandidates } from "./brandStatementFindings";
import {
  citationsByUrlKey,
  citedPageCandidates,
  outreachUrlKeys,
} from "./citedPageFindings";
import {
  contentCandidates,
  contentSourceKey,
  isLive,
  optimizeUrlsToCheck,
  type PromptVisibility,
} from "./contentFindings";
import { schemaCandidates, schemaSourceKey } from "./schemaFindings";
import { topicCandidates } from "./topicFindings";

const DAY_MS = 86_400_000;
const WINDOW_DAYS = 28;
const CITED_WINDOW_DAYS = 90;
const MAX_CITED_PAGES = 1000;
const MAX_URL_HOPS = 5;
// Which source's text, effort and factors an action shows.
const STATE_RANK: Record<CandidateSource["state"], number> = {
  open: 0,
  closed: 1,
  resolved: 2,
  withdrawn: 2,
};

type UrlMove = Awaited<
  ReturnType<typeof GrowthActionImportRepository.listUrlMoves>
>[number];
type Tally = Awaited<ReturnType<typeof getPromptBrandTallies>>[number];

/**
 * The state of every content, schema, audit, cited page, topic and brand
 * statement finding the project can judge, as action candidates. A finding
 * that is not returned has no verdict; it was not withdrawn. Rules only: no
 * model and no provider call. `publishedAt` dates each live content item.
 */
export async function importFindings(projectId: string): Promise<{
  candidates: ActionCandidate[];
  publishedAt: Map<string, string>;
}> {
  const [
    storedActions,
    sources,
    contentRows,
    schemaRows,
    citedRows,
    audits,
    items,
    prompts,
    keyPages,
    topics,
    brandRuns,
  ] = await Promise.all([
    GrowthActionRepository.listActions(projectId),
    GrowthActionRepository.listSources(projectId),
    GrowthActionImportRepository.listContentFindings(projectId),
    GrowthActionImportRepository.listSchemaFindings(projectId),
    GrowthActionImportRepository.listCitedPageFindings(projectId),
    GrowthActionImportRepository.listCompletedAudits(projectId),
    ContentRepository.listForRules(projectId),
    PromptClassificationRepository.listForProject(projectId),
    ProjectContextRepository.listKeyPages(projectId),
    ContentPlanRepository.listActionTopics(projectId),
    BrandAnalysisRepository.listRuns(projectId),
  ]);

  const actions = sortBy(storedActions, (action) => action.dedupeKey);
  const keyByActionId = new Map(actions.map((a) => [a.id, a.dedupeKey]));
  const known = new Map(sources.map((source) => [source.sourceKey, source]));
  const storedSource = (sourceKey: string) => known.get(sourceKey);
  const dedupeKeyOf = (sourceKey: string) =>
    keyByActionId.get(known.get(sourceKey)?.actionId ?? "");

  const newestAudits = newestPerHost(audits);
  const auditIds = newestAudits.map((audit) => audit.id);
  // Only a new key needs the redirects, so a steady-state sync never reads them.
  const needsMoves =
    contentRows.some(
      (row) =>
        row.status !== "done" &&
        (row.itemPublicationUrl ?? row.url) !== null &&
        !known.has(contentSourceKey(row)),
    ) ||
    schemaRows.some(
      (row) =>
        row.stage !== "recheck" &&
        row.pageUrl !== null &&
        !known.has(schemaSourceKey(row)),
    );
  const window = visibilityWindow(WINDOW_DAYS);
  const answerWindow = { projectId, ...aiDayWindow(window.from, window.to) };
  const needsVisibility = contentRows.some((row) => row.promptId !== null);
  // Newest first. Older runs did not record whether they audited statements.
  const brandRun = brandRuns.find(
    (run) => run.status === "completed" && run.consistencyAudited !== false,
  );
  const [
    counts,
    pages,
    reads,
    moves,
    tallies,
    engines,
    citations,
    cited,
    statements,
  ] = await Promise.all([
    GrowthActionImportRepository.getIssueCounts(projectId, auditIds),
    GrowthActionImportRepository.listIssuePages(projectId, auditIds),
    GrowthActionImportRepository.listFetchOutcomes(projectId, auditIds),
    needsMoves
      ? GrowthActionImportRepository.listUrlMoves(projectId, auditIds)
      : [],
    needsVisibility ? getPromptBrandTallies(answerWindow) : [],
    needsVisibility ? listPromptAnswerEngines(answerWindow) : [],
    ContentRepository.citationCounts(
      projectId,
      optimizeUrlsToCheck(contentRows, { items, storedSource }),
    ),
    loadPageCitations(projectId, outreachUrlKeys(citedRows)),
    brandRun
      ? BrandAnalysisRepository.listStatements(projectId, brandRun.id)
      : [],
  ]);

  const keyPageKeys = new Set(
    keyPages.map((page) => actionUrlKey(page.url) ?? page.url),
  );
  const priorities = new Map(
    prompts.map((prompt) => [
      prompt.id,
      prompt.override?.priority ?? prompt.classification?.priority ?? null,
    ]),
  );
  const talliesByPrompt = groupBy(tallies, (row) => row.promptId);
  const enginesByPrompt = groupBy(engines, (row) => row.promptId);
  const shared = {
    projectId,
    dedupeKeyOf,
    keyPageKeys,
    urlKeyOf: urlKeyResolver(moves),
  };

  const candidates = [
    ...contentCandidates({
      ...shared,
      rows: contentRows,
      items,
      actions,
      storedSource,
      priorityOf: (promptId) => priorities.get(promptId) ?? null,
      visibilityOf: (promptId) =>
        promptVisibility(talliesByPrompt[promptId] ?? []),
      enginesOf: (promptId) =>
        aiEngineList(
          (enginesByPrompt[promptId] ?? []).map((row) => row.engine),
        ) || null,
      citations,
      window,
    }),
    ...schemaCandidates({ ...shared, rows: schemaRows }),
    ...citedPageCandidates({
      projectId,
      dedupeKeyOf,
      rows: citedRows,
      ...cited,
      prompts: prompts
        .filter((prompt) => !prompt.archived)
        .map(({ id, text }) => ({
          id,
          text,
          priority: priorities.get(id) ?? null,
        })),
    }),
    ...auditCandidates({
      ...shared,
      audits: newestAudits,
      counts,
      pages: sortBy(pages, (page) => page.pageUrl),
      fetches: reads,
      knownSources: sources.filter((source) => source.kind === "audit_issue"),
    }),
    ...topicCandidates({ projectId, topics, actions, items, storedSource }),
    ...brandStatementCandidates({
      projectId,
      auditedAt: brandRun?.completedAt ?? null,
      // The run's window end is exclusive.
      window: brandRun
        ? {
            from: utcDay(Date.parse(brandRun.windowStart)),
            to: utcDay(Date.parse(brandRun.windowEnd) - 1),
          }
        : null,
      statements,
      actions,
      stored: sources.filter((source) => source.kind === "brand_statement"),
      archivedPromptIds: new Set(
        prompts.flatMap((prompt) => (prompt.archived ? [prompt.id] : [])),
      ),
      priorityOf: (promptId) => priorities.get(promptId) ?? null,
    }),
  ];

  // A finding nobody imported yet counts only while it is reported, or when a
  // person dismissed it. One marked done joins an action but never creates one.
  const actionKeys = new Set(keyByActionId.values());
  const counted = candidates.filter((candidate) =>
    candidate.sources.every(
      (source) =>
        known.has(source.sourceKey) ||
        source.state === "open" ||
        source.closedAs === "dismissed" ||
        (source.closedAs === "done" && actionKeys.has(candidate.dedupeKey)),
    ),
  );
  return {
    candidates: mergeByKey(counted),
    publishedAt: new Map(
      items.flatMap(({ id, status, publishedAt }) =>
        isLive(status) && publishedAt ? [[id, publishedAt] as const] : [],
      ),
    ),
  };
}

const utcDay = (time: number) => new Date(time).toISOString().slice(0, 10);

/** The last `days` UTC days, today included, as on the AI visibility pages. */
function visibilityWindow(days: number) {
  const now = Date.now();
  return { from: utcDay(now - (days - 1) * DAY_MS), to: utcDay(now) };
}

/**
 * How often AI answers cite the given pages. One answer is enough here, so a
 * proposed page does not flap around the two that bring it into scope.
 */
async function loadPageCitations(projectId: string, urlKeys: Set<string>) {
  const { from, to } = visibilityWindow(CITED_WINDOW_DAYS);
  const { start, end } = aiDayWindow(from, to);
  const pages =
    urlKeys.size > 0
      ? await listTopCitedPages({
          projectId,
          start,
          end,
          minAnswers: 1,
          limit: MAX_CITED_PAGES,
        })
      : [];
  const wanted = pages.filter((page) =>
    urlKeys.has(actionUrlKey(page.url) ?? ""),
  );
  const answers = await listWindowCitingAnswers(
    { projectId, start, end },
    wanted.map((page) => page.url),
  );
  return {
    citations: citationsByUrlKey(wanted, answers),
    citationsComplete: pages.length < MAX_CITED_PAGES,
    from,
  };
}

/** The newest completed audit of each host. */
export function newestPerHost(
  audits: Awaited<
    ReturnType<typeof GrowthActionImportRepository.listCompletedAudits>
  >,
) {
  const completed = audits.flatMap(({ completedAt, ...audit }) =>
    completedAt ? [{ ...audit, completedAt }] : [],
  );
  return uniqueBy(
    sortBy(
      completed,
      [(audit) => audit.completedAt, "desc"],
      (audit) => audit.id,
    ),
    (audit) => auditHost(audit.startUrl) ?? audit.id,
  );
}

/** `actionUrlKey` of where a page ends up after redirects and canonicals. */
export function urlKeyResolver(moves: UrlMove[]) {
  const next = new Map<string, string>();
  for (const move of sortBy(moves, (row) => row.url)) {
    const from = actionUrlKey(move.url);
    const target = normalizeUrl(
      move.redirectUrl ?? move.canonicalUrl ?? move.url,
      move.url,
    );
    const to = target && actionUrlKey(target);
    if (!from || !to || from === to || next.has(from)) continue;
    // A canonical on another host does not make this page someone else's.
    if (!move.redirectUrl && auditHost(target) !== auditHost(move.url)) {
      continue;
    }
    next.set(from, to);
  }
  return (url: string): string | null => {
    let key = actionUrlKey(url);
    const seen = new Set<string>();
    while (key && seen.size < MAX_URL_HOPS) {
      seen.add(key);
      const target = next.get(key);
      if (!target || seen.has(target)) break;
      key = target;
    }
    return key;
  };
}

const mentionRate = (row: Tally) => row.mentions / row.answered;

/** Own and best competitor mention rate; a brand without answers is unknown. */
export function promptVisibility(tallies: Tally[]): PromptVisibility {
  const answered = tallies.filter((row) => row.answered > 0);
  // Two own rows exist only after the project's domain changed.
  const [own] = sortBy(
    answered.filter((row) => row.own),
    [(row) => row.answered, "desc"],
    (row) => row.domain,
  );
  const [leader] = sortBy(
    answered.filter((row) => !row.own),
    [mentionRate, "desc"],
    (row) => row.domain,
  );
  return {
    answers: own?.answered ?? 0,
    own: own ? mentionRate(own) : null,
    leader: leader
      ? { domain: leader.domain, rate: mentionRate(leader) }
      : null,
  };
}

/** One candidate per key, in an order that depends only on the data. */
export function mergeByKey(candidates: ActionCandidate[]): ActionCandidate[] {
  const groups = Object.values(groupBy(candidates, (row) => row.dedupeKey));
  return sortBy(groups, ([first]) => first.dedupeKey).map((group) => {
    const rankOf = (row: ActionCandidate) => STATE_RANK[row.sources[0].state];
    const ranked = sortBy(group, rankOf, (row) => row.sources[0].sourceKey);
    // A solved or closed source must not rate one that is still open.
    const peers = ranked.filter((row) => rankOf(row) === rankOf(ranked[0]));
    const known = (factor: keyof ActionCandidate["factors"]) =>
      peers.find((row) => row.factors[factor] !== null)?.factors[factor] ??
      null;
    const itemIds = ranked.flatMap((row) => row.contentItemId ?? []);
    return {
      ...ranked[0],
      factors: {
        demand: known("demand"),
        gap: known("gap"),
        business: known("business"),
      },
      contentItemId: sortBy(itemIds, (id) => id)[0],
      sources: ranked.flatMap((row) => row.sources),
      targets: uniqueBy(
        ranked.flatMap((row) => row.targets),
        (target) => target.targetKey,
      ).slice(0, MAX_TARGETS),
      evidence: uniqueBy(
        ranked.flatMap((row) => row.evidence),
        (row) => row.evidenceKey,
      ).map((row, position) => ({ ...row, position })),
    };
  });
}
