import type { WorkflowStep } from "cloudflare:workers";
import { TrafficService } from "@/server/features/traffic/services/TrafficService";
import { pgStep } from "@/server/workflows/pgStep";

/** The daily maintenance starts one of these per due site so each sync gets its own CPU/subrequest budget. */
export async function runSitemapSyncJob(
  { projectId, organizationId }: { projectId: string; organizationId: string },
  step: WorkflowStep,
): Promise<void> {
  await pgStep(
    step,
    "sync-sitemap",
    { retries: { limit: 1, delay: "1 minute" }, timeout: "10 minutes" },
    async () => {
      try {
        await TrafficService.syncSitemap({ projectId, organizationId }, {});
        return null;
      } catch (error) {
        console.error("traffic.sitemap_sync_failed", projectId, error);
        throw error;
      }
    },
  );
}
