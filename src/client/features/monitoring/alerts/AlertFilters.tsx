import { Input } from "@/client/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import {
  AREAS,
  INCIDENT_STATUSES,
  SEVERITIES,
  type AlertsSearch,
} from "@/types/schemas/monitoring";
import { AREA_LABELS } from "../labels";
import { STATUS_LABELS } from "./incidentLabels";

const ALL = "all";

function FilterSelect<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T | undefined;
  options: { value: T; label: string }[];
  onChange: (value: T | undefined) => void;
}) {
  const items = [{ value: ALL, label }, ...options];
  return (
    <Select
      items={items}
      value={value ?? ALL}
      onValueChange={(v) => onChange(options.find((o) => o.value === v)?.value)}
    >
      <SelectTrigger size="sm" aria-label={label}>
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
  );
}

/** Alert center filters, kept in the URL (FR-072). */
export function AlertFilters({
  search,
  onChange,
  projects,
}: {
  search: AlertsSearch;
  onChange: (patch: Partial<AlertsSearch>) => void;
  /** Omitted inside a project, where the list is already scoped. */
  projects?: { id: string; name: string }[];
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {projects ? (
        <FilterSelect
          label="All projects"
          value={search.project}
          options={projects.map((p) => ({ value: p.id, label: p.name }))}
          onChange={(project) => onChange({ project })}
        />
      ) : null}
      <FilterSelect
        label="All severities"
        value={search.severity}
        options={SEVERITIES.map((s) => ({
          value: s,
          label: s === "critical" ? "Critical" : "Warning",
        }))}
        onChange={(severity) => onChange({ severity })}
      />
      <FilterSelect
        label="All areas"
        value={search.area}
        options={AREAS.map((a) => ({ value: a, label: AREA_LABELS[a] }))}
        onChange={(area) => onChange({ area })}
      />
      <FilterSelect
        label="All statuses"
        value={search.status}
        options={INCIDENT_STATUSES.map((s) => ({
          value: s,
          label: STATUS_LABELS[s],
        }))}
        onChange={(status) => onChange({ status })}
      />
      <FilterSelect
        label="Anyone"
        value={search.assignee}
        options={[
          { value: "me", label: "Assigned to me" },
          { value: "none", label: "Unassigned" },
        ]}
        onChange={(assignee) => onChange({ assignee })}
      />
      <label className="flex items-center gap-1 text-xs text-muted-foreground">
        From
        <Input
          type="date"
          className="h-8 w-36"
          value={search.from ?? ""}
          onChange={(e) => onChange({ from: e.target.value || undefined })}
        />
      </label>
      <label className="flex items-center gap-1 text-xs text-muted-foreground">
        To
        <Input
          type="date"
          className="h-8 w-36"
          value={search.to ?? ""}
          onChange={(e) => onChange({ to: e.target.value || undefined })}
        />
      </label>
    </div>
  );
}
