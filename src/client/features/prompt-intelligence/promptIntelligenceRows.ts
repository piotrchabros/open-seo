import {
  FUNNEL_STAGES,
  PROMPT_FIT,
  PROMPT_HEALTH,
  type FunnelStage,
  type PromptFit,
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
  fit: PromptFit | null;
  funnelStage: FunnelStage | null;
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
    fit: prompt.classification?.fit ?? null,
    funnelStage: prompt.funnelStage,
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

/** The most frequent non-null value; ties go to the earliest in `order`. */
function dominant<T extends string>(
  values: (T | null)[],
  order: readonly T[],
): T | null {
  const counts = order.map((v) => values.filter((x) => x === v).length);
  const best = Math.max(...counts);
  return best === 0 ? null : (order[counts.indexOf(best)] ?? null);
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
    health: average(subRows.map((r) => r.health)),
    fit: dominant(
      subRows.map((r) => r.fit),
      PROMPT_FIT,
    ),
    funnelStage: dominant(
      subRows.map((r) => r.funnelStage),
      FUNNEL_STAGES,
    ),
    visibility: average(subRows.map((r) => r.visibility)),
    citations: subRows.reduce((sum, r) => sum + r.citations, 0),
    avgPosition: average(subRows.map((r) => r.avgPosition)),
    subRows,
  }));
}
