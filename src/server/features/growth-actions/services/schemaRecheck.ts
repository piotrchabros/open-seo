import { isNonNull } from "remeda";
import type { growthActionTargets } from "@/db/schema";
import {
  recommendationIds,
  type StoredAction,
  type StoredSource,
} from "@/server/features/growth-actions/types";
import { SchemaMarkupRepository } from "@/server/features/schema-markup/repositories/SchemaMarkupRepository";
import { isHome } from "@/server/lib/readiness/checks";
import { pagePassesType } from "@/server/lib/schema-org/rules";
import { actionUrlKey, schemaTypeOfKey } from "@/shared/action-keys";
import type { SchemaHistoryPage } from "@/types/schemas/schemaMarkup";

type StoredTarget = typeof growthActionTargets.$inferSelect;
type RecheckResult = {
  outcome: NonNullable<StoredAction["recheckOutcome"]>;
  message: string | null;
};

const STOPPED: RecheckResult = {
  outcome: "failed",
  message: "The check stopped before it finished. Try again.",
};

/** The recommendation a schema action's re-check is about, with the URL to check; an unresolved one first. */
export async function readSchemaTarget(
  projectId: string,
  sources: StoredSource[],
) {
  const rows = await Promise.all(
    recommendationIds(sources).schemaIds.map((id) =>
      SchemaMarkupRepository.getRecommendation(projectId, id),
    ),
  );
  const found = rows.filter(isNonNull);
  const rec = found.find((row) => row.stage !== "resolved") ?? found.at(0);
  return rec ? { ...rec, url: rec.pageUrl ?? rec.sourceRootUrl } : null;
}

/**
 * The type and URL to check for an action without a recommendation. Null when
 * one check, which reads that URL and its home page, would miss a target page.
 */
export function readSignalSchemaTarget(
  action: StoredAction,
  targets: StoredTarget[],
) {
  const schemaType = schemaTypeOfKey(action.dedupeKey);
  const urls = pageUrls(targets);
  const url = urls.find((page) => !isHome(new URL(page))) ?? urls.at(0);
  if (!schemaType || !url) return null;
  const read = isHome(new URL(url))
    ? [actionUrlKey(url)]
    : [url, new URL("/", url).href].map(actionUrlKey);
  const readsAll = urls.every((page) => read.includes(actionUrlKey(page)));
  return readsAll ? { schemaType, url } : null;
}

const pageUrls = (targets: StoredTarget[]) =>
  targets.flatMap((target) =>
    target.kind === "page" && target.url ? [target.url] : [],
  );

const isRead = (page: SchemaHistoryPage | undefined) =>
  page !== undefined &&
  page.status !== "unreachable" &&
  page.status !== "pending";

/** Read at its own URL: a page that redirects to another one has an error. */
const isReadInPlace = (page: SchemaHistoryPage | undefined) =>
  isRead(page) && page?.error === null;

const unreadResult = (
  url: string,
  page: SchemaHistoryPage | undefined,
): RecheckResult => ({
  outcome: "failed",
  message: `${url} could not be checked. ${page?.error ?? ""}`.trim(),
});

/** What a schema check says about the action; null when there is no such check. */
export async function readSchemaOutcome(
  action: StoredAction,
  checkId: string,
  sources: StoredSource[],
  targets: StoredTarget[],
): Promise<RecheckResult | "running" | null> {
  const { projectId } = action;
  const check = await SchemaMarkupRepository.getCheck(projectId, checkId);
  if (!check) return null;
  if (check.status === "queued" || check.status === "running") return "running";

  const rec = await readSchemaTarget(projectId, sources);
  if (!rec) return readSignalOutcome(action, check, sources, targets);
  const { schemaType, pageUrl } = rec;
  // A check leaves a resolved recommendation alone and raises a new one when
  // the markup is missing again.
  const isResolved =
    rec.stage === "resolved" &&
    !(await SchemaMarkupRepository.listUnresolved(projectId, rec.domain)).some(
      (row) => row.schemaType === schemaType && row.pageUrl === pageUrl,
    );
  // First, because a site-wide recommendation can pass on the home page while
  // the page itself is unreachable.
  if (isResolved && (rec.resolvedAt ?? "") >= check.createdAt) {
    return { outcome: "resolved", message: null };
  }
  if (check.status === "failed") return STOPPED;

  // The check judges a page recommendation on exactly its own URL.
  const url = pageUrl ?? check.rootUrl;
  const pages = await SchemaMarkupRepository.listPages(projectId, checkId);
  const page = pages.find((row) => row.url === url);
  const canJudge = pageUrl ? isReadInPlace(page) : isRead(page);
  if (!canJudge) return unreadResult(url, page);
  return isResolved
    ? { outcome: "resolved", message: null }
    : stillDetected(schemaType);
}

const stillDetected = (schemaType: string): RecheckResult => ({
  outcome: "still_detected",
  message: `The ${schemaType} markup is still missing or incomplete.`,
});

/** Without a recommendation, only markup found on every target page resolves. */
async function readSignalOutcome(
  action: StoredAction,
  check: { id: string; status: string; createdAt: string },
  sources: StoredSource[],
  targets: StoredTarget[],
): Promise<RecheckResult> {
  const schemaType = schemaTypeOfKey(action.dedupeKey);
  const urls = pageUrls(targets);
  if (!schemaType || urls.length === 0) {
    return {
      outcome: "failed",
      message: "This action no longer has a page to check.",
    };
  }
  if (check.status === "failed") return STOPPED;
  // The check may be read days later, and resolving now would hide what was
  // found since.
  if (
    sources.some(
      (source) =>
        source.state === "open" && source.lastSeenAt > check.createdAt,
    )
  ) {
    return {
      outcome: "failed",
      message: "The problem was reported again during the re-check. Try again.",
    };
  }

  const pages = await SchemaMarkupRepository.listPages(
    action.projectId,
    check.id,
  );
  const checked = urls.map((url) => ({
    url,
    page: pages.find((row) => actionUrlKey(row.url) === actionUrlKey(url)),
  }));
  const unread = checked.find(({ page }) => !isReadInPlace(page));
  if (unread) return unreadResult(unread.url, unread.page);
  return checked.every(({ page }) => page && pagePassesType(page, schemaType))
    ? { outcome: "resolved", message: null }
    : stillDetected(schemaType);
}
