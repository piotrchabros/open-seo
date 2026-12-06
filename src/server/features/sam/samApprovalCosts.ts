import { z, type ZodRawShape } from "zod";
import { AppError } from "@/server/lib/errors";
import { isHostedServerAuthMode } from "@/server/lib/runtime-env";
import { estimateRenderingCredits } from "@/shared/audit-rendering";
import {
  AUTUMN_SEO_DATA_CREDITS_PER_USD,
  autumnSeoDataCreditsToUsd,
  SEO_DATA_COST_MARKUP,
} from "@/shared/billing";
import type {
  SamApprovalTool,
  SamToolApproval,
} from "@/types/schemas/samApprovals";

export type ApprovalArgs = {
  toolName: SamApprovalTool;
  input: Record<string, unknown>;
  projectId: string;
  organizationId: string;
  userId: string;
  userEmail: string;
};

type Cost = Pick<SamToolApproval, "costUsd" | "costCredits">;

export const FREE = {
  items: [],
  costUsd: 0,
  costCredits: null,
  costNote: null,
  blocked: null,
} satisfies Omit<SamToolApproval, "effect">;

export const ESTIMATE_CHANGED =
  "The estimate changed. Review the new cost before starting.";

/** The tool's own input check, always in the caller's project. */
export function parseInput<Shape extends ZodRawShape>(
  tool: { config: { inputSchema: Shape } },
  args: ApprovalArgs,
) {
  const parsed = z
    .object(tool.config.inputSchema)
    .safeParse({ ...args.input, projectId: args.projectId });
  if (!parsed.success)
    throw new AppError("VALIDATION_ERROR", z.prettifyError(parsed.error));
  return parsed.data;
}

export const micros = (usd: number) => Math.round(usd * 1e6);
export const formatUsd = (usd: number) => `$${Number(usd.toFixed(4))}`;

/** What the customer pays, in words: credits on hosted, dollars elsewhere. */
export const price = (customerUsd: number, hosted: boolean) =>
  hosted
    ? `${Math.round(customerUsd * AUTUMN_SEO_DATA_CREDITS_PER_USD).toLocaleString("en-US")} credits`
    : formatUsd(customerUsd);

/** From a service whose hosted dollars already include the markup. */
export const customerCost = (
  customerUsd: number,
  credits: number,
  hosted: boolean,
): Cost => ({
  costUsd: hosted
    ? micros(customerUsd / SEO_DATA_COST_MARKUP) / 1e6
    : customerUsd,
  costCredits: hosted ? credits : null,
});

export const creditCost = (credits: number, hosted: boolean): Cost => ({
  costUsd:
    micros(autumnSeoDataCreditsToUsd(credits) / SEO_DATA_COST_MARKUP) / 1e6,
  costCredits: hosted ? credits : null,
});

/** Says what the call's own ceiling allows when that is more than the cost. */
/** Each page is held and charged by itself, at most at the high estimate. */
export async function renderingCost(pages: number) {
  const hosted = await isHostedServerAuthMode();
  return {
    ...creditCost(pages * estimateRenderingCredits(1).high, hosted),
    costNote: "Only pages that need JavaScript rendering cost anything.",
  };
}

export const capNote = (cap: string) =>
  `Up to ${cap}: it does not start if the cost rises above that.`;

export const joinNotes = (...notes: (string | false | null)[]) =>
  notes.filter(Boolean).join(" ") || null;
