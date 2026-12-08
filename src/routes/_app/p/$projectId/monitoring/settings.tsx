import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { QueryState } from "@/client/components/QueryState";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/client/components/ui/card";
import { monitoringSetupQueryOptions } from "@/client/features/monitoring/queries";
import { MonitorStatusList } from "@/client/features/monitoring/settings/MonitorStatusList";
import { RuleEditor } from "@/client/features/monitoring/settings/RuleEditor";
import { SetupWizard } from "@/client/features/monitoring/setup/SetupWizard";

export const Route = createFileRoute("/_app/p/$projectId/monitoring/settings")({
  component: SettingsRoute,
});

function SettingsRoute() {
  const { projectId } = Route.useParams();
  const setup = useQuery(monitoringSetupQueryOptions(projectId));
  return (
    <QueryState
      query={setup}
      errorFallback="Monitoring settings could not load."
    >
      {(data) => (
        <div className="space-y-5">
          <SetupWizard projectId={projectId} setup={data} />
          {data.profile?.enabled ? (
            <>
              <Card>
                <CardHeader>
                  <CardTitle>Monitors</CardTitle>
                </CardHeader>
                <CardContent>
                  <MonitorStatusList
                    projectId={projectId}
                    schedules={data.schedules}
                  />
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardTitle>Alert rules</CardTitle>
                </CardHeader>
                <CardContent>
                  <RuleEditor projectId={projectId} rules={data.rules} />
                </CardContent>
              </Card>
            </>
          ) : null}
        </div>
      )}
    </QueryState>
  );
}
