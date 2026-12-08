import { sort } from "remeda";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import { Switch } from "@/client/components/ui/switch";
import { AREAS } from "@/types/schemas/monitoring";
import { AREA_LABELS, RULE_KIND_LABELS } from "../labels";
import { useSaveRule, type MonitoringRule } from "../queries";

const PERF_LABELS: Record<string, string> = {
  lcp_ms: "LCP (ms)",
  inp_ms: "INP (ms)",
  cls: "CLS",
};

const isStateRule = (rule: MonitoringRule) => rule.operator === "state_is";

function RuleRow({
  projectId,
  rule,
}: {
  projectId: string;
  rule: MonitoringRule;
}) {
  const save = useSaveRule(projectId);
  const [value, setValue] = useState(String(rule.thresholdValue));
  const [muteDate, setMuteDate] = useState("");
  const muted = rule.mutedUntil && rule.mutedUntil > new Date().toISOString();
  const label =
    rule.kind === "perf_threshold"
      ? `${RULE_KIND_LABELS[rule.kind]}: ${PERF_LABELS[rule.metric] ?? rule.metric}`
      : (RULE_KIND_LABELS[rule.kind] ?? rule.kind);
  const run = (input: Parameters<typeof save.mutate>[0], message: string) =>
    save.mutate(input, { onSuccess: () => toast.success(message) });

  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-border py-2 text-sm">
      <div className="min-w-48 flex-1">
        <span>{label}</span>{" "}
        <Badge
          variant={rule.severity === "critical" ? "destructive" : "warning"}
        >
          {rule.severity}
        </Badge>
        {rule.edited ? (
          <Badge variant="outline" className="ml-1">
            edited
          </Badge>
        ) : null}
        {muted ? (
          <Badge variant="secondary" className="ml-1">
            muted
          </Badge>
        ) : null}
        {rule.minimumSample !== null ? (
          <span className="ml-2 text-xs text-muted-foreground">
            min. {rule.minimumSample}
          </span>
        ) : null}
      </div>
      {rule.system ? (
        <span className="text-xs text-muted-foreground">Always on</span>
      ) : (
        <>
          {!isStateRule(rule) ? (
            <Input
              aria-label={`${label} threshold`}
              className="w-24"
              inputMode="decimal"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onBlur={() => {
                const next = Number(value);
                if (!Number.isFinite(next) || next === rule.thresholdValue) {
                  setValue(String(rule.thresholdValue));
                  return;
                }
                run(
                  { ruleId: rule.id, thresholdValue: next },
                  "Threshold saved.",
                );
              }}
            />
          ) : null}
          {rule.edited ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setValue(String(rule.presetValue));
                run(
                  { ruleId: rule.id, resetToPreset: true },
                  "Reset to preset.",
                );
              }}
            >
              Reset
            </Button>
          ) : null}
          {muted ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                run({ ruleId: rule.id, mutedUntil: null }, "Rule unmuted.")
              }
            >
              Unmute
            </Button>
          ) : (
            <span className="flex items-center gap-1">
              <Input
                type="date"
                aria-label={`Mute ${label} until`}
                className="w-36"
                value={muteDate}
                onChange={(e) => setMuteDate(e.target.value)}
              />
              <Button
                size="sm"
                variant="ghost"
                disabled={!muteDate}
                onClick={() =>
                  run(
                    {
                      ruleId: rule.id,
                      mutedUntil: new Date(
                        `${muteDate}T23:59:59`,
                      ).toISOString(),
                    },
                    "Rule muted.",
                  )
                }
              >
                Mute
              </Button>
            </span>
          )}
          <Switch
            aria-label={`${label} enabled`}
            checked={rule.enabled}
            onCheckedChange={(enabled) =>
              run(
                { ruleId: rule.id, enabled },
                enabled ? "Rule turned on." : "Rule turned off.",
              )
            }
          />
        </>
      )}
    </div>
  );
}

/** Rules by area. Turning a preset rule back on is how a rule is added. */
export function RuleEditor({
  projectId,
  rules,
}: {
  projectId: string;
  rules: MonitoringRule[];
}) {
  return (
    <div className="space-y-6">
      {AREAS.map((area) => {
        const inArea = sort(
          rules.filter((r) => r.area === area),
          (a, b) =>
            a.kind.localeCompare(b.kind) ||
            a.severity.localeCompare(b.severity),
        );
        if (inArea.length === 0) return null;
        return (
          <section key={area}>
            <h3 className="pb-1 text-sm font-semibold">{AREA_LABELS[area]}</h3>
            {inArea.map((rule) => (
              <RuleRow key={rule.id} projectId={projectId} rule={rule} />
            ))}
          </section>
        );
      })}
    </div>
  );
}
