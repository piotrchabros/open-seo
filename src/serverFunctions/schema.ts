import { createServerFn } from "@tanstack/react-start";
import { SchemaMarkupService } from "@/server/features/schema-markup/services/SchemaMarkupService";
import { requireProjectContext } from "@/serverFunctions/middleware";
import {
  generateSchemaForTypeSchema,
  schemaHistoryInputSchema,
  schemaOverviewInputSchema,
  schemaRecommendationInputSchema,
  startSchemaCheckSchema,
} from "@/types/schemas/schemaMarkup";

export const startSchemaCheck = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(startSchemaCheckSchema)
  .handler(async ({ data, context }) =>
    SchemaMarkupService.startCheck({
      customer: {
        organizationId: context.organizationId,
        userId: context.userId,
        userEmail: context.userEmail,
        projectId: context.projectId,
      },
      mode: data.mode,
      url: data.url,
    }),
  );

export const getSchemaOverview = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(schemaOverviewInputSchema)
  .handler(async ({ context }) =>
    SchemaMarkupService.getOverview({
      projectId: context.projectId,
      organizationId: context.organizationId,
    }),
  );

export const listSchemaChecks = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(schemaHistoryInputSchema)
  .handler(async ({ data, context }) =>
    SchemaMarkupService.listChecks({
      projectId: context.projectId,
      result: data.result,
      type: data.type,
      url: data.url,
      cursor: data.cursor,
    }),
  );

export const generateSchemaMarkup = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(schemaRecommendationInputSchema)
  .handler(async ({ data, context }) =>
    SchemaMarkupService.generateMarkup({
      projectId: context.projectId,
      recommendationId: data.recommendationId,
    }),
  );

export const generateSchemaForType = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(generateSchemaForTypeSchema)
  .handler(async ({ data, context }) =>
    SchemaMarkupService.generateForType({
      projectId: context.projectId,
      type: data.type,
      url: data.url,
    }),
  );

export const markSchemaDeployed = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(schemaRecommendationInputSchema)
  .handler(async ({ data, context }) =>
    SchemaMarkupService.markDeployed({
      customer: {
        organizationId: context.organizationId,
        userId: context.userId,
        userEmail: context.userEmail,
        projectId: context.projectId,
      },
      recommendationId: data.recommendationId,
      actor: { kind: "user", userId: context.userId, label: null },
    }),
  );

export const dismissSchemaRecommendation = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(schemaRecommendationInputSchema)
  .handler(async ({ data, context }) =>
    SchemaMarkupService.dismiss({
      projectId: context.projectId,
      recommendationId: data.recommendationId,
      actor: { kind: "user", userId: context.userId, label: null },
    }),
  );
