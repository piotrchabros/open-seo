import { getDigest } from "@/server/features/website-audit/services/websiteAuditDigest";
import {
  estimateWebsiteAudit,
  startWebsiteAudit,
} from "@/server/features/website-audit/services/websiteAuditStart";

export const WebsiteAuditService = {
  estimate: estimateWebsiteAudit,
  start: startWebsiteAudit,
  getDigest,
} as const;
