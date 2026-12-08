import type { BacklinkChangeFilters } from "@/types/schemas/monitoring";
import { BacklinkStateRepository } from "../repositories/BacklinkStateRepository";

async function listChanges(projectId: string, filters: BacklinkChangeFilters) {
  return BacklinkStateRepository.listChanges(projectId, {
    kinds: filters.kind,
    domain: filters.domain?.toLowerCase().replace(/^www\./, ""),
    targetUrl: filters.targetUrl,
    from: filters.from,
    to: filters.to,
    cursor: filters.cursor,
    limit: filters.limit,
  });
}

export const BacklinkChangeService = { listChanges };
