import type { LanguageModelV3 } from "@openrouter/ai-sdk-provider";
import { APICallError, streamText } from "ai";
import { beforeEach, expect, it, vi } from "vitest";
import { isHostedServerAuthMode } from "@/server/lib/runtime-env";
import {
  clientErrorTransform,
  requireOpenRouterCostUsd,
  staticAssistantModel,
  type ModelStep,
} from "./chatAgent";

vi.mock("@/server/lib/runtime-env", () => ({
  isHostedServerAuthMode: vi.fn(),
}));

// Multi-byte text, so bytes and characters differ.
const requestBody = { max_tokens: 500, prompt: "Zażółć gęślą jaźń" };
const requestBytes = Buffer.byteLength(JSON.stringify(requestBody));

// OpenRouter, or a self-host's OPENROUTER_BASE_URL server, reports no cost.
function stepWithoutCost(
  inputTokens: number,
  outputTokens: number,
  finishReason: ModelStep["finishReason"] = "stop",
): ModelStep {
  return {
    providerMetadata: { openrouter: { usage: {} } },
    usage: {
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
      inputTokenDetails: {
        noCacheTokens: undefined,
        cacheReadTokens: undefined,
        cacheWriteTokens: undefined,
      },
      outputTokenDetails: { textTokens: undefined, reasoningTokens: undefined },
    },
    request: { body: requestBody },
    finishReason,
  };
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(isHostedServerAuthMode).mockResolvedValue(false);
});

it("treats a missing cost as free off hosted", async () => {
  const step = stepWithoutCost(1000, 200);
  await expect(requireOpenRouterCostUsd(step)).resolves.toBe(0);
  await expect(requireOpenRouterCostUsd(step, 1)).resolves.toBe(0);
});

it.each([
  ["its token counts", stepWithoutCost(1000, 200), 0.0045],
  [
    "its request when the counts are missing",
    stepWithoutCost(0, 0),
    (requestBytes * 2.5 + 500 * 10) / 1e6,
  ],
  ["nothing when it failed uncounted", stepWithoutCost(0, 0, "error"), 0],
])(
  "bounds a missing cost on hosted by %s",
  async (_name, step, expectedUsd) => {
    vi.mocked(isHostedServerAuthMode).mockResolvedValue(true);
    await expect(requireOpenRouterCostUsd(step)).resolves.toBeCloseTo(
      expectedUsd,
      10,
    );
  },
);

it("keeps a canned SAM refusal free on hosted", async () => {
  vi.mocked(isHostedServerAuthMode).mockResolvedValue(true);
  const { steps } = streamText({
    model: staticAssistantModel("No credits left"),
    prompt: "hi",
  });
  const [step] = await steps;
  await expect(requireOpenRouterCostUsd(step)).resolves.toBe(0);
});

// Reads the stream the way Think does: an error part's text is the thrown
// Error's message.
async function readChatStream(doStream: LanguageModelV3["doStream"]) {
  const result = streamText({
    model: { ...staticAssistantModel(""), doStream },
    prompt: "hi",
    experimental_transform: clientErrorTransform,
  });
  const stream = result.toUIMessageStream({
    onError: (e) => (e instanceof Error ? e.message : String(e)),
  });
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return chunks;
}

it("reports a refused OpenRouter key as a code, not the provider text", async () => {
  const chunks = await readChatStream(async () => {
    throw new APICallError({
      message: "No auth credentials found",
      url: "https://openrouter.ai/api/v1/chat/completions",
      requestBodyValues: {},
      statusCode: 401,
    });
  });
  expect(chunks).toContainEqual({
    type: "error",
    errorText: "OPENROUTER_AUTH_FAILED",
  });
});

it("hides raw provider text when the stream throws mid-read", async () => {
  let pulls = 0;
  const read = readChatStream(async () => ({
    stream: new ReadableStream({
      pull(controller) {
        if (pulls++ === 0) {
          controller.enqueue({ type: "stream-start", warnings: [] });
          controller.enqueue({ type: "text-start", id: "0" });
          controller.enqueue({ type: "text-delta", id: "0", delta: "hi" });
        } else {
          controller.error(new Error("raw provider text"));
        }
      },
    }),
  }));
  await expect(read).rejects.toHaveProperty("message", "INTERNAL_ERROR");
});
