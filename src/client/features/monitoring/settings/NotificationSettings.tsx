import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { SectionHeader } from "@/client/components/PageHeader";
import { Checkbox } from "@/client/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import { Switch } from "@/client/components/ui/switch";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import { projectsQueryOptions } from "@/client/features/projects/projectQueries";
import type {
  NotificationPreferencesInput,
  SeverityFilter,
} from "@/types/schemas/monitoring";
import {
  notificationPreferencesQueryOptions,
  useSaveNotificationPreferences,
} from "../queries";

const FILTER_ITEMS: { value: SeverityFilter; label: string }[] = [
  { value: "all", label: "Critical and warnings" },
  { value: "critical", label: "Critical only" },
  { value: "off", label: "Off" },
];

/** Monitoring notification filters and project opt-ins (FR-060, FR-061). */
export function NotificationSettings() {
  const prefs = useQuery(notificationPreferencesQueryOptions());
  const projects = useQuery(projectsQueryOptions());
  const save = useSaveNotificationPreferences();
  if (!prefs.data) return null;
  const { emailAvailable, ...current } = prefs.data;

  const update = (patch: Partial<NotificationPreferencesInput>) =>
    save.mutate(
      { ...current, ...patch },
      { onError: (e) => toast.error(getStandardErrorMessage(e)) },
    );
  const filterSelect = (
    label: string,
    value: SeverityFilter,
    onChange: (v: SeverityFilter) => void,
    disabled = false,
  ) => (
    <Select
      items={FILTER_ITEMS}
      value={value}
      disabled={disabled || save.isPending}
      onValueChange={(v) => v && onChange(v)}
    >
      <SelectTrigger size="sm" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {FILTER_ITEMS.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
  const subscribed = new Set(current.subscribedProjectIds);

  return (
    <section className="space-y-3">
      <SectionHeader title="Monitoring notifications" />
      <div className="flex items-center justify-between gap-6">
        <span className="text-sm">In the app</span>
        {filterSelect("In-app notifications", current.inApp, (inApp) =>
          update({ inApp }),
        )}
      </div>
      <div className="flex items-start justify-between gap-6">
        <div>
          <p className="text-sm">By email</p>
          {emailAvailable ? null : (
            <p className="mt-1 text-sm text-muted-foreground">
              Email is not set up on this installation.
            </p>
          )}
        </div>
        {filterSelect(
          "Email notifications",
          current.email,
          (email) => update({ email }),
          !emailAvailable,
        )}
      </div>
      <div className="flex items-center justify-between gap-6">
        <span className="text-sm">Weekly digest email</span>
        <Switch
          checked={current.weeklyDigest}
          disabled={!emailAvailable || save.isPending}
          onCheckedChange={(weeklyDigest) => update({ weeklyDigest })}
          aria-label="Weekly digest email"
        />
      </div>
      {projects.data?.length ? (
        <div className="space-y-1">
          <p className="text-sm">Also notify me about</p>
          <p className="text-sm text-muted-foreground">
            Responsible members and assignees are always notified.
          </p>
          <div className="grid gap-1 pt-1 sm:grid-cols-2">
            {projects.data.map((p) => (
              <label key={p.id} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={subscribed.has(p.id)}
                  disabled={save.isPending}
                  onCheckedChange={(on) =>
                    update({
                      subscribedProjectIds: on
                        ? [...subscribed, p.id]
                        : [...subscribed].filter((id) => id !== p.id),
                    })
                  }
                />
                <span className="truncate">{p.name}</span>
              </label>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
