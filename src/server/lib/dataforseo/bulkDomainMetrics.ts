import { z } from "zod";
import { dataforseoPost } from "@/server/lib/dataforseo/core";
import {
  assertOk,
  buildTaskBilling,
  parseTaskItems,
  type DataforseoApiResponse,
  type DataforseoItemsTask,
} from "@/server/lib/dataforseo/envelope";
import {
  assertOptions,
  classifyBacklinksError,
} from "@/server/lib/dataforseo/backlinks";

// Per-domain metrics for many targets in one call (AI visibility source DR and
// traffic). DataForSEO accepts at most 1000 targets per call.

const bulkRankItemSchema = z
  .object({
    target: z.string(),
    rank: z.number().nullable().optional(),
  })
  .passthrough();

const bulkTrafficEstimationItemSchema = z
  .object({
    target: z.string(),
    metrics: z
      .object({
        organic: z
          .object({ etv: z.number().nullable().optional() })
          .passthrough()
          .nullable()
          .optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
  })
  .passthrough();

/** One row per target, 0-100 rank. DataForSEO accepts at most 1000 targets. */
export async function fetchBulkRanks(input: {
  targets: string[];
}): Promise<DataforseoApiResponse<z.infer<typeof bulkRankItemSchema>[]>> {
  const response = await dataforseoPost(
    "/v3/backlinks/bulk_ranks/live",
    [{ targets: input.targets, rank_scale: "one_hundred" }],
    { classify: classifyBacklinksError },
  );
  const task = assertOk(
    response,
    assertOptions("/v3/backlinks/bulk_ranks/live"),
  );
  return {
    data: parseTaskItems("backlinks-bulk-ranks-live", task, bulkRankItemSchema),
    billing: buildTaskBilling(task),
  };
}

/** Organic ETV per target. DataForSEO accepts at most 1000 targets. */
export async function fetchBulkTrafficEstimation(input: {
  targets: string[];
  locationCode: number;
  languageCode: string;
}): Promise<
  DataforseoApiResponse<z.infer<typeof bulkTrafficEstimationItemSchema>[]>
> {
  const response = await dataforseoPost<DataforseoItemsTask<unknown>>(
    "/v3/dataforseo_labs/google/bulk_traffic_estimation/live",
    [
      {
        targets: input.targets,
        location_code: input.locationCode,
        language_code: input.languageCode,
        item_types: ["organic"],
      },
    ],
  );
  const task = assertOk(response);
  return {
    data: parseTaskItems(
      "google-bulk-traffic-estimation-live",
      task,
      bulkTrafficEstimationItemSchema,
    ),
    billing: buildTaskBilling(task),
  };
}
