import { createServerFn } from "@tanstack/react-start";
import { PromptIntelligenceService } from "@/server/features/prompt-intelligence/services/PromptIntelligenceService";
import { requireProjectContext } from "@/serverFunctions/middleware";
import {
  bulkPromptActionSchema,
  overridePromptClassificationSchema,
  promptIntelligenceInputSchema,
  ratePromptsSchema,
} from "@/types/schemas/promptIntelligence";

export const getPromptIntelligence = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(promptIntelligenceInputSchema)
  .handler(({ data, context }) =>
    PromptIntelligenceService.getPromptIntelligence({
      ...data,
      projectId: context.projectId,
    }),
  );

export const overridePromptClassification = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(overridePromptClassificationSchema)
  .handler(({ data, context }) =>
    PromptIntelligenceService.overrideClassification({
      ...data,
      projectId: context.projectId,
    }),
  );

export const bulkPromptAction = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(bulkPromptActionSchema)
  .handler(({ data, context }) =>
    PromptIntelligenceService.bulkAction(
      { ...data, projectId: context.projectId },
      context,
    ),
  );

export const ratePromptsNow = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(ratePromptsSchema)
  .handler(({ context }) =>
    PromptIntelligenceService.rateAwaitingPrompts(
      { projectId: context.projectId },
      context,
    ),
  );
