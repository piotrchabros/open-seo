import { eq } from "drizzle-orm";
import type { runBatch } from "@/db/runBatch";
import {
  audits,
  brandAnalysisRuns,
  contentItems,
  contentPlanItems,
  contentTopicBuilds,
  contentVersions,
  growthActionEvents,
  growthActions,
  growthAnalyses,
  knowledgeDocuments,
  readinessAudits,
  reportTemplates,
  reports,
} from "@/db/schema";

// Stands in for the erased user on rows other members keep.
const DELETED_USER_ID = "gdpr-deleted-user";

type Tx = Parameters<Parameters<typeof runBatch>[0]>[0];

/** Statements that detach the erased user from rows other members keep. */
export function anonymizeSurvivingRows(tx: Tx, userId: string) {
  return [
    tx
      .update(audits)
      .set({ startedByUserId: DELETED_USER_ID })
      .where(eq(audits.startedByUserId, userId)),
    tx
      .update(readinessAudits)
      .set({ createdBy: DELETED_USER_ID })
      .where(eq(readinessAudits.createdBy, userId)),
    tx
      .update(brandAnalysisRuns)
      .set({ createdBy: DELETED_USER_ID })
      .where(eq(brandAnalysisRuns.createdBy, userId)),
    tx
      .update(knowledgeDocuments)
      .set({ createdBy: DELETED_USER_ID })
      .where(eq(knowledgeDocuments.createdBy, userId)),
    tx
      .update(contentItems)
      .set({ authorId: DELETED_USER_ID })
      .where(eq(contentItems.authorId, userId)),
    tx
      .update(contentVersions)
      .set({ createdBy: DELETED_USER_ID })
      .where(eq(contentVersions.createdBy, userId)),
    // A public link on a report they created is revoked with the
    // attribution: it was published from their work and must not outlive
    // them.
    tx
      .update(reports)
      .set({
        createdByUserId: DELETED_USER_ID,
        shareToken: null,
        sharedAt: null,
      })
      .where(eq(reports.createdByUserId, userId)),
    tx
      .update(reportTemplates)
      .set({ createdByUserId: DELETED_USER_ID })
      .where(eq(reportTemplates.createdByUserId, userId)),
    // Growth action user ids have no foreign key. An assignment ends with the
    // person; creator and history attribution stay, unattributed.
    tx
      .update(growthActions)
      .set({ assigneeUserId: null })
      .where(eq(growthActions.assigneeUserId, userId)),
    tx
      .update(contentPlanItems)
      .set({ authorUserId: null })
      .where(eq(contentPlanItems.authorUserId, userId)),
    tx
      .update(growthActions)
      .set({ createdByUserId: DELETED_USER_ID })
      .where(eq(growthActions.createdByUserId, userId)),
    tx
      .update(growthActionEvents)
      .set({ actorUserId: DELETED_USER_ID })
      .where(eq(growthActionEvents.actorUserId, userId)),
    tx
      .update(contentTopicBuilds)
      .set({ createdByUserId: DELETED_USER_ID })
      .where(eq(contentTopicBuilds.createdByUserId, userId)),
    tx
      .update(growthAnalyses)
      .set({ createdByUserId: DELETED_USER_ID })
      .where(eq(growthAnalyses.createdByUserId, userId)),
  ];
}
