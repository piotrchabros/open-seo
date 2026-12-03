import { expect, it, vi } from "vitest";
import type * as Subscription from "@/server/billing/subscription";
import {
  GROUPING_CALL_MAX_USD,
  groupKeywordsWithModel,
} from "./topicModelGrouping";

const { generateText, billed } = vi.hoisted(() => ({
  generateText: vi.fn(),
  billed: vi.fn<(spend: { costUsd: number }) => void>(),
}));
vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("@/server/lib/runtime-env", () => ({
  isHostedServerAuthMode: async () => true,
  getOptionalEnvValue: async () => undefined,
}));
vi.mock("@/server/billing/subscription", async (importOriginal) => ({
  ...(await importOriginal<typeof Subscription>()),
  checkUsageCreditsDepleted: async () => ({ depleted: false }),
  holdTaskCredits: async () => ({}),
  releaseTaskCredits: async () => {},
  getUsageCreditsRemaining: async () => ({
    monthlyRemaining: 100,
    topupRemaining: 0,
  }),
  trackUsageCreditSpend: async (spend: { costUsd: number }) => {
    billed(spend);
    return { monthlyCredits: 0, topupCredits: 0 };
  },
}));
vi.mock("ai", () => ({
  generateText,
  Output: { object: (value: unknown) => value },
}));
vi.mock("@/server/lib/openrouter", () => ({
  getOpenRouterAccess: () => ({ apiKey: "key" }),
  requireOpenRouterAccess: async () => ({ apiKey: "key" }),
  buildChatAgentModel: vi.fn(),
}));

const customer = {
  organizationId: "organization",
  projectId: "project",
  userId: "user",
  userEmail: "user@example.com",
};

it.each([
  ["a reported cost", { openrouter: { usage: { cost: 0.01 } } }, 0.01],
  ["no reported cost", { openrouter: { usage: {} } }, GROUPING_CALL_MAX_USD],
])(
  "on hosted, %s is billed exactly once",
  async (_name, providerMetadata, expected) => {
    type OnStepFinish = (step: { providerMetadata: unknown }) => Promise<void>;
    // The real SDK swallows what onStepFinish throws.
    generateText.mockImplementation(
      async ({ onStepFinish }: { onStepFinish: OnStepFinish }) => {
        await onStepFinish({ providerMetadata }).catch(() => {});
        return { output: { topics: [], offOfferIds: [] } };
      },
    );

    const result = await groupKeywordsWithModel({
      customer,
      projectId: "project",
      offer: "offer",
      topics: [],
      keywords: [{ id: "a", keyword: "seo" }],
    });

    expect(billed.mock.calls.map(([spend]) => spend.costUsd)).toEqual([
      expected,
    ]);
    expect(result.costUsd).toBe(expected);
    expect(result.error).toBeNull();
  },
);
