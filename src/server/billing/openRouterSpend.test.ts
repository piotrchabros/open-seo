import { generateText } from "ai";
import { afterEach, expect, it, vi } from "vitest";
import type * as Subscription from "@/server/billing/subscription";
import { buildChatAgentModel } from "@/server/lib/openrouter";
import { billOpenRouterStep } from "./openRouterSpend";

const { billed } = vi.hoisted(() => ({
  billed: vi.fn<(spend: { costUsd: number }) => void>(),
}));
vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("@/server/lib/runtime-env", () => ({
  isHostedServerAuthMode: async () => true,
  getOptionalEnvValue: async () => undefined,
}));
vi.mock("@/server/billing/subscription", async (importOriginal) => ({
  ...(await importOriginal<typeof Subscription>()),
  getUsageCreditsRemaining: async () => ({
    monthlyRemaining: 100,
    topupRemaining: 0,
  }),
  trackUsageCreditSpend: async (spend: { costUsd: number }) => {
    billed(spend);
    return { monthlyCredits: 0, topupCredits: 0 };
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

// The real SDK and provider: the SDK swallows what onStepFinish throws, and the
// provider decides what a step without usage looks like.
it("bills a completion without usage once, at the bound of the request sent", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const fetchMock = vi.fn<typeof fetch>(async () =>
    Response.json({
      id: "completion",
      model: "anthropic/claude",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: "Hello" },
          finish_reason: "stop",
        },
      ],
    }),
  );
  vi.stubGlobal("fetch", fetchMock);

  const { text } = await generateText({
    model: buildChatAgentModel({ apiKey: "key" }, "anthropic/claude", "low"),
    prompt: "Zażółć gęślą jaźń",
    maxOutputTokens: 2000,
    onStepFinish: billOpenRouterStep(
      {
        organizationId: "organization",
        projectId: "project",
        userId: "user",
        userEmail: "user@example.com",
      },
      "agent",
      "test",
    ),
  });

  expect(text).toBe("Hello");
  const sentBody = fetchMock.mock.calls[0]?.[1]?.body;
  if (typeof sentBody !== "string") throw new Error("Expected a JSON body");
  expect(billed.mock.calls.map(([spend]) => spend.costUsd)).toEqual([
    (Buffer.byteLength(sentBody) * 2.5 + 2000 * 10) / 1e6,
  ]);
});
