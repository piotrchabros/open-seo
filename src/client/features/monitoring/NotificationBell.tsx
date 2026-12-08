import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Bell } from "lucide-react";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/client/components/ui/popover";
import type { NotificationKind } from "@/types/schemas/monitoring";
import { formatDateTime } from "./labels";
import { notificationsQueryOptions, useMarkNotificationsRead } from "./queries";

const KIND_LABELS: Record<NotificationKind, string> = {
  incident_new: "New incidents",
  incident_escalated: "Escalated",
  incident_assigned: "Assigned to you",
  incident_recovered: "Recovered",
  system: "Monitoring needs a responsible member",
};

/** Unread monitoring notifications with links to their incidents (FR-060). */
export function NotificationBell({
  ready,
  triggerClassName,
}: {
  /** The session is confirmed; nothing loads before. */
  ready: boolean;
  triggerClassName?: string;
}) {
  const query = useQuery({ ...notificationsQueryOptions(), enabled: ready });
  const markRead = useMarkNotificationsRead();
  const unread = query.data?.unreadCount ?? 0;
  const items = query.data?.items ?? [];

  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            className={triggerClassName}
            aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}
          />
        }
      >
        <Bell className="size-4" />
        <span>Notifications</span>
        {unread > 0 ? (
          <Badge variant="destructive" size="sm" className="ml-auto">
            {unread > 99 ? "99+" : unread}
          </Badge>
        ) : null}
      </PopoverTrigger>
      <PopoverContent side="right" align="end" className="w-96 gap-2 p-3">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">Notifications</span>
          {unread > 0 ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={markRead.isPending}
              onClick={() => markRead.mutate("all")}
            >
              Mark all read
            </Button>
          ) : null}
        </div>
        {items.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            No notifications yet.
          </p>
        ) : (
          <ul className="max-h-96 space-y-2 overflow-y-auto">
            {items.map((n) => (
              <li
                key={n.id}
                className={`rounded-md border p-2 text-sm ${n.readAt ? "opacity-70" : ""}`}
              >
                <div className="flex justify-between gap-2 text-xs text-muted-foreground">
                  <span>
                    {KIND_LABELS[n.kind]} · {n.projectName}
                  </span>
                  <span>{formatDateTime(n.createdAt)}</span>
                </div>
                <ul className="mt-1 space-y-0.5">
                  {n.incidents.slice(0, 5).map((i) => (
                    <li key={i.id}>
                      <Link
                        to="/p/$projectId/monitoring/alerts"
                        params={{ projectId: i.projectId }}
                        search={{ incident: `${i.projectId}:${i.id}` }}
                        className="line-clamp-2 hover:underline"
                        onClick={() => {
                          if (!n.readAt) markRead.mutate([n.id]);
                        }}
                      >
                        {i.title}
                      </Link>
                    </li>
                  ))}
                  {n.kind === "system" ? (
                    <li>
                      <Link
                        to="/p/$projectId/monitoring/settings"
                        params={{ projectId: n.projectId }}
                        className="hover:underline"
                        onClick={() => {
                          if (!n.readAt) markRead.mutate([n.id]);
                        }}
                      >
                        Choose a responsible member
                      </Link>
                    </li>
                  ) : null}
                  {n.incidents.length > 5 ? (
                    <li className="text-xs text-muted-foreground">
                      and {n.incidents.length - 5} more
                    </li>
                  ) : null}
                </ul>
              </li>
            ))}
          </ul>
        )}
        <Link
          to="/monitoring/alerts"
          className="text-center text-xs underline underline-offset-4"
        >
          Open the alert center
        </Link>
      </PopoverContent>
    </Popover>
  );
}
