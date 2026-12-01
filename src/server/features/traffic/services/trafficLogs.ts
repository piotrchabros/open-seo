import { AppError } from "@/server/lib/errors";
import { TrafficAggregatesRepository } from "../repositories/TrafficAggregatesRepository";
import {
  botInfo,
  requireSite,
  type ProjectScope,
  type ViewInput,
} from "./trafficViews";

const LOGS_PAGE_SIZE = 100;

export async function getLogs(
  scope: ProjectScope,
  input: ViewInput & { statusClass?: number; cursor?: string },
) {
  const site = await requireSite(scope);
  let cursor: { ts: string; id: string } | undefined;
  if (input.cursor) {
    const split = input.cursor.lastIndexOf("|");
    if (split <= 0 || split === input.cursor.length - 1) {
      throw new AppError("VALIDATION_ERROR", "Invalid cursor.");
    }
    cursor = {
      ts: input.cursor.slice(0, split),
      id: input.cursor.slice(split + 1),
    };
  }
  const hits = await TrafficAggregatesRepository.listHits(site.id, {
    range: { from: input.from, to: input.to },
    botIds: input.bots,
    statusClass: input.statusClass,
    cursor,
    limit: LOGS_PAGE_SIZE + 1,
  });
  const page = hits.slice(0, LOGS_PAGE_SIZE);
  const last = page.at(-1);
  return {
    rows: page.map((r) => ({ ...r, ...botInfo(r.botId) })),
    nextCursor:
      hits.length > LOGS_PAGE_SIZE && last ? `${last.ts}|${last.id}` : null,
  };
}
