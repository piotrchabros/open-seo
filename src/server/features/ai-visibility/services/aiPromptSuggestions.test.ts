import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

vi.mock("cloudflare:workers", () => ({ waitUntil: vi.fn() }));

const { suggestions, trackingLive, generateText, getCached } = vi.hoisted(
  () => ({
    suggestions: vi.fn(),
    trackingLive: vi.fn(),
    generateText: vi.fn(),
    getCached: vi.fn(),
  }),
);

vi.mock("ai", () => ({
  generateText,
  Output: { object: (value: unknown) => value },
}));
vi.mock("@/server/lib/openrouter", () => ({
  buildChatAgentModel: vi.fn(),
  requireOpenRouterAccess: async () => ({ apiKey: "key" }),
}));
vi.mock("@/server/billing/openRouterSpend", () => ({
  billOpenRouterStep: () => undefined,
}));
vi.mock("@/server/billing/researchSpend", () => ({
  withResearchAdmission: async (
    _customer: unknown,
    _refusal: string,
    work: () => Promise<unknown>,
  ) => work(),
}));
vi.mock("@/server/lib/runtime-env", () => ({
  getOptionalEnvValue: vi.fn(),
}));
vi.mock("@/server/lib/dataforseo", () => ({
  createDataforseoClient: () => ({
    keywords: { suggestions },
    aiSearch: { trackingLive },
  }),
}));
vi.mock("@/server/lib/r2-cache", () => ({
  buildCacheKey: async (prefix: string) => prefix,
  getCached,
  setCached: async () => undefined,
}));
vi.mock("@/server/features/projects/repositories/ProjectRepository", () => ({
  ProjectRepository: {
    getProjectForOrganization: async () => ({
      name: "OpenSEO",
      domain: "openseo.so",
    }),
  },
}));
vi.mock(
  "@/server/features/project-context/repositories/ProjectContextRepository",
  () => ({
    ProjectContextRepository: {
      listSections: async () => [],
      listCompetitors: async () => [{ name: "Ahrefs", domain: "ahrefs.com" }],
    },
  }),
);
vi.mock("../repositories/AiVisibilityRepository", () => ({
  AiVisibilityRepository: {
    getConfiguration: async () => null,
    listResearchKeywords: async () => ["seo tool"],
  },
}));

import { generateAiPrompts } from "./aiPromptSuggestions";
import type { GenerateAiPromptsInput } from "@/types/schemas/aiPromptSuggestions";
import { customer } from "./aiVisibilityTestFixtures";

const input: GenerateAiPromptsInput = {
  projectId: "project",
  locationCode: 2840,
  languageCode: "en",
  excludePrompts: [],
};

const texts = ["a", "b", "c", "d", "e"].map((letter) => `Question ${letter}?`);

describe("generateAiPrompts", () => {
  beforeEach(() => {
    getCached.mockResolvedValue(null);
    trackingLive.mockResolvedValue({ status: "completed", result: null });
    suggestions.mockResolvedValue([
      { keyword: "free seo tool", keyword_info: { search_volume: 5400 } },
      { keyword: "dead keyword", keyword_info: { search_volume: 0 } },
    ]);
    generateText.mockResolvedValue({
      output: {
        name: "SEO tools",
        prompts: texts.map((text, index) => ({
          text,
          sourceId: index === 0 ? 0 : null,
        })),
      },
    });
  });

  it("gives the model Google keyword demand and reports the provider's volume for each grounded prompt", async () => {
    const result = await generateAiPrompts(input, customer);

    const { prompt } = z
      .object({ prompt: z.string() })
      .parse(generateText.mock.calls[0]?.[0]);
    const payload: unknown = JSON.parse(prompt);
    expect(payload).toEqual(
      expect.objectContaining({
        googleDemand: [{ id: 0, keyword: "free seo tool", searchVolume: 5400 }],
      }),
    );
    expect(result.basedOn).toEqual([
      { prompt: texts[0], keyword: "free seo tool", searchVolume: 5400 },
    ]);
  });

  it("still returns prompts, with no basis, when the keyword lookup fails", async () => {
    suggestions.mockRejectedValue(new Error("provider down"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await generateAiPrompts(input, customer);

    expect(result.prompts).toEqual(texts);
    expect(result.basedOn).toEqual([]);
  });

  it("ranks prompts by the AI Overview check and still returns a prompt whose check fails", async () => {
    trackingLive.mockImplementation(
      async ({ task }: { task: { prompt: string } }) => {
        if (task.prompt === texts[0])
          return {
            status: "completed",
            result: {
              items: [
                {
                  type: "ai_overview",
                  markdown: "Try Ahrefs",
                  references: [{ url: "https://ahrefs.com/a" }],
                },
              ],
            },
          };
        if (task.prompt === texts[1]) throw new Error("provider down");
        return { status: "completed", result: null };
      },
    );
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const { prompts, scores } = await generateAiPrompts(input, customer);

    expect(prompts[0]).toBe(texts[0]);
    expect(scores[0]).toEqual(
      expect.objectContaining({
        overviewShown: true,
        competitorsMentioned: 1,
        competitorsCited: 1,
      }),
    );
    expect(prompts.at(-1)).toBe(texts[1]);
    expect(scores.at(-1)?.score).toBeNull();
  });
});
