import { sortBy } from "remeda";
import type { growthActions, growthActionSources } from "@/db/schema";
import type {
  ACTION_EVIDENCE_KINDS,
  ACTION_PROVENANCES,
  ActionActorKind,
  ActionEventReason,
  ActionSourceKind,
  ActionSourceState,
  ActionTargetKind,
  EffortLevel,
  GrowthActionStatus,
  GrowthActionType,
} from "@/types/schemas/growthActions";

export type ActionActor = {
  kind: ActionActorKind;
  userId: string | null;
  label: string | null;
};

/** Reads and the daily job sync as the system, never as whoever is looking. */
export const SYSTEM_ACTOR: ActionActor = {
  kind: "system",
  userId: null,
  label: null,
};

/** The importer's verdict on one finding. No verdict means "nothing known". */
export type CandidateSource = {
  sourceKey: string;
  kind: ActionSourceKind;
  state: ActionSourceState;
  /** How a person closed it; null unless `state` is `closed`. */
  closedAs: "done" | "dismissed" | null;
  label: string;
  /** When the finding last said so; for an audit, its `completed_at`. */
  seenAt: string;
  contentRecommendationId: string | null;
  schemaRecommendationId: string | null;
  auditId: string | null;
  issueType: string | null;
  citedPageId: string | null;
  /** Only a topic source has one. */
  topicId?: string;
  /** Only a brand statement source has one. */
  brandStatementId?: string | null;
};

export type CandidateTarget = {
  kind: ActionTargetKind;
  targetKey: string;
  label: string;
  promptId: string | null;
  url: string | null;
  keyword: string | null;
};

export type CandidateEvidence = {
  evidenceKey: string;
  /** The candidate source this evidence came from. */
  sourceKey: string;
  position: number;
  kind: (typeof ACTION_EVIDENCE_KINDS)[number];
  label: string;
  valueText: string | null;
  provenance: (typeof ACTION_PROVENANCES)[number];
  fromDate: string | null;
  observedAt: string;
  sampleSize: number | null;
  engines: string | null;
  href: string | null;
  /** Only an AI answer has one. */
  observationId?: string | null;
};

export type ActionCandidate = {
  dedupeKey: string;
  type: GrowthActionType;
  theme: string;
  title: string;
  reason: string;
  steps: string;
  effort: EffortLevel;
  factors: {
    demand: number | null;
    gap: number | null;
    business: number | null;
  };
  smallSample: boolean;
  contentItemId?: string;
  sources: CandidateSource[];
  targets: CandidateTarget[];
  evidence: CandidateEvidence[];
};

/** A finding reports the problem now: open, or closed by a person. */
export const isReported = (candidate: ActionCandidate) =>
  candidate.sources.some((s) => s.state === "open" || s.state === "closed");

export type StoredAction = typeof growthActions.$inferSelect;
export type StoredSource = typeof growthActionSources.$inferSelect;

/** A status change carried over to the recommendations behind an action. */
export type SourceWrite = {
  to: "open" | "done" | "dismissed";
  contentIds: string[];
  /** Newest first: of several rows with one key, only the first can reopen. */
  schemaIds: string[];
  /** Only a person's reopen also reopens resolved schema rows. */
  includeResolved: boolean;
};

/** The differences one change writes to one stored action. */
export type ActionPlan = {
  /** As read: its `lastEventId` guards every write. */
  action: StoredAction;
  /** Changed fields only; never `status` or `lastEventId`. */
  patch: Partial<Omit<StoredAction, "status" | "lastEventId">>;
  status: {
    to: GrowthActionStatus;
    reason: ActionEventReason;
    eventId: string;
    actor: ActionActor;
    note: string | null;
  } | null;
  sourceUpdates: { id: string; set: Partial<StoredSource> }[];
  newSources: CandidateSource[];
  sourceWrite: SourceWrite | null;
};

/** The recommendations a source write reaches; a removed source has none. */
export function recommendationIds(
  sources: Pick<
    StoredSource,
    "contentRecommendationId" | "schemaRecommendationId" | "lastSeenAt"
  >[],
): Pick<SourceWrite, "contentIds" | "schemaIds"> {
  const newestFirst = sortBy(sources, [(source) => source.lastSeenAt, "desc"]);
  return {
    contentIds: newestFirst.flatMap((s) => s.contentRecommendationId ?? []),
    schemaIds: newestFirst.flatMap((s) => s.schemaRecommendationId ?? []),
  };
}

/** Derived, never stored: the finding behind the source was deleted. */
export function isSourceRemoved(source: StoredSource): boolean {
  switch (source.kind) {
    case "content_recommendation":
      return source.contentRecommendationId === null;
    case "schema_recommendation":
      return source.schemaRecommendationId === null;
    case "audit_issue":
      return source.auditId === null;
    case "cited_page":
      return source.citedPageId === null;
    case "topic":
      return source.topicId === null;
    case "brand_statement":
      return source.brandStatementId === null;
    default:
      return false;
  }
}
