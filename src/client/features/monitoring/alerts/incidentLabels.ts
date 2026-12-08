import type {
  IncidentEventKind,
  IncidentStatus,
  Severity,
} from "@/types/schemas/monitoring";

export const STATUS_LABELS: Record<IncidentStatus, string> = {
  detected: "Detected",
  acknowledged: "Acknowledged",
  in_progress: "In progress",
  resolved: "Resolved",
};

export const SEVERITY_LABELS: Record<Severity, string> = {
  critical: "Critical",
  warning: "Warning",
};

export const severityVariant = (severity: Severity) =>
  severity === "critical" ? ("destructive" as const) : ("warning" as const);

export const EVENT_LABELS: Record<IncidentEventKind, string> = {
  detected: "Detected",
  updated: "Updated",
  escalated: "Escalated",
  status_changed: "Status changed",
  assigned: "Assigned",
  muted: "Mute changed",
  reopened: "Reopened",
  resolved: "Resolved",
  action_created: "Action created",
};
