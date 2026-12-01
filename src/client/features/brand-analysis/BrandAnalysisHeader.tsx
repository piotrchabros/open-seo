import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CalendarDays, Play } from "lucide-react";
import { Alert, AlertDescription } from "@/client/components/ui/alert";
import { Button } from "@/client/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import { InsufficientCreditsError } from "@/client/features/billing/InsufficientCreditsError";
import {
  PromptRange,
  promptPeriod,
} from "@/client/features/ai-visibility/PromptDateRange";
import { useSamAccess } from "@/client/features/sam/useSamAccess";
import {
  getErrorCode,
  getStandardErrorMessage,
} from "@/client/lib/error-messages";
import { isHostedClientAuthMode } from "@/lib/auth-mode";
import { startBrandAnalysis } from "@/serverFunctions/brandAnalysis";
import {
  brandAnalysisEstimateQueryOptions,
  brandAnalysisQueryKey,
  type BrandAnalysisData,
} from "./queries";

const PERIOD_OPTIONS = [
  { value: PromptRange.Last7, label: "Last 7 days" },
  { value: PromptRange.Last28, label: "Last 28 days" },
  { value: PromptRange.Last90, label: "Last 90 days" },
];

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function BrandAnalysisHeader({
  projectId,
  data,
  onRunStarted,
}: {
  projectId: string;
  data: BrandAnalysisData;
  onRunStarted: (runId: string) => void;
}) {
  const queryClient = useQueryClient();
  const access = useSamAccess(projectId);
  const [preset, setPreset] = useState(PromptRange.Last28);
  const period = promptPeriod(preset);
  const estimateQuery = useQuery(
    brandAnalysisEstimateQueryOptions(projectId, period.start, period.end),
  );
  const mutation = useMutation({
    mutationFn: () =>
      startBrandAnalysis({
        data: { projectId, from: period.start, to: period.end },
      }),
    onSuccess: async ({ runId }) => {
      await queryClient.invalidateQueries({
        queryKey: brandAnalysisQueryKey(projectId),
      });
      onRunStarted(runId);
    },
  });

  const { usage, run } = data;
  const runActive = run?.status === "queued" || run?.status === "running";
  const lastRun = data.runs.find((r) => r.status === "completed");
  const estimate = estimateQuery.data;
  const errorCode = getErrorCode(mutation.error);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Select
          items={PERIOD_OPTIONS}
          value={preset}
          onValueChange={(next) => {
            const option = PERIOD_OPTIONS.find((item) => item.value === next);
            if (option) setPreset(option.value);
          }}
        >
          <SelectTrigger size="sm" aria-label="Analysis date range">
            <CalendarDays className="size-3.5" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PERIOD_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          disabled={
            runActive || mutation.isPending || access.status !== "ready"
          }
          onClick={() => mutation.mutate()}
        >
          <Play className="size-4" />
          {mutation.isPending || runActive ? "Analysing…" : "Run analysis"}
        </Button>
        {estimate && (
          <span className="text-sm text-muted-foreground">
            About {Math.max(1, Math.round(estimate.estimatedSeconds / 60))} min
            {isHostedClientAuthMode() &&
              ` · ~${estimate.estimatedCredits} credits`}
          </span>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        {lastRun
          ? `Last analysed ${formatDate(lastRun.completedAt ?? lastRun.createdAt)}`
          : "Not analysed yet"}
        {usage.limit !== null &&
          ` · ${usage.used} / ${usage.limit} analyses this month, resets ${formatDate(usage.resetsAt)}`}
      </p>
      {access.status === "setup" && (
        <Alert variant="warning">
          <AlertDescription>
            Running a new analysis needs an OpenRouter API key. Saved analyses
            stay readable below.{" "}
            <Link
              to="/help/openrouter-api-key"
              className="underline underline-offset-2 hover:text-foreground"
            >
              Set it up
            </Link>
          </AlertDescription>
        </Alert>
      )}
      {mutation.isError &&
        (errorCode === "INSUFFICIENT_CREDITS" ? (
          <InsufficientCreditsError variant="inline" />
        ) : errorCode === "ALLOWANCE_EXHAUSTED" ? (
          <Alert variant="warning">
            <AlertDescription>
              {getStandardErrorMessage(mutation.error)}
            </AlertDescription>
          </Alert>
        ) : (
          <p className="text-sm text-destructive">
            {getStandardErrorMessage(
              mutation.error,
              "Could not start the analysis.",
            )}
          </p>
        ))}
    </div>
  );
}
