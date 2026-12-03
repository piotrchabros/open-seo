import { env } from "cloudflare:workers";
import type { BillingCustomerContext } from "@/server/billing/subscription";
import { ContentRepository } from "@/server/features/content/repositories/ContentRepository";
import { refreshRecommendationsQuietly } from "@/server/features/content/services/contentRecommendations";
import { ContentService } from "@/server/features/content/services/ContentService";
import { ContentTopicRepository } from "@/server/features/content-plan/repositories/ContentTopicRepository";
import { ContentTopicService } from "@/server/features/content-plan/services/ContentTopicService";
import {
  linkItemToTopic,
  rankTopicKeywords,
} from "@/server/features/content-plan/services/topicTitles";
import type { StoredTopic } from "@/server/features/content-plan/types";
import { GrowthActionRepository } from "@/server/features/growth-actions/repositories/GrowthActionRepository";
import { RECHECKABLE_STATUSES } from "@/server/features/growth-actions/repositories/growthActionRecheckWrites";
import type { ActionActor } from "@/server/features/growth-actions/types";
import { IndexNowService } from "@/server/features/indexnow/services/IndexNowService";
import { SchemaMarkupService } from "@/server/features/schema-markup/services/SchemaMarkupService";
import { AppError } from "@/server/lib/errors";
import { CONTENT_MAX_BRIEF_CHARS } from "@/types/schemas/content";
import { startGrowthJob } from "@/server/workflows/growthJobs";
import { listPageItems } from "./actionPageItems";
import { settleRecheck } from "./actionRecheckJob";
import { changeStatus } from "./changeStatus";
import { readRecheckScope } from "./recheckPages";
import { readSchemaTarget, readSignalSchemaTarget } from "./schemaRecheck";

type Customer = BillingCustomerContext & { projectId: string };
type Detail = Awaited<ReturnType<typeof readDetail>>;

async function readDetail(projectId: string, actionId: string) {
  const detail = await GrowthActionRepository.getActionDetail(
    projectId,
    actionId,
  );
  if (!detail) throw new AppError("NOT_FOUND", "Action not found.");
  return detail;
}

function assertActive({ action }: Detail) {
  if (action.status !== "open" && action.status !== "in_progress")
    throw new AppError(
      "CONFLICT",
      `This step needs an open action; this one is ${action.status}.`,
    );
}

/** Moves an open action to in progress; any other status stays as it is. */
async function markStarted(
  projectId: string,
  actionId: string,
  actor: ActionActor,
) {
  await changeStatus({
    projectId,
    actionIds: [actionId],
    to: "in_progress",
    actor,
  });
}

/** The topic the action belongs to, following merges; a loop ends the walk. */
async function topicOf(
  projectId: string,
  { action, sources }: Detail,
): Promise<StoredTopic | undefined> {
  const topics = await ContentTopicRepository.listTopics(projectId);
  let topic =
    topics.find((t) => t.actionId === action.id) ??
    topics.find((t) => sources.some((s) => s.topicId === t.id));
  const seen = new Set<string>();
  while (topic?.mergedIntoTopicId && !seen.has(topic.id)) {
    seen.add(topic.id);
    const next = topics.find((t) => t.id === topic?.mergedIntoTopicId);
    if (!next) break;
    topic = next;
  }
  return topic;
}

/**
 * The action's content item, created on first use without a model call. Of
 * two concurrent starts one item stays, and both return it.
 */
export async function startActionContent(input: {
  customer: Customer;
  actionId: string;
  actor: ActionActor;
}): Promise<{ itemId: string }> {
  const { customer, actionId, actor } = input;
  const { projectId } = customer;
  const detail = await readDetail(projectId, actionId);
  const { type, contentItemId } = detail.action;
  if (type !== "content" && type !== "optimize")
    throw new AppError(
      "VALIDATION_ERROR",
      "Only a content or optimize action starts content.",
    );
  if (contentItemId) {
    await markStarted(projectId, actionId, actor);
    return { itemId: contentItemId };
  }
  assertActive(detail);

  // Before createItem, so a failing brief leaves no item.
  const topic = await topicOf(projectId, detail);
  const topicDetail = topic
    ? await ContentTopicService.getTopic({
        projectId,
        organizationId: customer.organizationId,
        topicId: topic.id,
      })
    : undefined;
  const brief = topicDetail?.brief.markdown;

  const { itemId } = await ContentService.createItem(
    {
      customer,
      ...(type === "content"
        ? await articleSource(projectId, detail, topic)
        : await optimizeSource(projectId, detail)),
    },
    { forAction: true },
  );
  let winner: string | null = null;
  try {
    if (topic && topicDetail)
      await linkItemToTopic(
        customer,
        itemId,
        topic.id,
        rankTopicKeywords(topicDetail.keywords)[0]?.keyword,
      );
    if (brief)
      await ContentService.saveStep({
        customer,
        itemId,
        step: "brief",
        briefMarkdown: brief.slice(0, CONTENT_MAX_BRIEF_CHARS),
      });
    winner = await GrowthActionRepository.claimContentItem(
      projectId,
      actionId,
      itemId,
    );
  } finally {
    if (winner !== itemId)
      await ContentRepository.deleteItem(projectId, itemId);
  }
  if (!winner)
    throw new AppError("CONFLICT", "This action was closed in the meantime.");
  if (winner === itemId) {
    await markStarted(projectId, actionId, actor);
    // Last: it closes the write recommendation, and a sync would then start the
    // action as the system.
    await refreshRecommendationsQuietly(projectId);
  }
  return { itemId: winner };
}

async function articleSource(
  projectId: string,
  { action, targets }: Detail,
  topic: StoredTopic | undefined,
) {
  const promptId = targets.find((target) => target.promptId)?.promptId;
  if (promptId && (await ContentRepository.getPromptText(projectId, promptId)))
    return { origin: "prompt" as const, promptId };
  return {
    origin: "title" as const,
    title: (topic?.name ?? action.title).slice(0, 200),
  };
}

async function optimizeSource(projectId: string, { sources, targets }: Detail) {
  const pages = await listPageItems(projectId, sources, targets);
  const page = pages.find((row) => row.itemId) ?? pages.at(0);
  if (!page)
    throw new AppError(
      "VALIDATION_ERROR",
      "Add the page to optimize to this action first.",
    );
  return page.itemId
    ? { origin: "optimize" as const, revisesItemId: page.itemId }
    : { origin: "optimize" as const, sourceUrl: page.url };
}

/**
 * Sends the action's own page URLs for indexing. `skipped` holds the URLs that
 * were not submitted, `errors` the messages of failed hosts.
 */
export async function submitActionIndexing(input: {
  customer: Customer;
  actionId: string;
  urls: string[];
  confirmed: boolean;
  actor: ActionActor;
}): Promise<{ submitted: number; skipped: string[]; errors: string[] }> {
  const { customer, actionId } = input;
  const { projectId } = customer;
  if (!input.confirmed)
    throw new AppError("VALIDATION_ERROR", "Confirm the URLs to submit first.");
  const detail = await readDetail(projectId, actionId);
  if (detail.action.type !== "indexing")
    throw new AppError(
      "VALIDATION_ERROR",
      "Only an indexing action submits URLs.",
    );
  assertActive(detail);

  const urls = [...new Set(input.urls)];
  const pages = await listPageItems(projectId, detail.sources, detail.targets);
  if (urls.some((url) => !pages.some((page) => page.url === url)))
    throw new AppError(
      "VALIDATION_ERROR",
      "Only the pages of this action can be submitted.",
    );
  const chosen = pages.filter((page) => urls.includes(page.url));
  const itemIds = chosen.flatMap((page) => page.itemId ?? []);
  const plainUrls = chosen.flatMap((page) => (page.itemId ? [] : page.url));

  const skipped: string[] = [];
  const errors: string[] = [];
  if (itemIds.length > 0) {
    const result = await ContentService.requestIndexing({ customer, itemIds });
    errors.push(...result.errors);
    for (const { url, itemId } of chosen)
      if (itemId && result.skipped.includes(itemId)) skipped.push(url);
  }
  if (plainUrls.length > 0) {
    const result = await IndexNowService.submitUrls(customer, plainUrls);
    const failed = result.hosts.filter((host) => host.status === "failed");
    errors.push(...failed.map((host) => host.message));
    for (const url of plainUrls) {
      const host = URL.parse(url)?.hostname;
      if (
        result.skipped.includes(url) ||
        failed.some((row) => row.host === host)
      )
        skipped.push(url);
    }
  }

  const submitted = chosen.length - skipped.length;
  if (submitted > 0) await markStarted(projectId, actionId, input.actor);
  return { submitted, skipped, errors: [...new Set(errors)] };
}

/** Starts the action's one live re-check; the status only changes once it settles. */
export async function recheckAction(input: {
  customer: Customer;
  actionId: string;
  confirmed?: boolean;
}): Promise<{ started: true }> {
  const { customer, actionId } = input;
  const { projectId, organizationId } = customer;
  await settleRecheck(projectId, actionId);
  const { action, sources, targets } = await readDetail(projectId, actionId);
  if (action.type !== "technical" && action.type !== "schema")
    throw new AppError(
      "VALIDATION_ERROR",
      "Only a technical or schema action can be re-checked.",
    );
  if (!RECHECKABLE_STATUSES.includes(action.status))
    throw new AppError(
      "CONFLICT",
      `An action that is ${action.status} cannot be re-checked.`,
    );

  const recheckId = crypto.randomUUID();
  let start: () => Promise<unknown>;
  if (action.type === "technical") {
    const scope = await readRecheckScope(projectId, sources, targets);
    if (!scope?.canRecheck)
      throw new AppError(
        "VALIDATION_ERROR",
        "A page check cannot confirm this issue.",
      );
    start = () =>
      startGrowthJob(env, {
        kind: "actionRecheck",
        projectId,
        organizationId,
        subjectId: recheckId,
        actionId,
      });
  } else {
    const target =
      (await readSchemaTarget(projectId, sources)) ??
      readSignalSchemaTarget(action, targets);
    if (!target)
      throw new AppError(
        "VALIDATION_ERROR",
        "A page check cannot confirm this action.",
      );
    if (!input.confirmed)
      throw new AppError(
        "VALIDATION_ERROR",
        "Confirm the re-check first: it may use rendering credits.",
      );
    start = async () => {
      const { checkId } = await SchemaMarkupService.startCheck({
        customer,
        mode: "page",
        url: target.url,
      });
      await GrowthActionRepository.replaceRecheckId(
        projectId,
        actionId,
        recheckId,
        checkId,
      );
    };
  }

  const claimed = await GrowthActionRepository.claimRecheck(
    projectId,
    actionId,
    recheckId,
    new Date().toISOString(),
  );
  if (!claimed)
    throw new AppError("CONFLICT", "A re-check is already running.");
  try {
    await start();
  } catch (error) {
    await GrowthActionRepository.releaseRecheck(projectId, actionId, recheckId);
    throw error;
  }
  return { started: true };
}
