import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { EmptyState } from "@/client/components/EmptyState";
import { QueryState } from "@/client/components/QueryState";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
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
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/client/components/ui/table";
import {
  BACKLINK_CHANGE_KINDS,
  DOMAIN_MARKS,
  type BacklinkChangeKind,
  type DomainMark,
} from "@/types/schemas/monitoring";
import {
  BACKLINK_CHANGE_LABELS as KIND_LABELS,
  formatDateTime,
} from "../labels";
import { backlinkChangesQueryOptions, useSaveDomainMarks } from "../queries";

const MARK_LABELS: Record<DomainMark | "none", string> = {
  watched: "Watched",
  important: "Important",
  excluded: "Excluded",
  none: "No mark",
};

const ALL = "all";
const kindItems: { value: BacklinkChangeKind | typeof ALL; label: string }[] = [
  { value: ALL, label: "All changes" },
  ...BACKLINK_CHANGE_KINDS.map((k) => ({ value: k, label: KIND_LABELS[k] })),
];
const markItems = [...DOMAIN_MARKS, "none" as const].map((m) => ({
  value: m,
  label: MARK_LABELS[m],
}));

const isLoss = (kind: BacklinkChangeKind) =>
  kind === "lost_link" || kind === "lost_domain" || kind === "broken";

export function BacklinkChangesTable({ projectId }: { projectId: string }) {
  const [kind, setKind] = useState<BacklinkChangeKind | typeof ALL>(ALL);
  const [domain, setDomain] = useState("");
  const [targetUrl, setTargetUrl] = useState("");
  const [from, setFrom] = useState("");
  const [cursors, setCursors] = useState<string[]>([]);
  const filters = {
    kind: kind === ALL ? undefined : [kind],
    domain: domain.trim() || undefined,
    targetUrl: targetUrl.trim() || undefined,
    from: from ? new Date(`${from}T00:00:00`).toISOString() : undefined,
    cursor: cursors.at(-1),
    limit: 100,
  };
  const query = useQuery(backlinkChangesQueryOptions(projectId, filters));
  const marks = useSaveDomainMarks(projectId);
  const resetPaging = () => setCursors([]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <Select
          items={kindItems}
          value={kind}
          onValueChange={(v) => {
            setKind(kindItems.find((i) => i.value === v)?.value ?? ALL);
            resetPaging();
          }}
        >
          <SelectTrigger size="sm" aria-label="Change type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {kindItems.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input
          aria-label="Referring domain"
          placeholder="Domain"
          className="h-8 w-44"
          value={domain}
          onChange={(e) => {
            setDomain(e.target.value);
            resetPaging();
          }}
        />
        <Input
          aria-label="Target page"
          placeholder="Target page URL"
          className="h-8 w-64"
          value={targetUrl}
          onChange={(e) => {
            setTargetUrl(e.target.value);
            resetPaging();
          }}
        />
        <Input
          type="date"
          aria-label="Since"
          className="h-8 w-40"
          value={from}
          onChange={(e) => {
            setFrom(e.target.value);
            resetPaging();
          }}
        />
      </div>
      <QueryState
        query={query}
        errorFallback="Backlink changes could not load."
      >
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState
              kind={
                kind !== ALL || domain || targetUrl || from
                  ? "filtered"
                  : "no-data"
              }
              title="No backlink changes"
              description={
                kind !== ALL || domain || targetUrl || from
                  ? "No change matches these filters."
                  : "New and lost links appear here after the second weekly backlink run."
              }
            />
          ) : (
            <>
              <TableCard>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Change</TableHead>
                      <TableHead>Domain</TableHead>
                      <TableHead>Link</TableHead>
                      <TableHead>Detected</TableHead>
                      <TableHead>Mark</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.items.map((c) => (
                      <TableRow key={c.id}>
                        <TableCell>
                          <Badge
                            variant={isLoss(c.kind) ? "destructive" : "outline"}
                          >
                            {KIND_LABELS[c.kind]}
                          </Badge>
                        </TableCell>
                        <TableCell className="max-w-48 truncate">
                          {c.domain ?? "—"}
                        </TableCell>
                        <TableCell className="max-w-96 text-xs">
                          {c.sourceUrl ? (
                            <div className="truncate">{c.sourceUrl}</div>
                          ) : null}
                          {c.targetUrl ? (
                            <div className="truncate text-muted-foreground">
                              → {c.targetUrl}
                              {c.anchor ? ` · "${c.anchor}"` : ""}
                              {c.dofollow === false ? " · nofollow" : ""}
                            </div>
                          ) : null}
                          {c.oldValue || c.newValue ? (
                            <div className="truncate text-muted-foreground">
                              {[c.oldValue, c.newValue]
                                .filter(Boolean)
                                .join(" → ")}
                            </div>
                          ) : null}
                        </TableCell>
                        <TableCell className="text-xs whitespace-nowrap">
                          {formatDateTime(c.detectedAt)}
                        </TableCell>
                        <TableCell>
                          {c.domain ? (
                            <Select
                              items={markItems}
                              value={c.mark ?? "none"}
                              onValueChange={(v) => {
                                const mark = markItems.find(
                                  (i) => i.value === v,
                                )?.value;
                                if (!mark || !c.domain) return;
                                marks.mutate(
                                  [
                                    {
                                      domain: c.domain,
                                      mark: mark === "none" ? null : mark,
                                    },
                                  ],
                                  {
                                    onSuccess: () =>
                                      toast.success("Mark saved."),
                                  },
                                );
                              }}
                            >
                              <SelectTrigger
                                size="sm"
                                aria-label={`Mark ${c.domain}`}
                              >
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {markItems.map((item) => (
                                  <SelectItem
                                    key={item.value}
                                    value={item.value}
                                  >
                                    {item.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableCard>
              <div className="flex justify-end gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={cursors.length === 0}
                  onClick={() => setCursors(cursors.slice(0, -1))}
                >
                  Newer
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!data.nextCursor}
                  onClick={() =>
                    data.nextCursor && setCursors([...cursors, data.nextCursor])
                  }
                >
                  Older
                </Button>
              </div>
            </>
          )
        }
      </QueryState>
    </div>
  );
}
