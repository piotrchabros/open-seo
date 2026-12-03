import type { LanguageModelV3 } from "@openrouter/ai-sdk-provider";
import { subscribe } from "agents/observability";
import type { StreamTextTransform, TextStreamPart, ToolSet } from "ai";
import { z } from "zod";
import { describeError, toClientError } from "@/server/lib/errors";
import { isHostedServerAuthMode } from "@/server/lib/runtime-env";

// The chat agent's most common failure modes — a provider stream dying
// mid-turn ("chat:request:failed", stage "stream") and a DO restart whose
// recovery gives up ("chat:recovery:exhausted") — never reach an onChatError
// hook; their only signal is the agents:chat diagnostics channel, which is
// silent without a subscriber. This module-level subscription puts them in
// the Workers logs for every chat DO in the isolate. The user-visible residue
// of these is the replayed "Something went wrong" banner plus a
// partially-streamed assistant message. For a model stream failure,
// chat:request:failed now carries only the error code; the cause is in the
// "[chat] model stream failed" log line.
subscribe("chat", (event) => {
  if (
    event.type === "chat:request:failed" ||
    event.type === "chat:recovery:exhausted"
  ) {
    console.error(
      `[chat] ${event.type}`,
      { agent: event.agent, name: event.name },
      event.payload,
    );
  }
});

function loggedClientError(error: unknown): Error {
  console.error(`[chat] model stream failed: ${describeError(error)}`, error);
  return toClientError(error);
}

// Think sends a failed model stream's message to the client and stores it as
// the terminal record without calling onChatError. Error parts and a stream
// that throws mid-read both become a bare code here, after the SDK's retries.
// Think's reactive overflow classifier (off for SAM) would see only the code.
export const clientErrorTransform: StreamTextTransform<ToolSet> = () => {
  const { readable, writable } = new TransformStream<
    TextStreamPart<ToolSet>,
    TextStreamPart<ToolSet>
  >();
  const reader = readable.getReader();
  return {
    writable,
    readable: new ReadableStream<TextStreamPart<ToolSet>>({
      async pull(controller) {
        try {
          const { done, value } = await reader.read();
          if (done) controller.close();
          else if (value.type === "error")
            controller.enqueue({
              ...value,
              error: loggedClientError(value.error),
            });
          else controller.enqueue(value);
        } catch (error) {
          controller.error(loggedClientError(error));
        }
      },
      cancel: (reason: unknown) => reader.cancel(reason),
    }),
  };
};

// OpenRouter (with usage accounting on) reports the real USD cost of each
// response under providerMetadata.openrouter.usage.cost. Used by SAM to meter
// LLM spend against the credit pool.
const openRouterUsageSchema = z.object({
  openrouter: z.object({ usage: z.object({ cost: z.number() }) }),
});

export function openRouterCostUsd(providerMetadata: unknown): number {
  const parsed = openRouterUsageSchema.safeParse(providerMetadata);
  return parsed.success ? parsed.data.openrouter.usage.cost : 0;
}

/**
 * The cost hosted billing settles, so hosted fails closed when it is missing.
 * Off hosted nothing is billed, and a self-host's own OPENROUTER_BASE_URL
 * provider may report no cost at all. The AI SDK swallows what onStepFinish
 * throws, so a throw there neither stops nor bills; a caller that knows its
 * call's upper bound passes it and is billed that instead.
 */
export async function requireOpenRouterCostUsd(
  providerMetadata: unknown,
  maxCostUsd?: number | null,
): Promise<number> {
  const parsed = openRouterUsageSchema.safeParse(providerMetadata);
  if (parsed.success) return parsed.data.openrouter.usage.cost;
  if (!(await isHostedServerAuthMode())) return 0;
  if (maxCostUsd == null) throw parsed.error;
  console.error("OpenRouter reported no cost; using the call's upper bound", {
    maxCostUsd,
  });
  return maxCostUsd;
}

// The provider package re-exports only LanguageModelV3 itself, so the stream
// shape is derived from the interface.
type StreamResult = Awaited<ReturnType<LanguageModelV3["doStream"]>>;

// Nothing is generated, so every counter is zero and there is no provider
// finish reason to report.
const NO_USAGE = {
  inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 0, text: 0, reasoning: 0 },
};
const FINISH_STOP = { unified: "stop", raw: undefined } as const;

// A model that ignores its prompt and streams `text` back verbatim. Lets a
// Think agent answer a gated turn through the normal turn pipeline — streamed,
// persisted and rendered like any other assistant message — without ever
// calling a provider: no request, no tokens, and no reasoning channel that
// could leak a chain-of-thought instead of the reply.
export function staticAssistantModel(text: string): LanguageModelV3 {
  return {
    specificationVersion: "v3",
    provider: "openseo",
    modelId: "static-assistant",
    supportedUrls: {},
    doGenerate: async () => ({
      content: [{ type: "text", text }],
      finishReason: FINISH_STOP,
      usage: NO_USAGE,
      warnings: [],
    }),
    doStream: async () => {
      const stream: StreamResult["stream"] = new ReadableStream({
        start(controller) {
          controller.enqueue({ type: "stream-start", warnings: [] });
          controller.enqueue({ type: "text-start", id: "0" });
          controller.enqueue({ type: "text-delta", id: "0", delta: text });
          controller.enqueue({ type: "text-end", id: "0" });
          controller.enqueue({
            type: "finish",
            finishReason: FINISH_STOP,
            usage: NO_USAGE,
          });
          controller.close();
        },
      });
      return { stream };
    },
  };
}
