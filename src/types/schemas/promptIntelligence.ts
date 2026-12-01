import { z } from "zod";
import { AI_PROMPT_LIMIT } from "@/shared/ai-visibility";
import { FUNNEL_STAGES, PROMPT_HEALTH } from "@/shared/prompt-intelligence";
import { aiMetricsInputSchema, aiProjectSchema } from "./ai-visibility";

const promptPrioritySchema = z.number().int().min(1).max(5);
const funnelStageSchema = z.enum(FUNNEL_STAGES);
const promptHealthSchema = z.enum(PROMPT_HEALTH);

export const promptIntelligenceInputSchema = aiMetricsInputSchema
  .omit({ topic: true })
  .extend({
    tag: z.string().trim().min(1).max(100).optional(),
    priority: promptPrioritySchema.optional(),
    health: promptHealthSchema.optional(),
    archived: z.boolean().default(false),
  });

// No refine: the MCP tool needs .shape. The service rejects an empty override.
export const overridePromptClassificationSchema = aiProjectSchema.extend({
  promptId: z.string().uuid(),
  priority: promptPrioritySchema.optional(),
  funnelStage: funnelStageSchema.optional(),
});

export const bulkPromptActionSchema = aiProjectSchema.extend({
  promptIds: z.array(z.string().uuid()).min(1).max(AI_PROMPT_LIMIT),
  action: z.enum(["archive", "restore", "delete"]),
});

export const ratePromptsSchema = aiProjectSchema;

export type PromptIntelligenceInput = z.infer<
  typeof promptIntelligenceInputSchema
>;
export type OverridePromptClassificationInput = z.infer<
  typeof overridePromptClassificationSchema
>;
export type BulkPromptActionInput = z.infer<typeof bulkPromptActionSchema>;
