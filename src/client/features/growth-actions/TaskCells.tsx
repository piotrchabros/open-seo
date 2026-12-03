import { useQuery } from "@tanstack/react-query";
import type { MouseEvent } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import { Input } from "@/client/components/ui/input";
import { nextStatuses, STATUS_LABELS } from "./labels";
import {
  assignableMembersQueryOptions,
  useChangeActionStatus,
  useUpdateAction,
  type ActionRow,
} from "./queries";

type CellProps = { projectId: string; action: ActionRow };

const UNASSIGNED = "unassigned";

// The cells sit in a clickable row; editing must not open the sheet.
const stopRowClick = { onClick: (e: MouseEvent) => e.stopPropagation() };

export function StatusCell({ projectId, action }: CellProps) {
  const change = useChangeActionStatus(projectId);
  const moves = nextStatuses(action.status);
  const items = [
    { value: action.status, label: STATUS_LABELS[action.status] },
    ...moves,
  ];
  return (
    <div {...stopRowClick}>
      <Select
        items={items}
        value={action.status}
        disabled={moves.length === 0 || change.isPending}
        onValueChange={(to) => {
          const move = moves.find((m) => m.value === to);
          if (move) change.mutate({ actionIds: [action.id], to: move.value });
        }}
      >
        <SelectTrigger size="sm" aria-label={`Status of ${action.title}`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem
              key={item.value}
              value={item.value}
              // The current status is shown, not chosen.
              disabled={item.value === action.status}
            >
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function AssigneeCell({ projectId, action }: CellProps) {
  const members = useQuery(assignableMembersQueryOptions(projectId));
  const update = useUpdateAction(projectId);
  const current = action.assigneeUserId;
  const items = [
    { value: UNASSIGNED, label: "Unassigned" },
    ...(members.data ?? []).map((m) => ({
      value: m.userId,
      label: m.name || m.email,
    })),
  ];
  // A former member must still render, or the select shows a raw id.
  if (current && !items.some((item) => item.value === current)) {
    items.push({ value: current, label: "Unknown member" });
  }
  return (
    <div {...stopRowClick}>
      <Select
        items={items}
        value={current ?? UNASSIGNED}
        disabled={!members.data || update.isPending}
        onValueChange={(value) => {
          if (value === null) return;
          const assigneeUserId = value === UNASSIGNED ? null : value;
          if (assigneeUserId !== current) {
            update.mutate({ actionId: action.id, patch: { assigneeUserId } });
          }
        }}
      >
        <SelectTrigger size="sm" aria-label={`Assignee of ${action.title}`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function DueDateCell({ projectId, action }: CellProps) {
  const update = useUpdateAction(projectId);
  return (
    <div {...stopRowClick}>
      <Input
        type="date"
        // Remounts when the saved value changes; a failed save keeps the typed value.
        key={action.dueDate ?? ""}
        defaultValue={action.dueDate ?? ""}
        aria-label={`Due date of ${action.title}`}
        className="h-7 w-36"
        // onChange fires for partial years, so commit on blur only.
        onBlur={(e) => {
          // A half-typed date reads as "", which must not clear the saved one.
          if (e.target.validity.badInput) return;
          const dueDate = e.target.value || null;
          if (dueDate !== action.dueDate) {
            update.mutate({ actionId: action.id, patch: { dueDate } });
          }
        }}
      />
    </div>
  );
}
