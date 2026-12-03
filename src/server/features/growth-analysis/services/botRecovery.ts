// Proof that AI bot errors are gone: every page that was reported is requested
// again, often enough to count, and none of the requests fails.
import { TrafficAggregatesRepository } from "@/server/features/traffic/repositories/TrafficAggregatesRepository";
import { MAX_TARGETS } from "@/server/features/growth-actions/services/auditFindings";
import { loadSignals } from "./signalEvidence";

export const MIN_BOT_HITS = 3;

export async function clearedBotErrors(input: {
  projectId: string;
  siteId: string;
  host: string;
  range: { from: string; to: string };
  botIds: string[];
}): Promise<string[]> {
  const signals = await loadSignals(input.projectId);
  const open = [...signals]
    .filter(
      ([key, signal]) =>
        signal.state !== "resolved" &&
        (key === `signal:bot-errors:4xx:${input.host}` ||
          key === `signal:bot-errors:5xx:${input.host}`),
    )
    .map(([key, signal]) => ({
      key,
      paths: signal.evidence.flatMap((row) =>
        row.evidenceKey.startsWith("path:") ? [row.evidenceKey.slice(5)] : [],
      ),
    }))
    // No paths, or a list that may be cut at the target limit, proves nothing.
    .filter(({ paths }) => paths.length > 0 && paths.length < MAX_TARGETS);
  if (open.length === 0) return [];

  const paths = [...new Set(open.flatMap((signal) => signal.paths))];
  const hits = new Map(
    (
      await TrafficAggregatesRepository.hitsByPath(
        input.siteId,
        input.range,
        input.botIds,
        paths,
      )
    ).map((row) => [row.path, row]),
  );
  return open
    .filter(({ paths: own }) =>
      own.every((path) => {
        const row = hits.get(path);
        return !!row && row.hits >= MIN_BOT_HITS && row.errors === 0;
      }),
    )
    .map(({ key }) => key);
}
