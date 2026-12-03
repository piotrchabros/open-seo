import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CalendarDays } from "lucide-react";
import { EmptyState } from "@/client/components/EmptyState";
import { QueryState } from "@/client/components/QueryState";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@/client/components/ui/alert";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/client/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableCard,
} from "@/client/components/ui/table";
import { ExternalUrlCell } from "@/client/components/table/url";
import { formatDay } from "@/client/features/growth-actions/labels";
import {
  CONTENT_RANGE_OPTIONS,
  contentRange,
  type ContentRangeMonths,
} from "../queries";
import { PLAN_STATUS_LABELS } from "./labels";
import { contentPlanOverviewQueryOptions } from "./planQueries";
import {
  PLAN_STATUSES,
  type ContentPlanOverview,
} from "@/types/schemas/contentPlan";

const nf = new Intl.NumberFormat();

export function ContentOverviewTab({ projectId }: { projectId: string }) {
  const [months, setMonths] = useState<ContentRangeMonths>(6);
  const { from, to } = contentRange(months);
  const query = useQuery(contentPlanOverviewQueryOptions(projectId, from, to));

  return (
    <div className="space-y-4">
      <Select
        items={CONTENT_RANGE_OPTIONS}
        value={months}
        onValueChange={(next) => {
          const option = CONTENT_RANGE_OPTIONS.find(
            (item) => item.value === next,
          );
          if (option) setMonths(option.value);
        }}
      >
        <SelectTrigger size="sm" aria-label="Overview date range">
          <CalendarDays className="size-3.5" />
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {CONTENT_RANGE_OPTIONS.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <QueryState query={query} errorFallback="Could not load the overview.">
        {(overview) => (
          <OverviewContent projectId={projectId} overview={overview} />
        )}
      </QueryState>
    </div>
  );
}

function OverviewContent({
  projectId,
  overview,
}: {
  projectId: string;
  overview: ContentPlanOverview;
}) {
  const { period, impressions, impressionsReason, bestPages, planResults } =
    overview;
  const periodLabel = `${formatDay(period.from)} to ${formatDay(period.to)}`;

  return (
    <div className="space-y-4">
      {impressionsReason === "not_connected" ||
      impressionsReason === "failed" ? (
        <Alert variant="warning">
          <AlertTitle>
            {impressionsReason === "not_connected"
              ? "Search Console is not connected"
              : "Search Console could not be read"}
          </AlertTitle>
          <AlertDescription>
            Impressions and best pages are unknown, not zero.{" "}
            <Link
              to="/p/$projectId/settings/integrations"
              params={{ projectId }}
            >
              Check the Search Console connection
            </Link>
            .
          </AlertDescription>
        </Alert>
      ) : null}
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Impressions</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            {impressions === null ? (
              <>
                <p className="text-2xl font-semibold text-muted-foreground">
                  No data
                </p>
                <p className="text-sm text-muted-foreground">
                  {impressionsReason
                    ? IMPRESSIONS_REASONS[impressionsReason]
                    : "No data for this period."}
                </p>
              </>
            ) : (
              <>
                <p className="text-2xl font-semibold">
                  {nf.format(impressions)}
                </p>
                <p className="text-sm text-muted-foreground">
                  Of all published articles, {periodLabel}
                </p>
              </>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Plan results</CardTitle>
            <p className="text-sm text-muted-foreground">
              All planned articles, today
            </p>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-5 gap-2">
              {PLAN_STATUSES.map((status) => (
                <div key={status}>
                  <dt className="text-xs text-muted-foreground">
                    {PLAN_STATUS_LABELS[status]}
                  </dt>
                  <dd className="text-lg font-semibold">
                    {nf.format(planResults[status])}
                  </dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Best pages</CardTitle>
          <p className="text-sm text-muted-foreground">
            Published articles with the most impressions, {periodLabel}
          </p>
        </CardHeader>
        <CardContent>
          {bestPages.length === 0 ? (
            <EmptyState variant="plain" title="No pages to show" />
          ) : (
            <TableCard>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Page</TableHead>
                    <TableHead className="text-right">Clicks</TableHead>
                    <TableHead className="text-right">Impressions</TableHead>
                    <TableHead className="text-right">Position</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {bestPages.map((page) => (
                    <TableRow key={page.url}>
                      <TableCell className="max-w-md">
                        <ExternalUrlCell
                          value={page.url}
                          label={page.title || page.url}
                        />
                      </TableCell>
                      <TableCell className="text-right">
                        {nf.format(page.clicks)}
                      </TableCell>
                      <TableCell className="text-right">
                        {nf.format(page.impressions)}
                      </TableCell>
                      <TableCell className="text-right">
                        {page.position.toFixed(1)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableCard>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

const IMPRESSIONS_REASONS = {
  not_connected: "Connect Search Console to see impressions.",
  failed: "Search Console could not be read. Try again later.",
  no_published_pages: "No article has been published yet.",
  no_data:
    "Search Console has no impressions for the published articles in this period.",
} as const;
