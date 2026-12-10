import { ReportCrmDeliveryRepository } from "@/server/features/reports/repositories/ReportCrmDeliveryRepository";
import { ReportRepository } from "@/server/features/reports/repositories/ReportRepository";
import { getCrmConfig } from "@/server/features/reports/crmConfig";
import { postCrmAudit } from "@/server/features/reports/services/crmClient";
import { parseReportFrontMatter } from "@/server/features/reports/services/markdownReport";
import { WebsiteAuditRepository } from "@/server/features/website-audit/repositories/WebsiteAuditRepository";
import {
  findReportImageNames,
  REPORT_IMAGE_DIR,
} from "@/server/features/website-audit/services/auditReportMarkdown";
import {
  readReportImages,
  reportImagesPrefix,
} from "@/server/features/website-audit/services/reportImages";
import { AuthRepository } from "@/server/auth/repositories/AuthRepository";
import { AppError } from "@/server/lib/errors";
import { runAfterResponse } from "@/server/lib/background";
import { captureServerEvent } from "@/server/lib/posthog";
import { buildDashboardUrl } from "@/server/mcp/urls";
import { parseCrmTargetUrl } from "@/shared/crm-target";
import type {
  CrmAuditDelivery,
  CrmDeliveryVia,
  ReportCrmStatus,
  SendReportToCrmResult,
} from "@/types/schemas/reportCrm";

// The contract's limit for one request.
const MAX_REQUEST_BYTES = 512_000;
const FALLBACK_LANGUAGE = "pl";

type SendParams = {
  projectId: string;
  projectDomain: string | null;
  /** The project's default language code, used when the report names none. */
  projectLanguageCode: string | null;
  reportId: string;
  crmUrl: string;
  via: CrmDeliveryVia;
  userId: string;
  userEmail: string;
  organizationId: string;
  /** Public origin of this OpenSEO, for instanceUrl and reportUrl. */
  baseUrl: string;
};

function stringField(meta: Record<string, unknown> | null, key: string) {
  const value = meta?.[key];
  return typeof value === "string" && value ? value : null;
}

async function sendReportToCrm(p: SendParams): Promise<SendReportToCrmResult> {
  const config = await getCrmConfig();
  if (!config) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Sending reports to a CRM isn't set up on this OpenSEO.",
    );
  }
  const target = parseCrmTargetUrl(p.crmUrl, config.origin);
  if (!target) {
    throw new AppError(
      "VALIDATION_ERROR",
      `That isn't a link to a deal, lead, contact or account in the CRM (${config.origin}/pipeline|leads|contacts|accounts/<id>).`,
    );
  }
  const report = await ReportRepository.getReport(p.projectId, p.reportId);
  if (!report) {
    throw new AppError("NOT_FOUND", `No report ${p.reportId} in this project.`);
  }
  const source = await ReportRepository.getReportMarkdown(
    p.projectId,
    p.reportId,
  );
  if (!source) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Only reports saved as Markdown can be sent to the CRM.",
    );
  }
  const auditedSite = await WebsiteAuditRepository.findSiteByReport(
    p.projectId,
    p.reportId,
  );
  const site = auditedSite
    ? { host: auditedSite.host, url: auditedSite.url }
    : p.projectDomain
      ? { host: p.projectDomain, url: `https://${p.projectDomain}/` }
      : null;
  if (!site) {
    throw new AppError(
      "VALIDATION_ERROR",
      "This report isn't tied to a website. Run a website audit, or set the project's domain, then send it again.",
    );
  }

  const meta = parseReportFrontMatter(source.markdown);
  // The pictures the Markdown shows, sent with it: the CRM fetches nothing
  // from OpenSEO, so the PDF can only show what the request carries.
  const imageNames = findReportImageNames(source.markdown);
  const images =
    imageNames.length > 0 && auditedSite?.siteAuditId
      ? await readReportImages(
          reportImagesPrefix(p.projectId, auditedSite.siteAuditId),
          imageNames,
        )
      : [];
  const [sender] = await AuthRepository.getHostedUserNames([p.userId]);
  const deliveryId = crypto.randomUUID();
  const body: CrmAuditDelivery = {
    schemaVersion: "1",
    deliveryId,
    sentAt: new Date().toISOString(),
    source: {
      app: "openseo",
      instanceUrl: p.baseUrl,
      via: p.via,
      sentBy: { email: p.userEmail, name: sender?.name ?? null },
    },
    target,
    site,
    report: {
      id: report.id,
      title: report.title,
      kind: stringField(meta, "openseo_report") ?? report.skill ?? "report",
      language:
        stringField(meta, "language") ??
        p.projectLanguageCode ??
        FALLBACK_LANGUAGE,
      createdAt: report.createdAt,
      updatedAt: report.updatedAt,
      reportUrl: buildDashboardUrl(
        p.baseUrl,
        `/p/${p.projectId}/reports/${report.id}`,
      ),
      markdown: source.markdown,
      meta,
      images: images.map((image) => ({
        path: `${REPORT_IMAGE_DIR}${image.name}`,
        contentType: image.contentType,
        data: Buffer.from(image.bytes).toString("base64"),
      })),
    },
  };

  // Pictures are extras: drop them from the end until the request fits, so
  // a report with many pictures still arrives with its full text.
  const bodyBytes = () => new TextEncoder().encode(JSON.stringify(body)).length;
  while (bodyBytes() > MAX_REQUEST_BYTES && body.report.images.length > 0) {
    body.report.images.pop();
  }
  if (bodyBytes() > MAX_REQUEST_BYTES) {
    return {
      ok: false,
      error: {
        code: "payload_too_large",
        message: "This report is too large to send to the CRM.",
      },
    };
  }

  const outcome = await postCrmAudit(config, body);
  if (!outcome.ok) {
    return {
      ok: false,
      error: { code: outcome.code, message: outcome.message },
    };
  }

  const { document } = outcome;
  const createdAt = new Date().toISOString();
  await ReportCrmDeliveryRepository.insertDelivery({
    id: deliveryId,
    projectId: p.projectId,
    reportId: report.id,
    via: p.via,
    targetUrl: target.url,
    entityType: target.entityType,
    entityId: target.entityId,
    crmDocumentId: document.crmDocumentId,
    crmUrl: document.crmUrl,
    version: document.version,
    pdfStatus: document.pdf.status,
    pdfUrl: document.pdf.url,
    createdByUserId: p.userId,
    createdAt,
  });
  await runAfterResponse(
    captureServerEvent({
      distinctId: p.userId,
      event: "report:sent_to_crm",
      organizationId: p.organizationId,
      properties: {
        project_id: p.projectId,
        report_id: report.id,
        via: p.via,
        entity_type: target.entityType,
        crm_status: document.status,
      },
    }),
  );
  return {
    ok: true,
    status: document.status,
    delivery: {
      id: deliveryId,
      reportId: report.id,
      via: p.via,
      targetUrl: target.url,
      entityType: target.entityType,
      crmUrl: document.crmUrl,
      version: document.version,
      pdfStatus: document.pdf.status,
      pdfUrl: document.pdf.url,
      createdAt,
    },
  };
}

async function getReportCrmStatus(
  projectId: string,
  reportId: string,
): Promise<ReportCrmStatus> {
  const [config, lastDelivery] = await Promise.all([
    getCrmConfig(),
    ReportCrmDeliveryRepository.getLatestDelivery(projectId, reportId),
  ]);
  return {
    enabled: config !== null,
    crmOrigin: config?.origin ?? null,
    lastDelivery,
  };
}

/**
 * Sends a saved Markdown report to the company CRM. The service does not
 * authorize: callers authorize the projectId, and every query is scoped to it.
 */
export const ReportCrmService = {
  sendReportToCrm,
  getReportCrmStatus,
} as const;
