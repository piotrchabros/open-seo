import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import process from "node:process";
import { isEveryAppAuthMode } from "@/lib/auth-mode";
import { parseDataforseoAnswer } from "@/server/features/ai-visibility/providers/dataforseoEvidence";
import { matchAiBrand } from "@/server/features/ai-visibility/services/aiVisibilityMatching";
import { aiTrackingTaskBody } from "@/server/lib/dataforseo/ai-tracking";
import { dataforseoPost } from "@/server/lib/dataforseo/core";
import { loadLocalEnv, parseArgs } from "./cli-utils";
import {
  analyze,
  APPROVED_PRICE_MICROS,
  entrySchema,
  inputSchema,
  mainCalls,
  probeCalls,
  probeProblem,
  runCalls,
  spending,
  SPEND_LIMIT_MICROS,
  type Call,
  type Entry,
  type Reply,
} from "./fan-out-comparability-run";

// One fixed, git-ignored file: the approval covers one run, and a file chosen
// per call would start again from zero spent.
const FILE = ".logs/fan-out-comparability.jsonl";
const LOCK = `${FILE}.lock`;
// The endpoint and timeout of fetchAiTrackingLiveAnswer. That function reports
// a missing cost as 0, so the script reads the reply itself.
const LIVE_PATH = "/v3/ai_optimization/chat_gpt/llm_scraper/live/advanced";
const LIVE_TIMEOUT_MS = 150_000;
const USAGE = `Usage: pnpm billing:fan-out-comparability --input=prompts.json                                    (dry run)
       pnpm billing:fan-out-comparability --input=prompts.json --phase=probe --confirmLive=true (2 paid calls)
       pnpm billing:fan-out-comparability --input=prompts.json --phase=main --confirmLive=true  (300 paid calls)
       pnpm billing:fan-out-comparability --phase=analyze                                       (free)`;

type Input = ReturnType<typeof inputSchema.parse>;

const args = parseArgs(process.argv.slice(2));

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}

async function main() {
  if (args.phase === "analyze") return printAnalysis();
  if (!args.input) throw new Error(`Missing --input.\n${USAGE}`);
  const input = inputSchema.parse(JSON.parse(readFileSync(args.input, "utf8")));
  if (args.confirmLive !== "true") return printPlan(input);

  if (process.env.CI) throw new Error("Refusing to make paid calls in CI.");
  if (args.phase !== "probe" && args.phase !== "main")
    throw new Error(
      `A live run needs --phase=probe or --phase=main.\n${USAGE}`,
    );
  loadLocalEnv();
  // With this key and outside Every App, getDataforseoFetch goes straight to
  // the provider.
  if (!process.env.DATAFORSEO_API_KEY)
    throw new Error("Missing DATAFORSEO_API_KEY. No other key is used.");
  if (isEveryAppAuthMode(process.env.AUTH_MODE))
    throw new Error("AUTH_MODE=everyapp would not use the direct key.");

  mkdirSync(".logs", { recursive: true });
  try {
    writeFileSync(LOCK, String(process.pid), { flag: "wx" });
  } catch {
    throw new Error(
      `${LOCK} exists. If no other run is active, delete it and try again.`,
    );
  }
  try {
    await runLive(input, args.phase);
  } finally {
    rmSync(LOCK);
  }
}

async function runLive(input: Input, phase: "probe" | "main") {
  const { entries, completeBytes } = readEntries();
  // Drop a line that a crash cut short. Its call, if any, stays started.
  if (existsSync(FILE)) truncateSync(FILE, completeBytes);
  const append = (entry: Entry) =>
    appendFileSync(FILE, `${JSON.stringify(entry)}\n`, { flush: true });

  if (entries.length === 0) {
    const first: Entry = { type: "input", input };
    append(first);
    entries.push(first);
  } else if (JSON.stringify(recordedInput(entries)) !== JSON.stringify(input)) {
    throw new Error(`${FILE} was made with a different input.`);
  }
  if (phase === "main") {
    const problem = probeProblem(entries);
    if (problem) throw new Error(`The main run needs a good probe. ${problem}`);
  }

  await runCalls(
    entries,
    phase === "probe" ? probeCalls : mainCalls,
    async (call) => {
      const reply = await send(input, call);
      console.log(
        `${call.id}: ${reply.error ?? "answered"}, cost ${reply.costUsd ?? "unknown"}, fan-out queries ${fanOutCount(reply.result) ?? "absent"}`,
      );
      return reply;
    },
    append,
  );
  console.log(`Spent $${spending(entries).spent / 1_000_000}.`);
  if (phase === "probe")
    console.log(
      probeProblem(entries) ??
        "The probe is good. Review it, then run --phase=main.",
    );
}

/** One request, never repeated. Any failure becomes a recorded reply. */
async function send(input: Input, call: Call): Promise<Reply> {
  const body = aiTrackingTaskBody("chatgpt", input, {
    tag: call.id,
    prompt: input.prompts[call.prompt],
  });
  try {
    const response = await dataforseoPost(
      LIVE_PATH,
      [call.arm === "B" ? { ...body, force_web_search: true } : body],
      {
        maxServerErrorRetries: 0,
        signal: AbortSignal.timeout(LIVE_TIMEOUT_MS),
      },
    );
    const task = response?.tasks?.[0];
    const costs = [response?.cost, task?.cost].filter(
      (cost): cost is number => typeof cost === "number" && cost >= 0,
    );
    const result = task?.result?.[0] ?? null;
    const ok = response?.status_code === 20000 && task?.status_code === 20000;
    const readable = parseDataforseoAnswer(result, "chatgpt")?.answerText;
    return {
      costUsd: costs.length > 0 ? Math.max(...costs) : null,
      error: !ok
        ? `${task?.status_code ?? response?.status_code}: ${task?.status_message ?? response?.status_message}`
        : readable
          ? null
          : "no readable answer",
      result,
    };
  } catch (error) {
    return { costUsd: null, error: String(error), result: null };
  }
}

function readEntries() {
  const text = existsSync(FILE) ? readFileSync(FILE, "utf8") : "";
  const complete = text.slice(0, text.lastIndexOf("\n") + 1);
  return {
    entries: complete
      .split("\n")
      .filter(Boolean)
      .map((line) => entrySchema.parse(JSON.parse(line))),
    completeBytes: Buffer.byteLength(complete),
  };
}

function recordedInput(entries: Entry[]): Input {
  const first = entries[0];
  if (first?.type !== "input")
    throw new Error(`${FILE} has no recorded input.`);
  return first.input;
}

/** The raw field: null when absent, so "no queries" and "not returned" differ. */
function fanOutCount(result: unknown): number | null {
  const queries =
    typeof result === "object" && result !== null
      ? Reflect.get(result, "fan_out_queries")
      : null;
  return Array.isArray(queries) ? queries.length : null;
}

function printPlan(input: Input) {
  const calls = probeCalls.length + mainCalls.length;
  console.log(
    JSON.stringify(
      {
        dryRun: true,
        market: `${input.locationCode}/${input.languageCode}`,
        brand: { name: input.brandName, domain: input.domain },
        calls: {
          probe: probeCalls.length,
          main: mainCalls.length,
          total: calls,
        },
        plannedCostUsd: (calls * APPROVED_PRICE_MICROS) / 1_000_000,
        hardLimitUsd: SPEND_LIMIT_MICROS / 1_000_000,
        file: FILE,
        firstCalls: [...probeCalls, ...mainCalls.slice(0, 4)].map(
          (call) => call.id,
        ),
      },
      null,
      2,
    ),
  );
  console.log("No call was made.");
}

function printAnalysis() {
  const { entries } = readEntries();
  const input = recordedInput(entries);
  const brand = { name: input.brandName, domain: input.domain, own: true };
  const analysis = analyze(entries, (result) => {
    const answer = parseDataforseoAnswer(result, "chatgpt");
    if (!answer) throw new Error("A recorded answer can no longer be read.");
    return matchAiBrand(answer, brand);
  });
  const fanOut = (["A", "B"] as const).map((arm) => {
    const counts = entries.flatMap((entry) =>
      entry.type === "result" &&
      entry.error === null &&
      entry.id.startsWith(`main-${arm}-`)
        ? [fanOutCount(entry.result)]
        : [],
    );
    return {
      arm,
      answers: counts.length,
      withField: counts.filter((count) => count !== null).length,
      withQueries: counts.filter((count) => count !== null && count > 0).length,
    };
  });
  console.log(
    JSON.stringify(
      { ...analysis, fanOut, spentUsd: spending(entries).spent / 1_000_000 },
      null,
      2,
    ),
  );
}
