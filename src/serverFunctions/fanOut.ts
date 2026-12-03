import { createServerFn } from "@tanstack/react-start";
import { getFanOutQueries as loadFanOutQueries } from "@/server/features/ai-visibility/services/aiFanOut";
import { ContentTopicService } from "@/server/features/content-plan/services/ContentTopicService";
import { requireProjectContext } from "@/serverFunctions/middleware";
import {
  addFanOutQuerySchema,
  getFanOutQueriesSchema,
} from "@/types/schemas/fanOut";

export const getFanOutQueries = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(getFanOutQueriesSchema)
  .handler(({ data, context }) =>
    loadFanOutQueries({ ...data, projectId: context.projectId }),
  );

export const addFanOutQuery = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(addFanOutQuerySchema)
  .handler(({ data, context }) =>
    ContentTopicService.addFanOutQuery({
      projectId: context.projectId,
      query: data.query,
    }),
  );
