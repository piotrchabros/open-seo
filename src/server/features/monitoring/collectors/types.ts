import type { BillingCustomerContext } from "@/server/billing/subscription";
import type { SnapshotInput } from "@/shared/monitoring/evaluate";
import type { DataQuality, SkipReason } from "@/types/schemas/monitoring";
import type {
  MonitoredAsset,
  MonitoringProfile,
} from "../repositories/MonitoringRepository";

export type CollectorContext = {
  projectId: string;
  organizationId: string;
  domain: string | null;
  runId: string;
  startedAt: string;
  profile: MonitoringProfile;
  assets: MonitoredAsset[];
  customer: BillingCustomerContext;
};

/** A measurement as a collector reports it; ids and run come from the store. */
export type SnapshotDraft = Omit<SnapshotInput, "collectedAt"> & {
  collectedAt?: string;
};

export type ProviderCost = { costUsd: number; path: string[] };

export type CollectorResult = {
  snapshots: SnapshotDraft[];
  quality: DataQuality;
  /** Billed provider calls, settled against the run's credit hold. */
  costs: ProviderCost[];
  errorMessage?: string | null;
  /** The source could not be read at all; the run is recorded as skipped. */
  skipReason?: SkipReason | null;
};

export type Collector = (ctx: CollectorContext) => Promise<CollectorResult>;
