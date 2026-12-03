import { isNonNull } from "remeda";
import {
  recommendationIds,
  type StoredAction,
  type StoredSource,
} from "@/server/features/growth-actions/types";
import { SchemaMarkupRepository } from "@/server/features/schema-markup/repositories/SchemaMarkupRepository";

type RecheckResult = {
  outcome: NonNullable<StoredAction["recheckOutcome"]>;
  message: string | null;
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

/** What a schema check says about the action; null when there is no such check. */
export async function readSchemaOutcome(
  projectId: string,
  checkId: string,
  sources: StoredSource[],
): Promise<RecheckResult | "running" | null> {
  const check = await SchemaMarkupRepository.getCheck(projectId, checkId);
  if (!check) return null;
  if (check.status === "queued" || check.status === "running") return "running";

  const rec = await readSchemaTarget(projectId, sources);
  if (!rec) {
    return {
      outcome: "failed",
      message: "The schema recommendation no longer exists.",
    };
  }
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
  if (check.status === "failed") {
    return {
      outcome: "failed",
      message: "The check stopped before it finished. Try again.",
    };
  }

  // The check judges a page recommendation on exactly its own URL.
  const url = pageUrl ?? check.rootUrl;
  const pages = await SchemaMarkupRepository.listPages(projectId, checkId);
  const page = pages.find((row) => row.url === url);
  if (!page || page.status === "unreachable" || page.status === "pending") {
    return {
      outcome: "failed",
      message: `${url} could not be checked. ${page?.error ?? ""}`.trim(),
    };
  }
  return isResolved
    ? { outcome: "resolved", message: null }
    : {
        outcome: "still_detected",
        message: `The ${schemaType} markup is still missing or incomplete.`,
      };
}
