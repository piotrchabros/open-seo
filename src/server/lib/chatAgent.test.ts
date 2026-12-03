import type { LanguageModelV3 } from "@openrouter/ai-sdk-provider";
import { APICallError, streamText } from "ai";
import { beforeEach, expect, it, vi } from "vitest";
import { isHostedServerAuthMode } from "@/server/lib/runtime-env";
import {
  clientErrorTransform,
  requireOpenRouterCostUsd,
  staticAssistantModel,
} from "./chatAgent";

vi.mock("@/server/lib/runtime-env", () => ({
  isHostedServerAuthMode: vi.fn(),
}));

// A self-host's OPENROUTER_BASE_URL server reports token usage but no cost.
const noCost = { openrouter: { usage: { promptTokens: 10 } } };

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(isHostedServerAuthMode).mockResolvedValue(false);
});

it("treats a missing cost as free off hosted, and refuses it on hosted", async () => {
  await expect(requireOpenRouterCostUsd(noCost)).resolves.toBe(0);
  await expect(requireOpenRouterCostUsd(noCost, 1)).resolves.toBe(0);
  vi.mocked(isHostedServerAuthMode).mockResolvedValue(true);
  await expect(requireOpenRouterCostUsd(noCost)).rejects.toThrow();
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
