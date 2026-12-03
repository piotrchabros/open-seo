import { expect, it, vi } from "vitest";
import {
  analyze,
  mainCalls,
  runCalls,
  type Entry,
  type Reply,
} from "./fan-out-comparability-run";

const at = new Date().toISOString();
const answered: Reply = { costUsd: 0.004, error: null, result: null };
const started = (id: string): Entry => ({ type: "started", id, at });
const finished = (id: string, reply = answered): Entry[] => [
  started(id),
  { type: "result", id, at, ...reply },
];

it("counts a started call without a result as charged, and stops before the limit", async () => {
  // 310 known charges and one lost reply: 1.244 of 1.25 USD.
  const entries = [
    ...Array.from({ length: 310 }, (_, i) => finished(`main-old-${i}`)).flat(),
    started("main-lost"),
  ];
  const send = vi.fn(async () => answered);

  await expect(runCalls(entries, mainCalls, send, () => {})).rejects.toThrow(
    "$1.25 limit",
  );
  expect(send).toHaveBeenCalledTimes(1);
});

it("records a call before sending it and never sends it again", async () => {
  const [lost, next] = mainCalls;
  const entries = [started(lost.id)];
  const log: string[] = [];

  await runCalls(
    entries,
    [lost, next],
    async (call) => {
      log.push(`send ${call.id}`);
      return answered;
    },
    (entry) => log.push(entry.type),
  );

  expect(log).toEqual(["started", `send ${next.id}`, "result"]);
});

it("stops at the first call above the approved price", async () => {
  const send = vi.fn(async () => ({ ...answered, costUsd: 0.0041 }));

  await expect(runCalls([], mainCalls, send, () => {})).rejects.toThrow(
    "new approval",
  );
  expect(send).toHaveBeenCalledTimes(1);
});

it("proves a stable run, but not one with a shifted arm or a missing call", () => {
  // Two of 30 prompts name the brand in two of five answers.
  const run = (armBShift: boolean) =>
    ["probe-A", "probe-B", ...mainCalls.map((call) => call.id)].flatMap(
      (id) => {
        const [, arm, prompt, repeat] = id.split("-");
        const named =
          (Number(prompt) < 2 && Number(repeat) < 2) ||
          (armBShift && arm === "B" && Number(prompt) < 9);
        return finished(id, { ...answered, result: named });
      },
    );
  const verdict = (entries: Entry[]) =>
    analyze(entries, (result) => ({
      mentioned: result === true,
      cited: result === true,
    })).verdict;

  expect(verdict(run(false))).toBe("proven");
  expect(verdict(run(true))).toBe("not proven");
  expect(verdict(run(false).slice(0, -2))).toBe("not proven");
});
