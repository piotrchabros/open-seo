export const CONTENT_STYLE_KEYS = [
  "expert_guide",
  "how_to",
  "comparison",
  "faq_answer",
  "case_study",
] as const;
export type ContentStyleKey = (typeof CONTENT_STYLE_KEYS)[number];

export const DEFAULT_CONTENT_STYLE: ContentStyleKey = "expert_guide";

/** `promptHints` is prose sent to the model; `description` is shown to the user. */
export const CONTENT_STYLES: Record<
  ContentStyleKey,
  {
    key: ContentStyleKey;
    label: string;
    description: string;
    promptHints: string;
  }
> = {
  expert_guide: {
    key: "expert_guide",
    label: "Expert guide",
    description: "An in-depth, authoritative explainer on the topic.",
    promptHints:
      "Write an in-depth guide with a clear H1, H2 sections that each answer one question, and concrete examples. Open with a short direct answer.",
  },
  how_to: {
    key: "how_to",
    label: "How-to",
    description: "Step-by-step instructions to get a task done.",
    promptHints:
      "Use numbered steps under H2 headings and at least one list. Start each step with a verb and keep steps self-contained.",
  },
  comparison: {
    key: "comparison",
    label: "Comparison",
    description: "Side-by-side evaluation of options.",
    promptHints:
      "Compare the options against the same criteria. Include one comparison table and end with a recommendation by use case.",
  },
  faq_answer: {
    key: "faq_answer",
    label: "FAQ answer",
    description: "Short, direct answers to common questions.",
    promptHints:
      "Phrase each H2 as a question and answer it in the first sentence, then add two or three sentences of support. Keep answers short.",
  },
  case_study: {
    key: "case_study",
    label: "Case study",
    description: "A real example with context, actions and results.",
    promptHints:
      "Structure as situation, approach, results. Use only numbers and facts from the provided sources and state results with figures.",
  },
};

/** The brief a generation uses when the user wrote none. */
export function defaultContentBrief(
  item: { title: string; prompt: string | null },
  style: ContentStyleKey,
  sourceTitles: string[],
): string {
  const s = CONTENT_STYLES[style];
  const lines = [`# ${item.title}`, ""];
  if (item.prompt) lines.push(`Target prompt: ${item.prompt}`, "");
  lines.push(
    `Style: ${s.label}. ${s.description}`,
    "",
    s.promptHints,
    "",
    sourceTitles.length
      ? `Sources:\n${sourceTitles.map((t) => `- ${t}`).join("\n")}`
      : "Sources: none selected.",
  );
  return `${lines.join("\n")}\n`;
}
