import {
  PROMPT_HEALTH,
  type PromptIntelligenceRow,
} from "@/shared/prompt-intelligence";

/** A prompt row, or a topic parent row (`prompt` null) when grouped. */
export type TableRowData = {
  id: string;
  text: string;
  topic: string;
  prompt: PromptIntelligenceRow | null;
  priority: number | null;
  health: number | null;
  visibility: number | null;
  citations: number;
  avgPosition: number | null;
  subRows?: TableRowData[];
};

export function toRowData(prompt: PromptIntelligenceRow): TableRowData {
  return {
    id: prompt.promptId,
    text: prompt.text,
    topic: prompt.topic,
    prompt,
    priority: prompt.priority,
    health: prompt.classification
      ? PROMPT_HEALTH.indexOf(prompt.classification.health)
      : null,
    visibility: prompt.visibility,
    citations: prompt.citations,
    avgPosition: prompt.avgPosition,
  };
}

function average(values: (number | null)[]): number | null {
  const present = values.filter((v): v is number => v != null);
  if (present.length === 0) return null;
  return present.reduce((sum, v) => sum + v, 0) / present.length;
}

export function groupByTopic(rows: TableRowData[]): TableRowData[] {
  const topics = new Map<string, TableRowData[]>();
  for (const row of rows) {
    topics.set(row.topic, [...(topics.get(row.topic) ?? []), row]);
  }
  return [...topics].map(([topic, subRows]) => ({
    id: `topic:${topic}`,
    text: topic,
    topic,
    prompt: null,
    priority: average(subRows.map((r) => r.priority)),
    health: null,
    visibility: average(subRows.map((r) => r.visibility)),
    citations: subRows.reduce((sum, r) => sum + r.citations, 0),
    avgPosition: average(subRows.map((r) => r.avgPosition)),
    subRows,
  }));
}
