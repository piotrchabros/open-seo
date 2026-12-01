import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronDown, ChevronRight } from "lucide-react";
import { SafeExternalLink } from "@/client/components/SafeExternalLink";
import { Button } from "@/client/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/client/components/ui/table";
import {
  AI_ENGINE_LABELS,
  type AiEngine,
  type AiPrompt,
  type AiSourceRow,
} from "@/shared/ai-visibility";
import { EngineLabel } from "./EngineLabel";

export function SourcesTable({
  projectId,
  prompts,
  rows,
  groupBy,
  engines,
}: {
  projectId: string;
  prompts: AiPrompt[];
  rows: AiSourceRow[];
  groupBy: "url" | "domain";
  engines: AiEngine[];
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const showMetrics = rows.some(
    (row) => row.domainRating !== undefined || row.monthlyVisits !== undefined,
  );
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>
            {groupBy === "domain" ? "Domain" : "Cited page"}
          </TableHead>
          <TableHead>Ownership</TableHead>
          <TableHead>Answers</TableHead>
          <TableHead>Prompts</TableHead>
          <TableHead>Engines</TableHead>
          {showMetrics && (
            <>
              <TableHead title="Estimated monthly organic visits (DataForSEO)">
                Visits
              </TableHead>
              <TableHead title="DataForSEO domain rank, 0–100">DR</TableHead>
            </>
          )}
          <TableHead />
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <SourceRow
            key={row.key}
            projectId={projectId}
            prompts={prompts.filter((prompt) =>
              row.promptIds.includes(prompt.id),
            )}
            row={row}
            engines={engines}
            showMetrics={showMetrics}
            expanded={expanded === row.key}
            onExpand={() => setExpanded(expanded === row.key ? null : row.key)}
          />
        ))}
      </TableBody>
    </Table>
  );
}

function SourceRow({
  projectId,
  prompts,
  row,
  engines,
  showMetrics,
  expanded,
  onExpand,
}: {
  projectId: string;
  prompts: AiPrompt[];
  row: AiSourceRow;
  engines: AiEngine[];
  showMetrics: boolean;
  expanded: boolean;
  onExpand: () => void;
}) {
  return (
    <>
      <TableRow
        className="cursor-pointer"
        onClick={(event) => {
          // Opening the cited page should not also toggle the row.
          if (!(event.target instanceof Element && event.target.closest("a")))
            onExpand();
        }}
      >
        <TableCell className="min-w-60 max-w-lg whitespace-normal">
          <SafeExternalLink
            url={row.url || `https://${row.domain}`}
            label={row.title || row.url || row.domain}
            className="flex items-start gap-1.5 break-all text-sm text-primary hover:underline"
          />
          <p className="mt-1 text-xs text-muted-foreground">{row.domain}</p>
        </TableCell>
        <TableCell className="whitespace-nowrap text-xs">
          {row.ownership === "own"
            ? "Your domain"
            : row.ownership === "competitor"
              ? "Competitor"
              : "Third party"}
        </TableCell>
        <TableCell>{row.answerCount}</TableCell>
        <TableCell>{row.promptCount}</TableCell>
        <TableCell>
          <div className="flex flex-wrap items-center gap-3">
            {engines.map((tracked) => {
              const count = row.engines.find(
                (item) => item.engine === tracked,
              )?.answerCount;
              return (
                <span
                  key={tracked}
                  title={AI_ENGINE_LABELS[tracked]}
                  className={`flex items-center gap-1 text-xs tabular-nums ${count ? "" : "text-muted-foreground/60"}`}
                >
                  <EngineLabel engine={tracked} />
                  {count ?? "–"}
                </span>
              );
            })}
          </div>
        </TableCell>
        {showMetrics && (
          <>
            <TableCell className="tabular-nums">
              {row.monthlyVisits?.toLocaleString() ?? "–"}
            </TableCell>
            <TableCell className="tabular-nums">
              {row.domainRating ?? "–"}
            </TableCell>
          </>
        )}
        <TableCell className="w-10">
          {/* The click bubbles to the row, which does the toggling. */}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-expanded={expanded}
            aria-label={`Show prompts that cited ${row.title || row.url || row.domain}`}
          >
            {expanded ? <ChevronDown /> : <ChevronRight />}
          </Button>
        </TableCell>
      </TableRow>
      {expanded &&
        prompts.map((prompt) => (
          <TableRow key={prompt.id} className="bg-muted/30">
            {/* The link fills the cell so the whole row opens the prompt. */}
            <TableCell
              colSpan={showMetrics ? 8 : 6}
              className="p-0 whitespace-normal"
            >
              <Link
                to="/p/$projectId/ai-visibility/prompts/$promptId"
                params={{ projectId, promptId: prompt.id }}
                className="block py-1.5 pr-4 pl-8 text-sm whitespace-pre-wrap"
                data-ph-mask
              >
                {prompt.text}
              </Link>
            </TableCell>
          </TableRow>
        ))}
    </>
  );
}
