import { expect, it, vi } from "vitest";
import type * as Subscription from "@/server/billing/subscription";
import type { TitleSuggestion } from "@/types/schemas/contentPlan";
import { polishTitles } from "./topicTitlePolish";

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

const rule = (title: string, keyword: string): TitleSuggestion => ({
  title,
  keyword,
  volume: null,
  impressions: null,
  polished: false,
});

it("keeps the rule title unless the model's title keeps the keyword and adds no number", async () => {
  type OnStepFinish = (step: { providerMetadata: unknown }) => Promise<void>;
  generateText.mockImplementation(
    async ({ onStepFinish }: { onStepFinish: OnStepFinish }) => {
      await onStepFinish({
        providerMetadata: { openrouter: { usage: { cost: 0.01 } } },
      });
      return {
        output: {
          titles: [
            { id: "t1", title: "SEO audit checklist for 2027" },
            { id: "t2", title: "Check your website step by step" },
            { id: "t3", title: "How to run an SEO audit yourself" },
          ],
        },
      };
    },
  );
  const titles = [
    rule("SEO audit checklist", "seo audit"),
    rule("Website audit guide", "website audit"),
    rule("SEO audit steps", "seo audit"),
  ];

  const result = await polishTitles({
    customer,
    languageCode: "en",
    topicName: "SEO audits",
    overview: "",
    competitors: [],
    titles,
  });

  expect(result.titles).toEqual([
    titles[0],
    titles[1],
    {
      ...titles[2],
      title: "How to run an SEO audit yourself",
      polished: true,
    },
  ]);
  expect(result.costUsd).toBe(0.01);
});
