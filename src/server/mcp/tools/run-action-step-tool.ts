import { z } from "zod";
import { GrowthActionService } from "@/server/features/growth-actions/services/GrowthActionService";
import { AppError } from "@/server/lib/errors";
import { mcpActor } from "@/server/mcp/action-actor";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";

const stepSchema = z.enum(["submit_indexing", "recheck"]);

const inputSchema = {
  projectId: projectIdSchema,
  actionId: z.string().min(1).describe("Action id returned by list_actions."),
  step: stepSchema.describe("The step named by get_action's nextStep.step."),
  confirm: z
    .boolean()
    .optional()
    .describe(
      "Required as true to run submit_indexing or a schema recheck. Omit it first to see the effect. A technical recheck ignores it.",
    ),
} as const;

const resultSchema = z.union([
  z.looseObject({ started: z.boolean() }),
  z.looseObject({
    submitted: z.number(),
    skipped: z.array(z.string()),
    errors: z.array(z.string()),
  }),
]);

type Args = z.infer<z.ZodObject<typeof inputSchema>>;

export const runActionStepTool = {
  name: "run_action_step",
  config: {
    title: "Run action step",
    description:
      "Run the next step of a growth action, as named by get_action's nextStep.step. submit_indexing submits all page URLs of an indexing action, which makes them visible to search engines. recheck checks whether the problem of a technical or schema action is fixed. Without confirm: true, submit_indexing and a schema recheck only return the effect and the URLs, and do nothing: show them to the user and call again with confirm: true once they agree. A technical recheck runs at once, because it only reads the user's own pages. A recheck runs in the background: read its result with get_action, in recheck. Content is not started here; use the tool that nextStep names, with this actionId. Uses no credits, except that a schema recheck may use rendering credits when the page needs JavaScript.",
    inputSchema,
    outputSchema: z.looseObject({
      actionId: z.string(),
      step: stepSchema,
      executed: z.boolean(),
      effect: z.string(),
      urls: z.array(z.string()).nullable(),
      result: resultSchema.nullable(),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: false,
      openWorldHint: true,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: Args, context) => {
    const { projectId, actionId, step } = args;
    const confirmed = args.confirm === true;
    const { nextStep } = await GrowthActionService.getAction({
      projectId,
      actionId,
    });
    if (nextStep?.step !== step) {
      throw new AppError(
        "VALIDATION_ERROR",
        `${step} is not the next step of this action. ${nextStep?.effect ?? "It has no next step."}`,
      );
    }

    const { effect, details, requiresConfirmation } = nextStep;
    const urls =
      details?.kind === "technical" || details?.kind === "indexing"
        ? details.urls
        : details?.kind === "schema" && details.url
          ? [details.url]
          : null;
    const customer = { ...context.billing, projectId };

    let text: string;
    let result: z.infer<typeof resultSchema> | null = null;
    if (requiresConfirmation && !confirmed) {
      text = `Nothing was done yet. ${effect} Call again with confirm: true to run it.`;
    } else if (step === "recheck") {
      result = await GrowthActionService.recheckAction({
        customer,
        actionId,
        confirmed,
      });
      text =
        "Re-check started. Read its result with get_action once recheck.status is null.";
    } else {
      const sent = await GrowthActionService.submitActionIndexing({
        customer,
        actionId,
        urls: urls ?? [],
        confirmed,
        actor: mcpActor(context.auth),
      });
      result = sent;
      text = [
        `Submitted ${sent.submitted}, skipped ${sent.skipped.length}.`,
        ...sent.skipped.map((url) => `Skipped ${url}`),
        ...sent.errors,
      ].join("\n");
    }
    return mcpResponse({
      text: urls ? `${text}\n\nURLs:\n${urls.join("\n")}` : text,
      meta: buildProjectMeta(context, projectId, `/p/${projectId}/actions`),
      structuredContent: {
        actionId,
        step,
        executed: result !== null,
        effect,
        urls,
        result,
      },
    });
  }),
};
