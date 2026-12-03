import type {
  ACTION_RETURN_REASONS,
  ActionEventReason,
  EffortLevel,
  GrowthActionOrigin,
  GrowthActionStatus,
  GrowthActionType,
  IMPACT_METRICS,
  MEASUREMENT_REASONS,
  MEASUREMENT_STATUSES,
  OpportunityLevel,
  UserActionStatus,
} from "@/types/schemas/growthActions";

export const TYPE_LABELS: Record<GrowthActionType, string> = {
  content: "Content",
  optimize: "Optimize",
  outreach: "Outreach",
  technical: "Technical",
  schema: "Schema",
  indexing: "Indexing",
  facts: "Facts",
  other: "Other",
};

export const STATUS_LABELS: Record<GrowthActionStatus, string> = {
  proposed: "Proposed",
  open: "Open",
  in_progress: "In progress",
  done: "Done",
  measured: "Measured",
  dismissed: "Dismissed",
  no_longer_applies: "No longer applies",
};

export const OPPORTUNITY_LABELS: Record<OpportunityLevel, string> = {
  high: "High",
  medium: "Medium",
  low: "Low",
};

export const EFFORT_LABELS: Record<EffortLevel, string> = {
  small: "Small",
  medium: "Medium",
  large: "Large",
};

export const ORIGIN_LABELS: Record<GrowthActionOrigin, string> = {
  imported: "Imported",
  analysis: "Analysis",
  agent: "Agent",
  user: "Created by a person",
};

export const EVENT_LABELS: Record<ActionEventReason, string> = {
  kept: "Kept",
  dismissed: "Dismissed",
  started: "Started",
  completed: "Marked done",
  reopened: "Reopened",
  source_closed: "Closed at its source",
  resolved_automatically: "Resolved automatically",
  recheck_passed: "Re-check passed",
  no_longer_applies: "No longer applies",
  opportunity_rose: "Returned: opportunity rose",
  reappeared: "Returned: found again",
  measured: "Measured",
  imported: "Imported",
  created: "Created",
};

export const METRIC_LABELS: Record<(typeof IMPACT_METRICS)[number], string> = {
  ai_visibility: "AI visibility",
  ai_citation_rate: "AI citation rate",
  gsc_clicks: "Search clicks",
  gsc_impressions: "Search impressions",
  gsc_position: "Average search position",
  rank_position: "Tracked rank",
};

export const MEASUREMENT_STATUS_LABELS: Record<
  (typeof MEASUREMENT_STATUSES)[number],
  string
> = {
  pending: "Pending",
  compared: "Compared",
  not_enough_data: "Not enough data",
};

export const MEASUREMENT_REASON_LABELS: Record<
  (typeof MEASUREMENT_REASONS)[number],
  string
> = {
  too_few_answers:
    "Fewer than 3 answers from AI engines that answered in both periods",
  no_impressions: "Too few search impressions",
  no_rank_data: "No rank check in both periods",
  not_connected: "Search Console not connected or not reachable",
  target_removed: "Target was removed",
  reopened: "Action was reopened",
};

export const RETURN_LABELS: Record<
  (typeof ACTION_RETURN_REASONS)[number],
  string
> = {
  opportunity_rose: "Opportunity rose",
  reappeared: "Found again",
};

const REOPEN: { value: UserActionStatus; label: string }[] = [
  { value: "open", label: "Reopen" },
];

const NEXT_STATUSES: Record<
  GrowthActionStatus,
  { value: UserActionStatus; label: string }[]
> = {
  proposed: [
    { value: "open", label: "Keep" },
    { value: "dismissed", label: "Dismiss" },
  ],
  open: [
    { value: "in_progress", label: "Start" },
    { value: "done", label: "Mark done" },
    { value: "dismissed", label: "Dismiss" },
  ],
  in_progress: [
    { value: "open", label: "Move back to open" },
    { value: "done", label: "Mark done" },
    { value: "dismissed", label: "Dismiss" },
  ],
  done: REOPEN,
  measured: REOPEN,
  dismissed: REOPEN,
  no_longer_applies: [],
};

/** The moves the server allows a person to make from `status`. */
export const nextStatuses = (status: GrowthActionStatus) =>
  NEXT_STATUSES[status];

// Due dates and evidence dates are UTC days.
export const formatDay = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

export function memberName(
  members: { userId: string; name: string; email: string }[] | undefined,
  userId: string,
) {
  const member = members?.find((m) => m.userId === userId);
  return member ? member.name || member.email : "Unknown member";
}
