import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { EmptyState } from "@/client/components/EmptyState";
import { QueryState } from "@/client/components/QueryState";
import { Button } from "@/client/components/ui/button";
import type { AlertsSearch, IncidentFilters } from "@/types/schemas/monitoring";
import { incidentsQueryOptions } from "../queries";
import { AlertFilters } from "./AlertFilters";
import { IncidentList } from "./IncidentList";
import { IncidentSheet } from "./IncidentSheet";

const dayStart = (date: string) => new Date(`${date}T00:00:00`).toISOString();
const dayAfter = (date: string) =>
  new Date(Date.parse(`${date}T00:00:00`) + 86_400_000).toISOString();

/**
 * The alert center (FR-072): filters in the URL, a page of incidents and the
 * incident sheet. Inside a project the list is fixed to that project.
 */
export function AlertsView({
  search,
  onSearch,
  projectId,
  projects,
}: {
  search: AlertsSearch;
  onSearch: (next: AlertsSearch) => void;
  projectId?: string;
  projects?: { id: string; name: string }[];
}) {
  // Pages belong to one project and filter set; any change starts at page 1.
  const { incident: _incident, ...listSearch } = search;
  const pagingKey = JSON.stringify([projectId, listSearch]);
  const [paging, setPaging] = useState<{ key: string; cursors: string[] }>({
    key: pagingKey,
    cursors: [],
  });
  const cursors = paging.key === pagingKey ? paging.cursors : [];
  const setCursors = (next: string[]) =>
    setPaging({ key: pagingKey, cursors: next });
  const filters: IncidentFilters = {
    projectId: projectId ?? search.project,
    severity: search.severity ? [search.severity] : undefined,
    area: search.area ? [search.area] : undefined,
    status: search.status ? [search.status] : undefined,
    from: search.from ? dayStart(search.from) : undefined,
    to: search.to ? dayAfter(search.to) : undefined,
    assignee: search.assignee,
    cursor: cursors.at(-1),
    limit: 50,
  };
  const query = useQuery(incidentsQueryOptions(filters));
  const [openProject, openIncident] = search.incident?.split(":") ?? [];
  const filtered =
    !!search.project ||
    !!search.severity ||
    !!search.area ||
    !!search.status ||
    !!search.from ||
    !!search.to ||
    !!search.assignee;

  return (
    <div className="space-y-3">
      <AlertFilters
        search={search}
        projects={projectId ? undefined : projects}
        onChange={(patch) => {
          onSearch({ ...search, ...patch });
        }}
      />
      <QueryState query={query} errorFallback="Alerts could not load.">
        {(page) =>
          page.items.length === 0 ? (
            <EmptyState
              kind={filtered ? "filtered" : "no-data"}
              title={filtered ? "No matching alerts" : "No alerts yet"}
              description={
                filtered
                  ? "No incident matches these filters."
                  : "Alerts appear here when a monitor finds a problem."
              }
            />
          ) : (
            <>
              <IncidentList
                items={page.items}
                showProject={!projectId}
                onOpen={({ incident }) =>
                  onSearch({
                    ...search,
                    incident: `${incident.projectId}:${incident.id}`,
                  })
                }
              />
              <div className="flex gap-2">
                {cursors.length > 0 ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setCursors(cursors.slice(0, -1))}
                  >
                    Previous
                  </Button>
                ) : null}
                {page.nextCursor ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setCursors([...cursors, page.nextCursor ?? ""])
                    }
                  >
                    Next
                  </Button>
                ) : null}
              </div>
            </>
          )
        }
      </QueryState>
      <IncidentSheet
        projectId={openProject ?? null}
        incidentId={openIncident ?? null}
        onClose={() => onSearch({ ...search, incident: undefined })}
      />
    </div>
  );
}
