import { Badge } from "@/client/components/ui/badge";
import {
  Table,
  TableBody,
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/client/components/ui/table";
import { AREA_LABELS, formatDateTime } from "../labels";
import type { IncidentListItem } from "../queries";
import {
  SEVERITY_LABELS,
  STATUS_LABELS,
  severityVariant,
} from "./incidentLabels";

export function IncidentList({
  items,
  showProject,
  onOpen,
}: {
  items: IncidentListItem[];
  showProject: boolean;
  onOpen: (item: IncidentListItem) => void;
}) {
  const now = new Date().toISOString();
  return (
    <TableCard>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Severity</TableHead>
            <TableHead>Incident</TableHead>
            {showProject ? <TableHead>Project</TableHead> : null}
            <TableHead>Area</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Last seen</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map(({ incident, projectName }) => (
            <TableRow
              key={incident.id}
              className="cursor-pointer"
              onClick={() => onOpen({ incident, projectName })}
            >
              <TableCell>
                <Badge variant={severityVariant(incident.severity)}>
                  {SEVERITY_LABELS[incident.severity]}
                </Badge>
              </TableCell>
              <TableCell className="max-w-md">
                <button
                  type="button"
                  className="truncate text-left font-medium hover:underline"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpen({ incident, projectName });
                  }}
                >
                  {incident.title}
                </button>
              </TableCell>
              {showProject ? (
                <TableCell className="max-w-40 truncate">
                  {projectName}
                </TableCell>
              ) : null}
              <TableCell>{AREA_LABELS[incident.area]}</TableCell>
              <TableCell className="whitespace-nowrap">
                {STATUS_LABELS[incident.status]}
                {incident.mutedUntil && incident.mutedUntil > now ? (
                  <span className="text-muted-foreground"> · muted</span>
                ) : null}
              </TableCell>
              <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                {formatDateTime(incident.lastSeenAt)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableCard>
  );
}
