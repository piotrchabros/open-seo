import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { sortBy } from "remeda";
import { CalendarDays, List } from "lucide-react";
import { EmptyState } from "@/client/components/EmptyState";
import { QueryState } from "@/client/components/QueryState";
import { SegmentedToggle } from "@/client/components/SegmentedToggle";
import { Input } from "@/client/components/ui/input";
import { DEFAULT_PLAN_CAPACITY } from "@/types/schemas/contentPlan";
import type { ContentPlanItem } from "@/types/schemas/contentPlan";
import { contentPlanQueryOptions, useSetPlanCapacity } from "./planQueries";
import {
  PlanAuthorCell,
  PlanDueDateCell,
  PlanRowActions,
  PlanStatusBadge,
  PlanTable,
} from "./PlanTable";

type View = "calendar" | "list";

const VIEWS = [
  {
    value: "calendar",
    icon: <CalendarDays className="size-3.5" />,
    label: "Calendar",
  },
  { value: "list", icon: <List className="size-3.5" />, label: "List" },
] as const;

const monthLabel = (month: string) =>
  new Date(`${month}-01`).toLocaleDateString(undefined, {
    year: "numeric",
    month: "long",
    timeZone: "UTC",
  });

/** Items by due month, oldest first. A month without items is not listed. */
function groupByMonth(items: ContentPlanItem[]) {
  const months = new Map<string, ContentPlanItem[]>();
  for (const item of sortBy(items, (i) => i.dueDate)) {
    const month = item.dueDate.slice(0, 7);
    months.set(month, [...(months.get(month) ?? []), item]);
  }
  return [...months];
}

function CapacityInput({
  projectId,
  capacity,
}: {
  projectId: string;
  capacity: number;
}) {
  const save = useSetPlanCapacity(projectId);
  return (
    <label className="flex items-center gap-2 text-sm">
      Articles per month
      <Input
        type="number"
        min={1}
        max={60}
        step={1}
        // Remounts when the saved value changes; a failed save keeps the typed value.
        key={capacity}
        defaultValue={capacity}
        className="h-7 w-20"
        // Commit on blur only; an empty or invalid value is never sent.
        onBlur={(e) => {
          const value = e.target.valueAsNumber;
          if (!Number.isInteger(value) || value < 1 || value > 60) {
            e.target.value = String(capacity);
            return;
          }
          if (value !== capacity) save.mutate(value);
        }}
      />
      <span className="text-xs text-muted-foreground">
        Default {DEFAULT_PLAN_CAPACITY}
      </span>
    </label>
  );
}

function Months({
  projectId,
  items,
  capacity,
}: {
  projectId: string;
  items: ContentPlanItem[];
  capacity: number;
}) {
  const months = useMemo(() => groupByMonth(items), [items]);
  return (
    <div className="space-y-6">
      {months.map(([month, monthItems]) => (
        <section key={month} className="space-y-2">
          <h3 className="text-sm font-semibold">
            {monthLabel(month)}{" "}
            <span className="font-normal text-muted-foreground">
              {monthItems.length} of {capacity}
            </span>
          </h3>
          <ul className="divide-y divide-border rounded-lg border border-border">
            {monthItems.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center gap-3 px-3 py-2"
              >
                <p
                  className="min-w-40 flex-1 truncate font-medium"
                  data-ph-mask
                >
                  {item.topic}
                </p>
                <PlanAuthorCell projectId={projectId} item={item} />
                <PlanDueDateCell projectId={projectId} item={item} />
                <PlanStatusBadge status={item.status} />
                <PlanRowActions projectId={projectId} item={item} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function PlanCalendar({ projectId }: { projectId: string }) {
  const planQuery = useQuery(contentPlanQueryOptions(projectId));
  const [view, setView] = useState<View>("calendar");
  return (
    <QueryState query={planQuery} errorFallback="Could not load the plan.">
      {(plan) =>
        plan.items.length === 0 ? (
          <EmptyState
            title="Nothing planned yet"
            description="Accept topics on the Topics tab to add them to the plan."
            action={
              <CapacityInput projectId={projectId} capacity={plan.capacity} />
            }
          />
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <CapacityInput projectId={projectId} capacity={plan.capacity} />
              <SegmentedToggle
                showLabels
                items={[...VIEWS]}
                value={view}
                onChange={setView}
              />
            </div>
            {view === "calendar" ? (
              <Months
                projectId={projectId}
                items={plan.items}
                capacity={plan.capacity}
              />
            ) : (
              <PlanTable projectId={projectId} items={plan.items} />
            )}
          </div>
        )
      }
    </QueryState>
  );
}
