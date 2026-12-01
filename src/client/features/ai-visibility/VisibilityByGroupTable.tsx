import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "@/client/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/client/components/ui/table";
import type { AiVisibilityMetricRow } from "@/shared/ai-visibility-metrics";

const percent = (value: number | null) => (value === null ? "—" : `${value}%`);
const position = (value: number | null) =>
  value === null ? "—" : String(value);

/** Topics expand to the prompts inside them; prompts open their prompt page. */
export function VisibilityByGroupTable({
  projectId,
  byTopic,
  byPrompt,
}: {
  projectId: string;
  byTopic: AiVisibilityMetricRow[];
  byPrompt: AiVisibilityMetricRow[];
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Topic / Prompt</TableHead>
          <TableHead>Visibility</TableHead>
          <TableHead>Reach</TableHead>
          <TableHead>Avg position</TableHead>
          <TableHead>Prompts</TableHead>
          <TableHead />
        </TableRow>
      </TableHeader>
      <TableBody>
        {byTopic.map((topic) => {
          const isOpen = expanded === topic.key;
          const prompts = byPrompt.filter(
            (prompt) => prompt.topic === topic.label,
          );
          return (
            <TopicRows
              key={topic.key}
              projectId={projectId}
              topic={topic}
              prompts={prompts}
              expanded={isOpen}
              onExpand={() => setExpanded(isOpen ? null : topic.key)}
            />
          );
        })}
      </TableBody>
    </Table>
  );
}

function TopicRows({
  projectId,
  topic,
  prompts,
  expanded,
  onExpand,
}: {
  projectId: string;
  topic: AiVisibilityMetricRow;
  prompts: AiVisibilityMetricRow[];
  expanded: boolean;
  onExpand: () => void;
}) {
  return (
    <>
      <TableRow className="cursor-pointer" onClick={onExpand}>
        <TableCell className="min-w-60 max-w-lg whitespace-normal text-sm font-medium">
          {topic.label}
        </TableCell>
        <TableCell>{percent(topic.visibility)}</TableCell>
        <TableCell>{percent(topic.reachIndex)}</TableCell>
        <TableCell>{position(topic.avgPosition)}</TableCell>
        <TableCell>{topic.promptCount ?? "—"}</TableCell>
        <TableCell className="w-10">
          {/* The click bubbles to the row, which does the toggling. */}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-expanded={expanded}
            aria-label={`Show prompts in ${topic.label}`}
          >
            {expanded ? <ChevronDown /> : <ChevronRight />}
          </Button>
        </TableCell>
      </TableRow>
      {expanded &&
        prompts.map((prompt) => (
          <TableRow key={prompt.key} className="bg-muted/30">
            <TableCell className="max-w-lg whitespace-normal pl-8 text-sm">
              {prompt.promptId ? (
                <Link
                  to="/p/$projectId/ai-visibility/prompts/$promptId"
                  params={{ projectId, promptId: prompt.promptId }}
                  className="whitespace-pre-wrap text-primary hover:underline"
                  data-ph-mask
                >
                  {prompt.label}
                </Link>
              ) : (
                <span className="whitespace-pre-wrap" data-ph-mask>
                  {prompt.label}
                </span>
              )}
            </TableCell>
            <TableCell>{percent(prompt.visibility)}</TableCell>
            <TableCell>{percent(prompt.reachIndex)}</TableCell>
            <TableCell>{position(prompt.avgPosition)}</TableCell>
            <TableCell />
            <TableCell />
          </TableRow>
        ))}
    </>
  );
}
