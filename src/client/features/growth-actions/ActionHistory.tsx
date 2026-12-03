import { useQuery } from "@tanstack/react-query";
import type { ActionActorKind } from "@/types/schemas/growthActions";
import { EVENT_LABELS, memberName, STATUS_LABELS } from "./labels";
import { assignableMembersQueryOptions, type ActionDetail } from "./queries";

const ACTOR_LABELS: Record<ActionActorKind, string> = {
  user: "Unknown member",
  agent: "AI Agent",
  mcp: "MCP client",
  analysis: "Analysis",
  system: "System",
};

/** Every status change of one action, with who made it and when. */
export function ActionHistory({
  projectId,
  events,
}: {
  projectId: string;
  events: ActionDetail["events"];
}) {
  const members = useQuery(assignableMembersQueryOptions(projectId));
  return (
    <ul className="space-y-2">
      {events.map((event) => (
        <li key={event.id}>
          <p>
            {EVENT_LABELS[event.reason]}
            <span className="text-muted-foreground">
              {" · "}
              {event.fromStatus ? `${STATUS_LABELS[event.fromStatus]} to ` : ""}
              {STATUS_LABELS[event.toStatus]}
            </span>
          </p>
          {event.note ? <p data-ph-mask>{event.note}</p> : null}
          <p className="text-xs text-muted-foreground">
            <span data-ph-mask>
              {event.actorKind === "user" && event.actorUserId
                ? memberName(members.data, event.actorUserId)
                : (event.actorLabel ?? ACTOR_LABELS[event.actorKind])}
            </span>
            {", "}
            <time dateTime={event.createdAt}>
              {new Date(event.createdAt).toLocaleString(undefined, {
                dateStyle: "medium",
                timeStyle: "short",
              })}
            </time>
          </p>
        </li>
      ))}
    </ul>
  );
}
