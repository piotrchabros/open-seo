import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Activity } from "lucide-react";
import { GateCard } from "@/client/components/GateCard";
import { HelpLabel } from "@/client/components/HelpLabel";
import { NavTab, NavTabs } from "@/client/components/NavTabs";
import { PageHeader } from "@/client/components/PageHeader";
import { QueryState } from "@/client/components/QueryState";
import { Alert, AlertDescription } from "@/client/components/ui/alert";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import { Card, CardContent } from "@/client/components/ui/card";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import { AI_BOTS } from "@/shared/ai-bots";
import { TRAFFIC_RANGES, type TrafficSearch } from "@/types/schemas/traffic";
import {
  formatDay,
  isLive,
  isStale,
  trafficSetupQueryOptions,
} from "./queries";

const RANGE_LABELS: Record<(typeof TRAFFIC_RANGES)[number], string> = {
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  "90d": "Last 90 days",
};
const RANGE_ITEMS = TRAFFIC_RANGES.map((value) => ({
  value,
  label: RANGE_LABELS[value],
}));

const ALL_BOTS = "all";
const BOT_GROUPS = [
  { category: "ai_assistant", label: "AI assistants" },
  { category: "ai_search_crawler", label: "AI search crawlers" },
  { category: "ai_agent", label: "AI training and agents" },
  { category: "seo_crawler", label: "Search and SEO crawlers" },
].map((group) => ({
  ...group,
  bots: AI_BOTS.filter((bot) => bot.category === group.category),
}));
const BOT_ITEMS = [
  { value: ALL_BOTS, label: "All bots" },
  ...AI_BOTS.map((bot) => ({ value: bot.id, label: bot.name })),
];

const TABS = [
  { to: "/p/$projectId/traffic" as const, label: "Overview", exact: true },
  { to: "/p/$projectId/traffic/ai" as const, label: "AI traffic" },
  { to: "/p/$projectId/traffic/seo" as const, label: "SEO crawlers" },
  { to: "/p/$projectId/traffic/logs" as const, label: "Logs" },
  { to: "/p/$projectId/traffic/settings" as const, label: "Settings" },
];

export function TrafficHeader({
  projectId,
  search,
  onSearchChange,
  showFilters,
}: {
  projectId: string;
  search: TrafficSearch;
  onSearchChange: (update: Partial<TrafficSearch>) => void;
  showFilters: boolean;
}) {
  const setup = useQuery(trafficSetupQueryOptions(projectId));
  const lastHitAt = setup.data?.connected ? setup.data.lastHitAt : null;
  const live = setup.data?.connected && isLive(setup.data.lastHitAt);
  return (
    <div className="space-y-4">
      <PageHeader
        title={
          <span className="inline-flex items-center gap-2">
            AI & crawler traffic
            {live ? <Badge variant="success">Live</Badge> : null}
          </span>
        }
        description="Which AI assistants, AI crawlers and search bots visit your site."
        actions={
          showFilters ? (
            <>
              <Select
                items={RANGE_ITEMS}
                value={search.range ?? "30d"}
                onValueChange={(value) => {
                  const item = RANGE_ITEMS.find((i) => i.value === value);
                  if (item) onSearchChange({ range: item.value });
                }}
              >
                <SelectTrigger size="sm" aria-label="Date range">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {RANGE_ITEMS.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select
                items={BOT_ITEMS}
                value={search.bot ?? ALL_BOTS}
                onValueChange={(value) =>
                  onSearchChange({
                    bot: !value || value === ALL_BOTS ? undefined : value,
                  })
                }
              >
                <SelectTrigger size="sm" aria-label="Filter by bot">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_BOTS}>All bots</SelectItem>
                  {BOT_GROUPS.map((group) => (
                    <SelectGroup key={group.category}>
                      <SelectLabel>{group.label}</SelectLabel>
                      {group.bots.map((bot) => (
                        <SelectItem key={bot.id} value={bot.id}>
                          {bot.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ))}
                </SelectContent>
              </Select>
            </>
          ) : null
        }
      />
      <NavTabs label="Traffic sections">
        {TABS.map((tab) => (
          <NavTab
            key={tab.to}
            to={tab.to}
            params={{ projectId }}
            from="/p/$projectId/traffic"
            search={(prev) => ({ range: prev.range, bot: prev.bot })}
            activeOptions={{ exact: tab.exact ?? false }}
          >
            {tab.label}
          </NavTab>
        ))}
      </NavTabs>
      {lastHitAt && isStale(lastHitAt) ? (
        <Alert>
          <AlertDescription>
            No hits received since {new Date(lastHitAt).toLocaleString()}.
            Reports stop at that day. Check the connection under Settings.
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}

/** Data views need a connected site; the server rejects them otherwise. */
export function RequireTrafficSite({
  projectId,
  children,
}: {
  projectId: string;
  children: ReactNode;
}) {
  const setup = useQuery(trafficSetupQueryOptions(projectId));
  return (
    <QueryState query={setup} errorFallback="Couldn't load traffic setup.">
      {(data) =>
        data.connected ? (
          children
        ) : (
          <GateCard
            icon={Activity}
            title="Connect your site"
            description="Connect your site to start recording AI and crawler visits."
            actions={
              <Button
                nativeButton={false}
                render={
                  <Link
                    to="/p/$projectId/traffic/settings"
                    params={{ projectId }}
                    from="/p/$projectId/traffic"
                    search={(prev) => ({ range: prev.range, bot: prev.bot })}
                  />
                }
              >
                Connect site
              </Button>
            }
          />
        )
      }
    </QueryState>
  );
}

export function StatCard({
  label,
  value,
  note,
  help,
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  help?: string;
}) {
  return (
    <Card>
      <CardContent className="space-y-1">
        <p className="text-sm text-muted-foreground">
          {help ? <HelpLabel label={label} helpText={help} /> : label}
        </p>
        <p className="text-xl font-semibold">{value}</p>
        {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
      </CardContent>
    </Card>
  );
}

export function DataUntil({ day }: { day: string }) {
  return (
    <p className="text-xs text-muted-foreground">Data until {formatDay(day)}</p>
  );
}
