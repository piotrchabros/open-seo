import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import {
  getAgencyMonitoringDashboard,
  getProjectMonitoringDashboard,
  createActionFromIncident,
  getIncident,
  getNotificationPreferences,
  listIncidents,
  listMonitoringNotifications,
  markNotificationsRead,
  saveNotificationPreferences,
  updateIncident,
  estimateMonitoringCost,
  getMonitorRunCost,
  listBacklinkChanges,
  getMonitoringSetup,
  runMonitorNow,
  saveBacklinkDomainMarks,
  saveMonitoredAssets,
  saveMonitoringSetup,
  saveThresholdRule,
} from "@/serverFunctions/monitoring";
import type {
  BacklinkChangeFilters,
  CostDraft,
  IncidentFilters,
  NotificationPreferencesInput,
  UpdateIncidentInput,
  MonitorType,
  SaveAssetsInput,
  SaveRuleInput,
  SaveSetupInput,
} from "@/types/schemas/monitoring";

export type MonitoringSetup = Awaited<ReturnType<typeof getMonitoringSetup>>;
export type MonitoringRule = MonitoringSetup["rules"][number];
export type MonitoringSchedule = MonitoringSetup["schedules"][number];
export type MonitoringCost = Awaited<ReturnType<typeof estimateMonitoringCost>>;

const monitoringKey = (projectId: string) => ["monitoring", projectId] as const;

export const monitoringSetupQueryOptions = (projectId: string) =>
  queryOptions({
    queryKey: [...monitoringKey(projectId), "setup"],
    queryFn: () => getMonitoringSetup({ data: { projectId } }),
  });

export const monitoringCostQueryOptions = (
  projectId: string,
  draft: CostDraft,
) =>
  queryOptions({
    queryKey: [...monitoringKey(projectId), "cost", draft],
    queryFn: () => estimateMonitoringCost({ data: { projectId, ...draft } }),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });

export const backlinkChangesQueryOptions = (
  projectId: string,
  filters: BacklinkChangeFilters,
) =>
  queryOptions({
    queryKey: [...monitoringKey(projectId), "backlink-changes", filters],
    queryFn: () => listBacklinkChanges({ data: { projectId, ...filters } }),
    placeholderData: keepPreviousData,
  });

export const monitorRunCostQueryOptions = (
  projectId: string,
  monitor: MonitorType,
) =>
  queryOptions({
    queryKey: [...monitoringKey(projectId), "run-cost", monitor],
    queryFn: () => getMonitorRunCost({ data: { projectId, monitor } }),
  });

function useInvalidate(projectId: string) {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: monitoringKey(projectId) });
}

export function useSaveSetup(projectId: string) {
  const invalidate = useInvalidate(projectId);
  return useMutation({
    mutationFn: (input: SaveSetupInput) =>
      saveMonitoringSetup({ data: { projectId, ...input } }),
    onSuccess: invalidate,
  });
}

export function useSaveAssets(projectId: string) {
  const invalidate = useInvalidate(projectId);
  return useMutation({
    mutationFn: (input: SaveAssetsInput) =>
      saveMonitoredAssets({ data: { projectId, ...input } }),
    onSuccess: invalidate,
  });
}

export function useSaveRule(projectId: string) {
  const invalidate = useInvalidate(projectId);
  return useMutation({
    mutationFn: (input: SaveRuleInput) =>
      saveThresholdRule({ data: { projectId, ...input } }),
    onSuccess: invalidate,
  });
}

export function useSaveDomainMarks(projectId: string) {
  const invalidate = useInvalidate(projectId);
  return useMutation({
    mutationFn: (
      marks: {
        domain: string;
        mark: "watched" | "important" | "excluded" | null;
      }[],
    ) => saveBacklinkDomainMarks({ data: { projectId, marks } }),
    onSuccess: invalidate,
  });
}

export function useRunMonitorNow(projectId: string) {
  const invalidate = useInvalidate(projectId);
  return useMutation({
    mutationFn: (input: { monitor: MonitorType; maxCostCredits: number }) =>
      runMonitorNow({ data: { projectId, ...input } }),
    onSuccess: invalidate,
  });
}

// Incidents and notifications are organization-wide; their keys sit outside
// a project so the bell and alert center refresh together.

const incidentsKey = ["monitoring-incidents"] as const;
const notificationsKey = ["monitoring-notifications"] as const;

export type IncidentPage = Awaited<ReturnType<typeof listIncidents>>;
export type IncidentListItem = IncidentPage["items"][number];
export type IncidentDetail = Awaited<ReturnType<typeof getIncident>>;

export const incidentsQueryOptions = (filters: IncidentFilters) =>
  queryOptions({
    queryKey: [...incidentsKey, "list", filters],
    queryFn: () => listIncidents({ data: filters }),
    placeholderData: keepPreviousData,
  });

export const incidentQueryOptions = (projectId: string, incidentId: string) =>
  queryOptions({
    queryKey: [...incidentsKey, "detail", projectId, incidentId],
    queryFn: () => getIncident({ data: { projectId, incidentId } }),
  });

// Dashboards read incidents, so they live under the incidents key and refresh
// with every incident change.

export type ProjectDashboard = Awaited<
  ReturnType<typeof getProjectMonitoringDashboard>
>;
export type AgencyDashboard = Awaited<
  ReturnType<typeof getAgencyMonitoringDashboard>
>;
type AgencySort = "critical" | "health" | "drop";

export const projectDashboardQueryOptions = (projectId: string) =>
  queryOptions({
    queryKey: [...incidentsKey, "dashboard", projectId],
    queryFn: () => getProjectMonitoringDashboard({ data: { projectId } }),
  });

export const agencyDashboardQueryOptions = (sort: AgencySort) =>
  queryOptions({
    queryKey: [...incidentsKey, "agency", sort],
    queryFn: () => getAgencyMonitoringDashboard({ data: { sort } }),
    placeholderData: keepPreviousData,
  });

function useInvalidateIncidents() {
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: incidentsKey }),
      client.invalidateQueries({ queryKey: notificationsKey }),
    ]);
}

export function useUpdateIncident(projectId: string) {
  const invalidate = useInvalidateIncidents();
  return useMutation({
    mutationFn: (input: UpdateIncidentInput) =>
      updateIncident({ data: { projectId, ...input } }),
    onSuccess: invalidate,
  });
}

export function useCreateActionFromIncident(projectId: string) {
  const invalidate = useInvalidateIncidents();
  return useMutation({
    mutationFn: (incidentId: string) =>
      createActionFromIncident({ data: { projectId, incidentId } }),
    onSuccess: invalidate,
  });
}

export const notificationsQueryOptions = () =>
  queryOptions({
    queryKey: [...notificationsKey, "list"],
    queryFn: () => listMonitoringNotifications({ data: {} }),
    refetchInterval: 120_000,
  });

export function useMarkNotificationsRead() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[] | "all") =>
      markNotificationsRead({ data: { ids } }),
    onSuccess: () => client.invalidateQueries({ queryKey: notificationsKey }),
  });
}

export const notificationPreferencesQueryOptions = () =>
  queryOptions({
    queryKey: [...notificationsKey, "preferences"],
    queryFn: () => getNotificationPreferences(),
  });

export function useSaveNotificationPreferences() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: NotificationPreferencesInput) =>
      saveNotificationPreferences({ data: input }),
    onSuccess: () => client.invalidateQueries({ queryKey: notificationsKey }),
  });
}
