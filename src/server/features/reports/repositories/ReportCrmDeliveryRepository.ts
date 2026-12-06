import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { reportCrmDeliveries } from "@/db/schema";
import type { CrmEntityType } from "@/shared/crm-target";
import {
  CRM_DELIVERY_VIA,
  CRM_PDF_STATUSES,
  type CrmDeliveryView,
} from "@/types/schemas/reportCrm";

// Successful CRM deliveries only: a row is written after the CRM accepted the
// report, so none is ever left half-sent. Every read filters on `project_id`
// as well as `report_id`, as in ReportRepository.

// The enum columns are plain text; narrow them on the way out.
const viaSchema = z.enum(CRM_DELIVERY_VIA);
const entityTypeSchema = z.enum([
  "deal",
  "lead",
  "contact",
  "account",
] as const satisfies readonly CrmEntityType[]);
const pdfStatusSchema = z.enum(CRM_PDF_STATUSES);

async function insertDelivery(
  row: typeof reportCrmDeliveries.$inferInsert,
): Promise<void> {
  await db.insert(reportCrmDeliveries).values(row);
}

/** Newest successful delivery of this report, project-scoped. */
async function getLatestDelivery(
  projectId: string,
  reportId: string,
): Promise<CrmDeliveryView | null> {
  const [row] = await db
    .select({
      id: reportCrmDeliveries.id,
      reportId: reportCrmDeliveries.reportId,
      via: reportCrmDeliveries.via,
      targetUrl: reportCrmDeliveries.targetUrl,
      entityType: reportCrmDeliveries.entityType,
      crmUrl: reportCrmDeliveries.crmUrl,
      version: reportCrmDeliveries.version,
      pdfStatus: reportCrmDeliveries.pdfStatus,
      pdfUrl: reportCrmDeliveries.pdfUrl,
      createdAt: reportCrmDeliveries.createdAt,
    })
    .from(reportCrmDeliveries)
    .where(
      and(
        eq(reportCrmDeliveries.projectId, projectId),
        eq(reportCrmDeliveries.reportId, reportId),
      ),
    )
    // Matches report_crm_deliveries_report_idx; `id` breaks same-timestamp ties.
    .orderBy(desc(reportCrmDeliveries.createdAt), desc(reportCrmDeliveries.id))
    .limit(1);
  if (!row) return null;
  return {
    ...row,
    via: viaSchema.parse(row.via),
    entityType: entityTypeSchema.parse(row.entityType),
    pdfStatus: pdfStatusSchema.parse(row.pdfStatus),
  };
}

export const ReportCrmDeliveryRepository = {
  insertDelivery,
  getLatestDelivery,
} as const;
