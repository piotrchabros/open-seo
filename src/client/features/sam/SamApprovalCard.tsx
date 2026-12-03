import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ErrorState } from "@/client/components/ErrorState";
import { Button } from "@/client/components/ui/button";
import { Card } from "@/client/components/ui/card";
import { aiMoney } from "@/client/features/ai-visibility/shared";
import { samApprovalQueryOptions } from "@/client/features/sam/samQueries";
import {
  samToolApprovalSchema,
  type SamToolApproval,
} from "@/types/schemas/samApprovals";

const COLLAPSED_ITEMS = 5;

function costLine(approval: SamToolApproval): string | null {
  if (approval.costUsd === 0) return "Free";
  if (approval.costCredits !== null) {
    return `Estimated cost: ${approval.costCredits.toLocaleString()} credits`;
  }
  if (approval.costUsd !== null) {
    return `Estimated cost: ${aiMoney(approval.costUsd)}`;
  }
  return null;
}

function ApprovalDetails({ approval }: { approval: SamToolApproval }) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded
    ? approval.items
    : approval.items.slice(0, COLLAPSED_ITEMS);
  const hidden = approval.items.length - shown.length;
  const cost = costLine(approval);
  return (
    <div className="space-y-2">
      <p className="font-medium">{approval.effect}</p>
      {shown.length > 0 ? (
        <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
          {shown.map((item, index) => (
            <li key={index} className="break-words">
              {item}
            </li>
          ))}
        </ul>
      ) : null}
      {hidden > 0 || expanded ? (
        <Button
          variant="link"
          size="xs"
          className="h-auto p-0"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Show fewer" : `Show ${hidden} more`}
        </Button>
      ) : null}
      {cost ? <p className="font-medium">{cost}</p> : null}
      {approval.costNote ? (
        <p className="text-muted-foreground">{approval.costNote}</p>
      ) : null}
      {approval.blocked ? (
        <p className="text-destructive">{approval.blocked}</p>
      ) : null}
    </div>
  );
}

/**
 * Asks the user to approve or decline one AI Agent tool call. The effect and
 * cost come from the server, not the model; Approve stays disabled until they
 * are on screen.
 */
export function SamApprovalCard({
  projectId,
  toolName,
  input,
  onRespond,
}: {
  projectId: string;
  toolName: string;
  input: unknown;
  onRespond: (approved: boolean) => void;
}) {
  const [responded, setResponded] = useState(false);
  const parsed = samToolApprovalSchema.safeParse({
    projectId,
    toolName,
    input,
  });
  const query = useQuery({
    ...samApprovalQueryOptions(
      parsed.success
        ? parsed.data
        : { projectId, toolName: "create_action", input: {} },
    ),
    enabled: parsed.success,
  });

  const respond = (approved: boolean) => {
    setResponded(true);
    onRespond(approved);
  };
  const approval = query.data;
  const canApprove =
    parsed.success &&
    !responded &&
    approval !== undefined &&
    !query.isFetching &&
    !query.isError &&
    approval.blocked === null;

  return (
    <Card
      size="sm"
      role="group"
      aria-label="Approval needed"
      className="max-w-xl"
    >
      <div className="space-y-3 px-(--card-spacing)">
        {!parsed.success ? (
          <p>This request can&apos;t be approved.</p>
        ) : query.isError ? (
          <ErrorState
            variant="inline"
            message="Couldn't load the details of this request."
            onRetry={() => void query.refetch()}
            isRetrying={query.isFetching}
          />
        ) : approval ? (
          <ApprovalDetails approval={approval} />
        ) : (
          <p className="text-muted-foreground">Loading details…</p>
        )}
        <div className="flex gap-2">
          {parsed.success ? (
            <Button
              size="sm"
              disabled={!canApprove}
              onClick={() => respond(true)}
            >
              Approve
            </Button>
          ) : null}
          <Button
            variant="outline"
            size="sm"
            disabled={responded}
            onClick={() => respond(false)}
          >
            Decline
          </Button>
        </div>
      </div>
    </Card>
  );
}
