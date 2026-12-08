/* eslint-disable max-lines -- the setup wizard's steps share one form and its values type */
import { useCallback, useMemo, useState } from "react";
import { useStore } from "@tanstack/react-form";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { fromKeys } from "remeda";
import { useAppForm } from "@/client/components/form/useAppForm";
import { Alert, AlertDescription } from "@/client/components/ui/alert";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/client/components/ui/card";
import { Checkbox } from "@/client/components/ui/checkbox";
import { Input } from "@/client/components/ui/input";
import { Label } from "@/client/components/ui/label";
import { Switch } from "@/client/components/ui/switch";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import {
  MONITOR_ALLOWED_FREQUENCIES,
  MONITOR_TYPES,
  PAID_MONITORS,
  PRESETS,
  type MonitorFrequency,
  type MonitorType,
  type Preset,
} from "@/types/schemas/monitoring";
import { MONITOR_DESCRIPTIONS, MONITOR_LABELS, PRESET_LABELS } from "../labels";
import {
  useSaveAssets,
  useSaveSetup,
  type MonitoringCost,
  type MonitoringSetup,
} from "../queries";
import { CostPreview } from "./CostPreview";

type MonitorState = { enabled: boolean; frequency: MonitorFrequency };
type PageState = { url: string; isMoneyPage: boolean };

type Values = {
  monitors: Record<MonitorType, MonitorState>;
  responsibleUserIds: string[];
  preset: Preset;
  limit: string;
  pages: PageState[];
  keywordIds: string[];
  /** Keywords to add to the Rank Tracker and monitor. */
  newKeywords: string[];
};

const STEPS = [
  "Monitors",
  "People",
  "Thresholds",
  "Priority assets",
  "Confirm",
];
const MAX_PAGES = 100;

/** Free monitors are on by default; paid ones are opt-in. */
function defaultMonitors(setup: MonitoringSetup) {
  const saved = new Map(setup.schedules.map((s) => [s.monitor, s]));
  return fromKeys(MONITOR_TYPES, (type): MonitorState => {
    const schedule = saved.get(type);
    return {
      enabled: schedule
        ? schedule.enabled
        : !PAID_MONITORS.includes(type) && sourceReady(type, setup.sources),
      frequency: schedule?.frequency ?? MONITOR_ALLOWED_FREQUENCIES[type][0],
    };
  });
}

function sourceReady(type: MonitorType, s: MonitoringSetup["sources"]) {
  if (type === "search_console") return s.gscConnected;
  if (type === "analytics") return s.ga4Connected;
  if (type === "rankings" || type === "rankings_priority")
    return s.rankTrackerKeywords > 0;
  if (type === "ai_visibility") return s.aiTracker;
  return true;
}

function toMonitorList(monitors: Values["monitors"]) {
  return MONITOR_TYPES.map((type) => ({ type, ...monitors[type] }));
}

export function SetupWizard({
  projectId,
  setup,
  onDone,
}: {
  projectId: string;
  setup: MonitoringSetup;
  onDone?: () => void;
}) {
  const [step, setStep] = useState(0);
  const [estimate, setEstimate] = useState<MonitoringCost | null>(null);
  const onEstimate = useCallback(
    (e: MonitoringCost | null) => setEstimate(e),
    [],
  );
  const saveSetup = useSaveSetup(projectId);
  const saveAssets = useSaveAssets(projectId);
  const [error, setError] = useState<string | null>(null);

  const pageAssets = setup.assets.filter((a) => a.type === "page" && !a.isHome);
  const form = useAppForm({
    defaultValues: {
      monitors: defaultMonitors(setup),
      responsibleUserIds: setup.responsibleUserIds.length
        ? setup.responsibleUserIds
        : setup.members.some((m) => m.userId === setup.currentUserId)
          ? [setup.currentUserId]
          : [],
      preset: setup.profile?.preset ?? "agency",
      limit: setup.profile?.monthlyCreditLimit?.toString() ?? "",
      pages: pageAssets.map((a) => ({
        url: a.url ?? "",
        isMoneyPage: a.isMoneyPage,
      })),
      keywordIds: setup.assets.flatMap((a) =>
        a.rankKeywordId ? [a.rankKeywordId] : [],
      ),
      newKeywords: [],
    } satisfies Values as Values,
    onSubmit: async ({ value }) => {
      if (!estimate) return;
      setError(null);
      try {
        await saveSetup.mutateAsync({
          enabled: true,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
          preset: value.preset,
          monthlyCreditLimit: value.limit ? Number(value.limit) : null,
          monitors: toMonitorList(value.monitors),
          responsibleUserIds: value.responsibleUserIds,
          estimateSeen: { totalMonthlyCredits: estimate.totalMonthlyCredits },
        });
        await saveAssets.mutateAsync({
          pages: value.pages
            .filter((p) => p.url.trim())
            .map((p, i) => ({
              url: p.url.trim(),
              isMoneyPage: p.isMoneyPage,
              priority: i < 10 ? 1 : 2,
            })),
          keywordIds: value.keywordIds,
          newKeywords: value.newKeywords,
          keywordGroups: [],
          promptGroups: [],
        });
        toast.success(
          setup.profile
            ? "Monitoring settings saved."
            : "Monitoring is on. The first run collects a baseline and raises no alerts.",
        );
        onDone?.();
      } catch (e) {
        setError(getStandardErrorMessage(e));
      }
    },
  });

  const values = useStore(form.store, (s) => s.values);
  const draft = useMemo(
    () => ({
      monitors: toMonitorList(values.monitors),
      priorityKeywordIds: values.keywordIds,
      priorityPageCount: values.pages.filter((p) => p.url.trim()).length,
    }),
    [values.monitors, values.keywordIds, values.pages],
  );
  const limit = values.limit ? Number(values.limit) : null;
  const canNext = step !== 1 || values.responsibleUserIds.length > 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {setup.profile ? "Monitoring settings" : "Turn on monitoring"}
        </CardTitle>
        <ol className="flex flex-wrap gap-2 pt-2 text-xs" aria-label="Steps">
          {STEPS.map((label, i) => (
            <li key={label}>
              <Badge variant={i === step ? "default" : "outline"}>
                {i + 1}. {label}
              </Badge>
            </li>
          ))}
        </ol>
      </CardHeader>
      <CardContent>
        <form.AppForm>
          <form.Form className="space-y-5">
            {step === 0 ? (
              <MonitorStep projectId={projectId} setup={setup} form={form} />
            ) : null}
            {step === 1 ? <PeopleStep setup={setup} form={form} /> : null}
            {step === 2 ? <ThresholdStep form={form} /> : null}
            {step === 3 ? <AssetStep setup={setup} form={form} /> : null}
            {step === 4 ? (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  Turning on Rankings or AI Visibility raises those trackers to
                  at least weekly checks; turning monitoring off restores their
                  previous schedule. The first run of each monitor is its
                  baseline and raises no alerts.
                </p>
                <CostPreview
                  projectId={projectId}
                  draft={draft}
                  limit={limit}
                  onEstimate={onEstimate}
                />
              </div>
            ) : null}
            {error ? (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
            <div className="flex justify-between gap-2">
              <Button
                variant="outline"
                type="button"
                disabled={step === 0}
                onClick={() => setStep(step - 1)}
              >
                Back
              </Button>
              {step < STEPS.length - 1 ? (
                <Button
                  type="button"
                  disabled={!canNext}
                  onClick={() => setStep(step + 1)}
                >
                  Next
                </Button>
              ) : (
                <form.SubmitButton
                  disabled={
                    !estimate ||
                    (estimate.hosted &&
                      limit !== null &&
                      estimate.totalMonthlyCredits > limit)
                  }
                >
                  {setup.profile ? "Save" : "Turn on monitoring"}
                </form.SubmitButton>
              )}
            </div>
          </form.Form>
        </form.AppForm>
      </CardContent>
    </Card>
  );
}

type WizardForm = ReturnType<typeof useAppFormForValues>;
// Type helper only: the hook's return type for this form's values.
function useAppFormForValues(defaultValues: Values) {
  return useAppForm({ defaultValues });
}

function MonitorStep({
  projectId,
  setup,
  form,
}: {
  projectId: string;
  setup: MonitoringSetup;
  form: WizardForm;
}) {
  return (
    <div className="space-y-3">
      {MONITOR_TYPES.map((type) => {
        const ready = sourceReady(type, setup.sources);
        const frequencies = MONITOR_ALLOWED_FREQUENCIES[type];
        return (
          <form.Field key={type} name={`monitors.${type}`}>
            {(field) => (
              <div className="flex flex-wrap items-start justify-between gap-3 rounded-md border border-border p-3">
                <div className="min-w-0 flex-1">
                  <Label htmlFor={`monitor-${type}`} className="font-medium">
                    {MONITOR_LABELS[type]}
                    {PAID_MONITORS.includes(type) ? (
                      <Badge variant="soft" className="ml-2">
                        Uses credits
                      </Badge>
                    ) : null}
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    {MONITOR_DESCRIPTIONS[type]}
                  </p>
                  {!ready ? (
                    <p className="pt-1 text-xs">
                      {type === "search_console" || type === "analytics" ? (
                        <Link
                          to="/p/$projectId/settings/integrations"
                          params={{ projectId }}
                          className="text-primary underline-offset-4 hover:underline"
                        >
                          Connect {MONITOR_LABELS[type]} first
                        </Link>
                      ) : type === "ai_visibility" ? (
                        <Link
                          to="/p/$projectId/ai-visibility"
                          params={{ projectId }}
                          className="text-primary underline-offset-4 hover:underline"
                        >
                          Set up AI Visibility tracking first
                        </Link>
                      ) : (
                        <Link
                          to="/p/$projectId/rank-tracking"
                          params={{ projectId }}
                          className="text-primary underline-offset-4 hover:underline"
                        >
                          Add keywords to the Rank Tracker first
                        </Link>
                      )}
                    </p>
                  ) : null}
                </div>
                <div className="flex items-center gap-3">
                  {frequencies.length > 1 ? (
                    <div
                      className="flex gap-1"
                      role="group"
                      aria-label="Frequency"
                    >
                      {frequencies.map((f) => (
                        <Button
                          key={f}
                          type="button"
                          size="sm"
                          variant={
                            field.state.value.frequency === f
                              ? "secondary"
                              : "ghost"
                          }
                          onClick={() =>
                            field.handleChange({
                              ...field.state.value,
                              frequency: f,
                            })
                          }
                        >
                          {f === "daily" ? "Daily" : "Weekly"}
                        </Button>
                      ))}
                    </div>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      {frequencies[0] === "daily" ? "Daily" : "Weekly"}
                    </span>
                  )}
                  <Switch
                    id={`monitor-${type}`}
                    checked={field.state.value.enabled}
                    disabled={!ready}
                    onCheckedChange={(enabled) =>
                      field.handleChange({ ...field.state.value, enabled })
                    }
                  />
                </div>
              </div>
            )}
          </form.Field>
        );
      })}
    </div>
  );
}

function PeopleStep({
  setup,
  form,
}: {
  setup: MonitoringSetup;
  form: WizardForm;
}) {
  return (
    <form.Field name="responsibleUserIds">
      {(field) => (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Responsible members</legend>
          <p className="text-xs text-muted-foreground">
            New alerts are assigned to the first one. Pick at least one.
          </p>
          {setup.members.map((m) => {
            const checked = field.state.value.includes(m.userId);
            return (
              <label key={m.userId} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={checked}
                  onCheckedChange={(on) =>
                    field.handleChange(
                      on
                        ? [...field.state.value, m.userId]
                        : field.state.value.filter((id) => id !== m.userId),
                    )
                  }
                />
                {m.name || m.email}
              </label>
            );
          })}
        </fieldset>
      )}
    </form.Field>
  );
}

function ThresholdStep({ form }: { form: WizardForm }) {
  return (
    <div className="space-y-4">
      <form.Field name="preset">
        {(field) => (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Threshold preset</legend>
            <p className="text-xs text-muted-foreground">
              Presets differ only in thresholds and minimum volumes. Every rule
              can be edited later.
            </p>
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((p) => (
                <Button
                  key={p}
                  type="button"
                  size="sm"
                  variant={field.state.value === p ? "secondary" : "outline"}
                  onClick={() => field.handleChange(p)}
                >
                  {PRESET_LABELS[p]}
                </Button>
              ))}
            </div>
          </fieldset>
        )}
      </form.Field>
      <form.Field name="limit">
        {(field) => (
          <div className="space-y-1">
            <Label htmlFor="monitoring-limit">
              Monthly credit limit for this project (optional)
            </Label>
            <Input
              id="monitoring-limit"
              inputMode="numeric"
              value={field.state.value}
              onChange={(e) =>
                field.handleChange(e.target.value.replace(/\D/g, ""))
              }
              className="max-w-48"
            />
          </div>
        )}
      </form.Field>
    </div>
  );
}

function AssetStep({
  setup,
  form,
}: {
  setup: MonitoringSetup;
  form: WizardForm;
}) {
  const home = setup.assets.find((a) => a.isHome);
  return (
    <div className="space-y-5">
      <form.Field name="pages">
        {(field) => {
          const pages = field.state.value;
          const chosen = new Set(pages.map((p) => p.url));
          return (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Priority pages</legend>
              {home?.url ? (
                <p className="text-xs text-muted-foreground">
                  The home page ({home.url}) is always monitored.
                </p>
              ) : null}
              {pages.map((page, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Input
                    aria-label={`Page ${i + 1} URL`}
                    value={page.url}
                    placeholder="https://example.com/pricing"
                    onChange={(e) =>
                      field.handleChange(
                        pages.map((p, j) =>
                          j === i ? { ...p, url: e.target.value } : p,
                        ),
                      )
                    }
                  />
                  <label className="flex shrink-0 items-center gap-1 text-xs">
                    <Checkbox
                      checked={page.isMoneyPage}
                      onCheckedChange={(on) =>
                        field.handleChange(
                          pages.map((p, j) =>
                            j === i ? { ...p, isMoneyPage: on } : p,
                          ),
                        )
                      }
                    />
                    Money page
                  </label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      field.handleChange(pages.filter((_, j) => j !== i))
                    }
                  >
                    Remove
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pages.length >= MAX_PAGES}
                onClick={() =>
                  field.handleChange([
                    ...pages,
                    { url: "", isMoneyPage: false },
                  ])
                }
              >
                Add page
              </Button>
              {setup.suggestions.topPages.length ? (
                <div className="space-y-1 pt-2">
                  <p className="text-xs font-medium text-muted-foreground">
                    Suggested from{" "}
                    {setup.suggestions.topPages[0]?.source === "gsc"
                      ? "Search Console clicks"
                      : "Analytics organic sessions"}
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {setup.suggestions.topPages
                      .filter((s) => !chosen.has(s.url))
                      .map((s) => (
                        <Button
                          key={s.url}
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            field.handleChange([
                              ...pages,
                              { url: s.url, isMoneyPage: false },
                            ])
                          }
                        >
                          + {new URL(s.url).pathname}
                        </Button>
                      ))}
                  </div>
                </div>
              ) : null}
            </fieldset>
          );
        }}
      </form.Field>
      <form.Field name="keywordIds">
        {(field) => {
          const ids = new Set(field.state.value);
          const toggle = (id: string, on: boolean) =>
            field.handleChange(
              on
                ? [...field.state.value, id]
                : field.state.value.filter((k) => k !== id),
            );
          const suggested = new Set(
            setup.suggestions.topKeywords.map((k) => k.id),
          );
          const ordered = [
            ...setup.trackedKeywords.filter((k) => ids.has(k.id)),
            ...setup.suggestions.topKeywords.filter((k) => !ids.has(k.id)),
            ...setup.trackedKeywords.filter(
              (k) => !ids.has(k.id) && !suggested.has(k.id),
            ),
          ].slice(0, 60);
          return (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Priority keywords</legend>
              <p className="text-xs text-muted-foreground">
                Checked every day when the Priority keywords monitor is on.
              </p>
              {ordered.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No tracked keywords yet.
                </p>
              ) : (
                <div className="grid gap-1 sm:grid-cols-2">
                  {ordered.map((k) => (
                    <label
                      key={k.id}
                      className="flex items-center gap-2 text-sm"
                    >
                      <Checkbox
                        checked={ids.has(k.id)}
                        onCheckedChange={(on) => toggle(k.id, on)}
                      />
                      <span className="truncate">{k.keyword}</span>
                      {"position" in k && typeof k.position === "number" ? (
                        <span className="text-xs text-muted-foreground">
                          #{k.position}
                        </span>
                      ) : null}
                    </label>
                  ))}
                </div>
              )}
              <NewKeywords form={form} />
            </fieldset>
          );
        }}
      </form.Field>
    </div>
  );
}

/** Keywords not tracked yet: added to the Rank Tracker when setup is saved. */
function NewKeywords({ form }: { form: WizardForm }) {
  const [draft, setDraft] = useState("");
  return (
    <form.Field name="newKeywords">
      {(field) => {
        const add = () => {
          const keyword = draft.trim();
          if (!keyword || field.state.value.includes(keyword)) return;
          field.handleChange([...field.state.value, keyword]);
          setDraft("");
        };
        return (
          <div className="space-y-1 pt-2">
            <div className="flex gap-2">
              <Input
                value={draft}
                maxLength={200}
                placeholder="Add a keyword to the Rank Tracker"
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    add();
                  }
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!draft.trim() || field.state.value.length >= 100}
                onClick={add}
              >
                Add new keyword
              </Button>
            </div>
            {field.state.value.length ? (
              <div className="flex flex-wrap gap-1">
                {field.state.value.map((k) => (
                  <Button
                    key={k}
                    type="button"
                    size="sm"
                    variant="secondary"
                    aria-label={`Remove ${k}`}
                    onClick={() =>
                      field.handleChange(
                        field.state.value.filter((v) => v !== k),
                      )
                    }
                  >
                    {k} ×
                  </Button>
                ))}
              </div>
            ) : null}
          </div>
        );
      }}
    </form.Field>
  );
}
