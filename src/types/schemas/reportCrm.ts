import { z } from "zod";
import type { CrmEntityType, CrmTarget } from "@/shared/crm-target";

export const CRM_DELIVERY_VIA = ["report_page", "ai_agent"] as const;
export type CrmDeliveryVia = (typeof CRM_DELIVERY_VIA)[number];

export const CRM_PDF_STATUSES = ["pending", "ready", "failed"] as const;

/** The CRM's success response, contract v1. */
export const crmAuditDocumentSchema = z.object({
  status: z.enum(["created", "updated"]),
  crmDocumentId: z.string().min(1),
  crmUrl: z.string().url(),
  version: z.number().int().min(1),
  pdf: z.object({
    status: z.enum(CRM_PDF_STATUSES),
    url: z.string().url().nullable(),
  }),
});
export type CrmAuditDocument = z.infer<typeof crmAuditDocumentSchema>;

export const crmErrorBodySchema = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});

/** The request body, contract v1. Plain type: built by our own code. */
export type CrmAuditDelivery = {
  schemaVersion: "1";
  deliveryId: string;
  sentAt: string;
  source: {
    app: "openseo";
    instanceUrl: string;
    via: CrmDeliveryVia;
    sentBy: { email: string; name: string | null };
  };
  target: CrmTarget;
  site: { host: string; url: string };
  report: {
    id: string;
    title: string;
    kind: string;
    language: string;
    createdAt: string;
    updatedAt: string;
    reportUrl: string;
    markdown: string;
    meta: Record<string, unknown> | null;
    /**
     * The pictures the Markdown shows as `![…](images/<name>)`, base64. Added
     * within contract v1: a CRM that does not know the field ignores it.
     */
    images: { path: string; contentType: string; data: string }[];
  };
};

export type CrmDeliveryView = {
  id: string;
  reportId: string;
  via: CrmDeliveryVia;
  targetUrl: string;
  entityType: CrmEntityType;
  crmUrl: string;
  version: number;
  pdfStatus: (typeof CRM_PDF_STATUSES)[number];
  pdfUrl: string | null;
  createdAt: string;
};

export type SendReportToCrmResult =
  | { ok: true; status: "created" | "updated"; delivery: CrmDeliveryView }
  | { ok: false; error: { code: string; message: string } };

export type ReportCrmStatus = {
  enabled: boolean;
  crmOrigin: string | null;
  lastDelivery: CrmDeliveryView | null;
};
