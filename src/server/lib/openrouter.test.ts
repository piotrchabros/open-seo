import { generateText, streamText } from "ai";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { z } from "zod";

const completion = () =>
  Response.json({
    choices: [
      {
        message: { role: "assistant", content: "ok" },
        finish_reason: "stop",
      },
    ],
  });

// The egress country is cached per module (one lookup per isolate), so each
// test needs a fresh module to run its own lookup.
beforeEach(() => {
  vi.resetModules();
});

async function requestedModel(trace: () => Promise<Response>) {
  const fetchMock = vi
    .spyOn(globalThis, "fetch")
    .mockImplementationOnce(trace)
    .mockResolvedValueOnce(completion());
  const { buildChatAgentModel } = await import("./openrouter");
  await generateText({
    model: buildChatAgentModel({ apiKey: "key" }),
    prompt: "hi",
  });
  const body = z
    .object({ model: z.string() })
    .parse(JSON.parse(z.string().parse(fetchMock.mock.calls[1]?.[1]?.body)));
  return body.model;
}

it("sends OpenAI calls to MiniMax M3 from a country where OpenAI is blocked", async () => {
  expect(
    await requestedModel(async () => new Response("colo=HKG\nloc=HK\n")),
  ).toBe("minimax/minimax-m3");
});

it("sends requests to a custom base URL without the region lookup", async () => {
  const fetchMock = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(completion());
  const { buildChatAgentModel } = await import("./openrouter");
  await generateText({
    model: buildChatAgentModel({
      apiKey: "key",
      baseURL: "https://llm.example.com/v1",
    }),
    prompt: "hi",
  });
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(fetchMock).toHaveBeenCalledWith(
    "https://llm.example.com/v1/chat/completions",
    expect.anything(),
  );
});

it("stays on OpenAI when the country lookup fails", async () => {
  expect(
    await requestedModel(async () => {
      throw new Error("offline");
    }),
  ).toBe("openai/gpt-5.6-luna");
});

// The cost estimate of a topic build relies on this ceiling.
it.each([
  // A non-fallback id, so no country lookup runs first.
  { model: "anthropic/claude", provider: {} },
  { model: "minimax/minimax-m3", provider: { zdr: true } },
])("sends max_price to $model", async ({ model, provider }) => {
  const fetchMock = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(completion());
  const maxPrice = { prompt: 2.5, completion: 10 };
  const { buildChatAgentModel } = await import("./openrouter");
  await generateText({
    model: buildChatAgentModel({ apiKey: "key" }, model, "low", maxPrice),
    prompt: "hi",
  });
  expect(
    JSON.parse(z.string().parse(fetchMock.mock.calls[0]?.[1]?.body)),
  ).toMatchObject({ provider: { ...provider, max_price: maxPrice } });
});

const chunk = (data: object) =>
  new TextEncoder().encode(
    `data: ${JSON.stringify({ id: "gen-1", ...data })}\n\n`,
  );

it("reports the generation id onStepFinish sees, also for a stopped stream", async () => {
  const text = chunk({ choices: [{ delta: { content: "Hello" } }] });
  const finish = chunk({
    choices: [{ delta: {}, finish_reason: "stop" }],
    usage: {
      prompt_tokens: 1,
      completion_tokens: 1,
      total_tokens: 2,
      cost: 0.1,
    },
  });
  const { buildSamChatModel } = await import("./openrouter");
  const run = async (stop: boolean) => {
    vi.spyOn(globalThis, "fetch").mockImplementationOnce(
      async (_url, init) =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(text);
              if (!stop) {
                controller.enqueue(finish);
                controller.close();
              }
              // As real fetch does: an abort errors the body.
              init?.signal?.addEventListener("abort", () =>
                controller.error(init.signal?.reason),
              );
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        ),
    );
    const reported = new Set<string>();
    const finished: string[] = [];
    const abort = new AbortController();
    const result = streamText({
      model: buildSamChatModel(
        // A custom base URL skips the country lookup.
        {
          OPENROUTER_API_KEY: "key",
          OPENROUTER_BASE_URL: "https://llm.example.com/v1",
        },
        "low",
        (id) => reported.add(id),
      ),
      prompt: "hi",
      abortSignal: abort.signal,
      onStepFinish: (step) => void finished.push(step.response.id),
    });
    for await (const part of result.fullStream) {
      if (stop && part.type === "text-delta") abort.abort();
    }
    return { reported: [...reported], finished };
  };

  expect(await run(false)).toEqual({
    reported: ["gen-1"],
    finished: ["gen-1"],
  });
  expect(await run(true)).toEqual({ reported: ["gen-1"], finished: [] });
});

it("retries the generation lookup until OpenRouter has the record", async () => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(
      Response.json({ error: { code: 404 } }, { status: 404 }),
    )
    .mockResolvedValueOnce(Response.json({ data: { total_cost: 0.12 } }));
  const { fetchGenerationCostUsd } = await import("./openrouter");
  const cost = fetchGenerationCostUsd({ OPENROUTER_API_KEY: "key" }, "gen-1");
  await vi.runAllTimersAsync();
  expect(await cost).toBe(0.12);
});
