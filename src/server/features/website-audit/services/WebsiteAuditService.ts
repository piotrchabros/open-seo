import {
  recordToStartData,
  type WebsiteAuditRecord,
} from "@/server/features/website-audit/repositories/websiteAuditRecord";
import { getArchitecturePart } from "@/server/features/website-audit/services/websiteAuditArchitecture";
import { getDigestDetails } from "@/server/features/website-audit/services/websiteAuditDetails";
import { getDigest } from "@/server/features/website-audit/services/websiteAuditDigest";
import { buildFindings } from "@/server/features/website-audit/services/websiteAuditFindings";
import { getPagesPart } from "@/server/features/website-audit/services/websiteAuditPages";
import {
  estimateWebsiteAudit,
  startWebsiteAudit,
} from "@/server/features/website-audit/services/websiteAuditStart";
import {
  getVisibilityPart,
  resolveWebsiteAuditRecord,
} from "@/server/features/website-audit/services/websiteAuditVisibilityRead";
import { AppError } from "@/server/lib/errors";
import type { WebsiteAuditFindings } from "@/types/schemas/websiteAudit";

type ReadInput = {
  projectId: string;
  organizationId: string;
  websiteAuditId?: string;
  siteAuditId?: string;
  readinessAuditId?: string;
};

/**
 * The stored website audit a read covers and the crawl and readiness check it
 * points at. Ids given explicitly win; without a record each falls back to the
 * project's latest run.
 */
async function resolveWebsiteAuditIds(input: ReadInput) {
  const record = await resolveWebsiteAuditRecord(input.projectId, input);
  if (record && !record.siteAuditId && !input.siteAuditId)
    throw new AppError("NOT_FOUND", "This website audit's crawl was deleted.");
  return {
    record,
    siteAuditId: input.siteAuditId ?? record?.siteAuditId ?? undefined,
    readinessAuditId:
      input.readinessAuditId ?? record?.readinessAuditId ?? undefined,
  };
}

/** Every ranked keyword the audit stored, the shown ones and the rest. */
function storedRankedKeywords(record: WebsiteAuditRecord | null) {
  return (record?.keywords ?? []).flatMap((k) =>
    (k.kind === "ranked" || k.kind === "ranked_more") && k.position !== null
      ? [
          {
            keyword: k.keyword,
            position: k.position,
            searchVolume: k.searchVolume,
            url: k.url ?? "",
            etv: k.etv,
          },
        ]
      : [],
  );
}

async function readArchitecture(input: ReadInput) {
  const { record, ...ids } = await resolveWebsiteAuditIds(input);
  return getArchitecturePart({
    ...input,
    ...ids,
    websiteAuditId: record?.id ?? null,
    rankedKeywords: storedRankedKeywords(record),
  });
}

async function readDigest(input: ReadInput & { language: string }) {
  const { record, ...ids } = await resolveWebsiteAuditIds(input);
  if (!record) return getDigest({ ...input, ...ids });
  const { security, errors, visibility } = recordToStartData(record);
  return getDigest({
    ...input,
    ...ids,
    record: {
      websiteAuditId: record.id,
      security,
      errors,
      rankedKeywords: visibility.rankedKeywords ?? [],
    },
  });
}

/**
 * Section 1.2 of the report, built from the other parts. Running while any
 * of them runs, so the counts are never taken from half an audit.
 */
async function readFindings(
  input: ReadInput & { language: string },
): Promise<WebsiteAuditFindings> {
  const { siteAuditId, readinessAuditId } = await resolveWebsiteAuditIds(input);
  const [digest, details, visibility, architecture] = await Promise.all([
    readDigest(input),
    getDigestDetails({ ...input, siteAuditId, readinessAuditId }),
    getVisibilityPart(input),
    readArchitecture(input),
  ]);
  const base = {
    websiteAuditId: digest.websiteAuditId,
    siteAuditId: digest.siteAuditId,
  };
  const running = [digest, details, visibility, architecture].find(
    (part) => part.state === "running",
  );
  if (running)
    return {
      ...base,
      state: "running",
      progress: running.progress,
      counts: { critical: 0, high: 0, medium: 0, low: 0 },
      line: "",
      rows: [],
      areas: {},
    };
  return {
    ...base,
    state: "ready",
    progress: null,
    ...buildFindings({ digest, details, visibility, architecture }),
  };
}

export const WebsiteAuditService = {
  estimate: estimateWebsiteAudit,
  start: startWebsiteAudit,
  getFindings: readFindings,
  getDigest: readDigest,
  async getDetails(input: ReadInput) {
    const { siteAuditId, readinessAuditId } =
      await resolveWebsiteAuditIds(input);
    return getDigestDetails({ ...input, siteAuditId, readinessAuditId });
  },
  async getPages(input: ReadInput & { offset: number }) {
    const { siteAuditId, readinessAuditId } =
      await resolveWebsiteAuditIds(input);
    return getPagesPart({ ...input, siteAuditId, readinessAuditId });
  },
  getVisibility: getVisibilityPart,
  getArchitecture: readArchitecture,
} as const;
