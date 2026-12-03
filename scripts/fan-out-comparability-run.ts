import { z } from "zod";
import { aiPromptIsBranded } from "@/server/features/ai-visibility/services/aiVisibilityMatching";

// Fixed by docs/maintainers/fan-out-comparability.md and the approved spend.
// Not read from the app's price constants: a later price edit must not raise
// what was approved. All money is whole micro-USD.
export const SPEND_LIMIT_MICROS = 1_250_000;
export const APPROVED_PRICE_MICROS = 4_000;
const PROMPTS = 30;
const REPEATS = 5;
const MAX_MISSING_ANSWERS = 6;
const MAX_RUN_MS = 24 * 60 * 60 * 1000;
const RESAMPLES = 10_000;
const SEED = 405;

export const inputSchema = z
  .object({
    brandName: z.string().trim().min(2),
    // A bare host: a URL here would never match a citation.
    domain: z.string().regex(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i),
    locationCode: z.int().positive(),
    languageCode: z.string().min(2),
    prompts: z.array(z.string().trim().min(1)).length(PROMPTS),
  })
  .refine((input) => new Set(input.prompts).size === PROMPTS, {
    message: "The prompts must be different from each other.",
  })
  .refine(
    (input) =>
      !input.prompts.some((prompt) =>
        aiPromptIsBranded(prompt, {
          name: input.brandName,
          domain: input.domain,
        }),
      ),
    { message: "The prompts must not name the brand or its domain." },
  );

const replySchema = z.object({
  /** Billed cost in USD, or null when the reply did not say. */
  costUsd: z.number().nonnegative().nullable(),
  /** Why there is no usable answer, or null when there is one. */
  error: z.string().nullable(),
  /** The provider's raw result. */
  result: z.unknown(),
});
export type Reply = z.infer<typeof replySchema>;

export const entrySchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("input"), input: inputSchema }),
  z.object({ type: z.literal("started"), id: z.string(), at: z.string() }),
  replySchema.extend({
    type: z.literal("result"),
    id: z.string(),
    at: z.string(),
  }),
]);
export type Entry = z.infer<typeof entrySchema>;

type Arm = "A" | "B";
export interface Call {
  id: string;
  arm: Arm;
  prompt: number;
}

export const probeCalls: Call[] = [
  { id: "probe-A", arm: "A", prompt: 0 },
  { id: "probe-B", arm: "B", prompt: 0 },
];

const mainId = (arm: Arm, prompt: number, repeat: number) =>
  `main-${arm}-${prompt}-${repeat}`;

/** A and B of a pair run back to back, and the arm that goes first alternates. */
export const mainCalls: Call[] = Array.from(
  { length: REPEATS * PROMPTS },
  (_, pair): Call[] => {
    const repeat = Math.floor(pair / PROMPTS);
    const prompt = pair % PROMPTS;
    const arms: Arm[] = (repeat + prompt) % 2 === 0 ? ["A", "B"] : ["B", "A"];
    return arms.map((arm) => ({
      id: mainId(arm, prompt, repeat),
      arm,
      prompt,
    }));
  },
).flat();

const toMicros = (usd: number) => Math.round(usd * 1_000_000);

/** A started call with no known cost counts at the highest price. */
export function spending(entries: Entry[]) {
  const started = entries.filter((entry) => entry.type === "started").length;
  const known = entries.flatMap((entry) =>
    entry.type === "result" && entry.costUsd !== null
      ? [toMicros(entry.costUsd)]
      : [],
  );
  const highest = Math.max(APPROVED_PRICE_MICROS, ...known);
  return { spent: sum(known) + (started - known.length) * highest, highest };
}

/** Why no further call may start, or null. */
function stopReason(entries: Entry[], now: number): string | null {
  const { spent, highest } = spending(entries);
  if (highest > APPROVED_PRICE_MICROS)
    return "A call cost more than $0.004. This needs a new approval.";
  if (spent + highest > SPEND_LIMIT_MICROS)
    return "The next call could pass the $1.25 limit.";
  const main = entries.flatMap((entry) =>
    entry.type !== "input" && entry.id.startsWith("main-") ? [entry] : [],
  );
  const missing =
    main.filter((entry) => entry.type === "started").length -
    main.filter((entry) => entry.type === "result" && entry.error === null)
      .length;
  if (missing > MAX_MISSING_ANSWERS)
    return `More than ${MAX_MISSING_ANSWERS} answers are missing.`;
  if (main.length > 0 && now - Date.parse(main[0].at) > MAX_RUN_MS)
    return "The main run is older than 24 hours.";
  return null;
}

/** Why the main run may not start, or null. */
export function probeProblem(entries: Entry[]): string | null {
  for (const { id } of probeCalls) {
    const result = entries.find(
      (entry) => entry.type === "result" && entry.id === id,
    );
    if (result?.type !== "result") return `${id} has no recorded result.`;
    if (result.error !== null) return `${id} failed: ${result.error}`;
    if (result.costUsd === null) return `${id} reported no cost.`;
    if (toMicros(result.costUsd) > APPROVED_PRICE_MICROS)
      return `${id} cost $${result.costUsd}, more than $0.004.`;
  }
  return null;
}

/**
 * Runs the calls one at a time. Each is recorded as started before it is
 * sent, so a crash leaves it charged and it is never sent again.
 */
export async function runCalls(
  entries: Entry[],
  calls: Call[],
  send: (call: Call) => Promise<Reply>,
  append: (entry: Entry) => void,
) {
  const record = (entry: Entry) => {
    append(entry);
    entries.push(entry);
  };
  const started = new Set(
    entries.flatMap((entry) => (entry.type === "started" ? [entry.id] : [])),
  );
  let failuresInARow = 0;
  for (const call of calls) {
    if (started.has(call.id)) continue;
    const reason = stopReason(entries, Date.now());
    if (reason) throw new Error(`Stopped. ${reason}`);
    record({ type: "started", id: call.id, at: new Date().toISOString() });
    const reply = await send(call);
    record({
      type: "result",
      id: call.id,
      at: new Date().toISOString(),
      ...reply,
    });
    failuresInARow = reply.error === null ? 0 : failuresInARow + 1;
    if (failuresInARow === 2)
      throw new Error(`Stopped after two failures in a row: ${reply.error}`);
  }
}

/** Why the recorded run cannot prove anything, or null. */
function runProblem(entries: Entry[]): string | null {
  const ids = new Set(
    entries.flatMap((entry) => (entry.type === "started" ? [entry.id] : [])),
  );
  if (mainCalls.some((call) => !ids.has(call.id)))
    return "The main run is not complete.";
  const last = entries[entries.length - 1];
  return (
    probeProblem(entries) ??
    stopReason(entries, last.type === "input" ? 0 : Date.parse(last.at))
  );
}

type Score = { mentioned: boolean; cited: boolean };

export function analyze(entries: Entry[], score: (result: unknown) => Score) {
  const scores = new Map<string, Score>();
  for (const entry of entries)
    if (entry.type === "result" && entry.error === null)
      scores.set(entry.id, score(entry.result));

  // Rows are prompts, columns are repeats. `missing` fills a missing answer.
  const table = (arm: Arm, rate: keyof Score, missing: number) =>
    Array.from({ length: PROMPTS }, (_, prompt) =>
      Array.from({ length: REPEATS }, (__, repeat) => {
        const found = scores.get(mainId(arm, prompt, repeat));
        return found ? Number(found[rate]) : missing;
      }),
    );
  const compare = (rate: keyof Score) => ({
    // Both ways of filling missing answers must pass.
    lowestDifference: compareArms(table("A", rate, 1), table("B", rate, 0)),
    highestDifference: compareArms(table("A", rate, 0), table("B", rate, 1)),
  });
  const rates = { mention: compare("mentioned"), citation: compare("cited") };
  const problem = runProblem(entries);
  const passed = Object.values(rates)
    .flatMap((rate) => Object.values(rate))
    .every((comparison) => comparison.passed);

  const perPrompt = Array.from({ length: PROMPTS }, (_, prompt) => {
    const armRates = (arm: Arm) => {
      const found = Array.from({ length: REPEATS }, (__, repeat) =>
        scores.get(mainId(arm, prompt, repeat)),
      ).filter((value) => value !== undefined);
      const rate = (key: keyof Score) =>
        found.length
          ? sum(found.map((value) => Number(value[key]))) / found.length
          : null;
      return {
        answers: found.length,
        mentionRate: rate("mentioned"),
        citationRate: rate("cited"),
      };
    };
    return { prompt, A: armRates("A"), B: armRates("B") };
  });
  return {
    verdict: !problem && passed ? "proven" : "not proven",
    problem,
    rates,
    perPrompt,
  };
}

/** The statistics of docs/maintainers/fan-out-comparability.md. */
function compareArms(a: number[][], b: number[][]) {
  const random = seededRandom(SEED);
  const pick = (length: number) => Math.floor(random() * length);
  const answers = PROMPTS * REPEATS;
  const observed = (sum(b.flat()) - sum(a.flat())) / answers;
  const sameArm: number[] = [];
  const difference: number[] = [];
  for (let i = 0; i < RESAMPLES; i += 1) {
    let sameArmSum = 0;
    let differenceSum = 0;
    for (let j = 0; j < PROMPTS; j += 1) {
      const prompt = pick(PROMPTS);
      differenceSum += sum(b[prompt]) - sum(a[prompt]);
      for (let k = 0; k < REPEATS; k += 1)
        sameArmSum += a[prompt][pick(REPEATS)] - a[prompt][pick(REPEATS)];
    }
    // Drawing from 5 answers understates their variance by 4/5.
    sameArm.push((sameArmSum / answers) * Math.sqrt(REPEATS / (REPEATS - 1)));
    difference.push(differenceSum / answers);
  }
  const sameArmRange = middle95(sameArm);
  const differenceInterval = middle95(difference);
  const rateA = sum(a.flat()) / answers;
  return {
    rateA,
    rateB: sum(b.flat()) / answers,
    observed,
    sameArmRange,
    differenceInterval,
    passed:
      rateA > 0 &&
      rateA < 1 &&
      observed >= sameArmRange[0] &&
      observed <= sameArmRange[1] &&
      differenceInterval[0] >= -0.05 &&
      differenceInterval[1] <= 0.05,
  };
}

function middle95(values: number[]): [number, number] {
  const sorted = Float64Array.from(values).sort();
  const tail = Math.floor(sorted.length * 0.025);
  return [sorted[tail], sorted[sorted.length - 1 - tail]];
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/** mulberry32: the same file always gives the same analysis. */
function seededRandom(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
