import { recordToStartData } from "@/server/features/website-audit/repositories/websiteAuditRecord";
import { getDigestDetails } from "@/server/features/website-audit/services/websiteAuditDetails";
import { getDigest } from "@/server/features/website-audit/services/websiteAuditDigest";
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

export const WebsiteAuditService = {
  estimate: estimateWebsiteAudit,
  start: startWebsiteAudit,
  async getDigest(input: ReadInput & { language: string }) {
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
  },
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
} as const;
