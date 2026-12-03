import { z } from "zod";
import type { AiEngine } from "@/shared/ai-visibility";
import type { ContentTopicStatus } from "./contentPlan";
import { aiEngineSchema, aiProjectSchema } from "./ai-visibility";

export const fanOutListSchema = z.object({
  engine: aiEngineSchema.optional(),
  promptId: z.string().min(1).optional(),
  from: z.iso.date().describe("YYYY-MM-DD (UTC day, inclusive)").optional(),
  to: z.iso.date().describe("YYYY-MM-DD (UTC day, inclusive)").optional(),
  q: z.string().trim().max(200).optional(),
  sort: z.enum(["answers", "lastSeen", "query"]).optional(),
});
export const fanOutQuerySchema = z.string().trim().min(1).max(500);
export const getFanOutQueriesSchema = aiProjectSchema.extend(
  fanOutListSchema.shape,
);
export const addFanOutQuerySchema = aiProjectSchema.extend({
  query: fanOutQuerySchema,
});

export type FanOutInput = z.infer<typeof getFanOutQueriesSchema>;
export type FanOutCoverage = {
  engine: AiEngine;
  supported: boolean;
  /** Null: the engine provides none, or has no answers. 0: answers exist, none listed queries. */
  collected: number | null;
  answered: number;
};
export type FanOutRow = {
  query: string;
  queryKey: string;
  promptId: string;
  prompt: string;
  engine: AiEngine;
  answers: number;
  lastSeenAt: string;
  /** The topic holding this query with source fan_out; null when not added. */
  topic: { id: string; name: string; status: ContentTopicStatus } | null;
};
export type FanOutList = {
  coverage: FanOutCoverage[];
  rows: FanOutRow[];
  collectionStartedAt: string | null;
};
