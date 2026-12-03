import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { z } from "zod";
import { PageHeader } from "@/client/components/PageHeader";
import { QueryState } from "@/client/components/QueryState";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/client/components/ui/card";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/client/components/ui/tabs";
import { CONTENT_STYLES, CONTENT_STYLE_KEYS } from "@/shared/content-styles";
import { contentSearchSchema } from "@/types/schemas/content";
import { ContentChart } from "./ContentChart";
import { ContentLoopBanner } from "./ContentLoopBanner";
import { LibraryTable } from "./LibraryTable";
import { NewArticleMenu } from "./NewArticleMenu";
import { ContentOverviewTab } from "./plan/ContentOverviewTab";
import { PlanCalendar } from "./plan/PlanCalendar";
import { TopicsTab } from "./plan/TopicsTab";
import {
  contentOverviewQueryOptions,
  contentRange,
  type ContentRangeMonths,
} from "./queries";
import { RecommendationsTable } from "./RecommendationsTable";

type ContentTab = z.infer<typeof contentSearchSchema>["tab"];

export function ContentPage({
  projectId,
  tab,
  onTabChange,
}: {
  projectId: string;
  tab: ContentTab;
  onTabChange: (tab: ContentTab) => void;
}) {
  const [months, setMonths] = useState<ContentRangeMonths>(6);
  const { from, to } = contentRange(months);
  const overviewQuery = useQuery({
    ...contentOverviewQueryOptions(projectId, from, to),
    enabled: tab === "content",
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Content"
        actions={<NewArticleMenu projectId={projectId} />}
        description="Turn AI visibility gaps into published, indexed articles, and track the citations they earn."
      />
      <Tabs
        value={tab}
        onValueChange={(value) => {
          const parsed = contentSearchSchema.shape.tab.safeParse(value);
          if (parsed.success) onTabChange(parsed.data);
        }}
        className="gap-4"
      >
        <TabsList aria-label="Content" className="h-9">
          <TabsTrigger value="overview" className="px-3">
            Overview
          </TabsTrigger>
          <TabsTrigger value="topics" className="px-3">
            Topics
          </TabsTrigger>
          <TabsTrigger value="plan" className="px-3">
            Plan
          </TabsTrigger>
          <TabsTrigger value="content" className="px-3">
            Library
          </TabsTrigger>
          <TabsTrigger value="templates" className="px-3">
            Templates
          </TabsTrigger>
        </TabsList>
        <TabsContent value="overview">
          <ContentOverviewTab projectId={projectId} />
        </TabsContent>
        <TabsContent value="topics">
          <TopicsTab projectId={projectId} />
        </TabsContent>
        <TabsContent value="plan">
          <PlanCalendar projectId={projectId} />
        </TabsContent>
        <TabsContent value="content" className="space-y-6">
          <QueryState
            query={overviewQuery}
            errorFallback="Could not load content."
          >
            {(overview) => (
              <>
                <ContentLoopBanner library={overview.library} />
                <ContentChart
                  chart={overview.chart}
                  months={months}
                  onMonthsChange={setMonths}
                />
                <RecommendationsTable
                  projectId={projectId}
                  recommendations={overview.recommendations}
                  counts={overview.counts}
                />
                <LibraryTable projectId={projectId} rows={overview.library} />
              </>
            )}
          </QueryState>
        </TabsContent>
        <TabsContent value="templates">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {CONTENT_STYLE_KEYS.map((key) => (
              <Card key={key}>
                <CardHeader>
                  <CardTitle>{CONTENT_STYLES[key].label}</CardTitle>
                  <CardDescription>
                    {CONTENT_STYLES[key].description}
                  </CardDescription>
                </CardHeader>
              </Card>
            ))}
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
