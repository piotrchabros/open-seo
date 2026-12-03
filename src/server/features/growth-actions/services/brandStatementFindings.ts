// Pure: turns statements that contradict the project's own information into
// facts candidates, one per prompt and contradicted section.
import { groupBy, sortBy } from "remeda";
import type { BrandAnalysisRepository } from "@/server/features/brand-analysis/repositories/BrandAnalysisRepository";
import type {
  ActionCandidate,
  CandidateSource,
  StoredAction,
  StoredSource,
} from "@/server/features/growth-actions/types";
import { actionKeyFacts } from "@/shared/action-keys";
import { AI_ENGINE_LABELS, aiEngineList } from "@/shared/ai-visibility";
import {
  PROJECT_CONTEXT_SECTION_KEYS,
  PROJECT_CONTEXT_SECTION_LABELS,
} from "@/types/schemas/projectContext";
import { clamp } from "./auditFindings";

const MAX_LISTED_STATEMENTS = 5;

type Statement = Awaited<
  ReturnType<typeof BrandAnalysisRepository.listStatements>
>[number];

const STEPS =
  "1. Check which is right: the statement or your own information. If your information is out of date, correct it in OpenSEO.\n2. Open the pages the answer cites and find where the wrong statement comes from.\n3. Correct it on your own pages, and ask the owners of other pages to correct theirs.\n4. Run a new brand analysis after the prompt was checked again.";

type BrandStatementInput = {
  projectId: string;
  /** When the newest run that audited statements completed; null without one. */
  auditedAt: string | null;
  /** The first and last UTC day of the answers that run read. */
  window: { from: string; to: string } | null;
  /** That run's statements, in any order. */
  statements: Statement[];
  actions: StoredAction[];
  /** The stored brand statement sources. */
  stored: StoredSource[];
  archivedPromptIds: Set<string>;
  /** 1 to 5. */
  priorityOf: (promptId: string) => number | null;
};

const statementSourceKey = (statement: Statement) =>
  `statement:${statement.promptId}:${statement.conflictsWith}`;

/** Null for a custom section: its title is not known here. */
function sectionLabel(key: string): string | null {
  if (key === "profile") return "Company profile";
  const typed = PROJECT_CONTEXT_SECTION_KEYS.find((k) => k === key);
  return typed ? PROJECT_CONTEXT_SECTION_LABELS[typed] : null;
}

function sourceOf(
  fields: Pick<
    CandidateSource,
    "sourceKey" | "state" | "label" | "seenAt" | "brandStatementId"
  >,
): CandidateSource {
  return {
    ...fields,
    kind: "brand_statement",
    closedAs: null,
    contentRecommendationId: null,
    schemaRecommendationId: null,
    auditId: null,
    issueType: null,
    citedPageId: null,
  };
}

/** `group` holds the statements of one prompt and section, sorted by id. */
function openCandidate(
  group: [Statement, ...Statement[]],
  dedupeKey: string | undefined,
  auditedAt: string,
  window: { from: string; to: string },
  input: BrandStatementInput,
): ActionCandidate {
  const [first] = group;
  const { promptId, prompt, conflictsWith } = first;
  const sourceKey = statementSourceKey(first);
  const section = sectionLabel(conflictsWith);
  const label = `Correct what AI answers say about you for "${prompt}"`;
  const priority = input.priorityOf(promptId);
  const business = priority === null ? null : clamp(priority / 5);
  const more = group.length - MAX_LISTED_STATEMENTS;

  return {
    dedupeKey: dedupeKey ?? actionKeyFacts(promptId, conflictsWith),
    type: "facts",
    theme: "Brand facts",
    title: label.slice(0, 200),
    reason: `An AI answer says: "${first.statement}" This contradicts your own information${section ? ` (${section})` : ""}. ${first.explanation}`,
    steps: STEPS,
    effort: "medium",
    factors: { demand: business, gap: 0.8, business },
    smallSample: false,
    sources: [
      sourceOf({
        sourceKey,
        state: "open",
        label: label.slice(0, 300),
        seenAt: auditedAt,
        brandStatementId: first.id,
      }),
    ],
    targets: [
      {
        kind: "prompt",
        targetKey: `prompt:${promptId}`,
        label: prompt,
        promptId,
        url: null,
        keyword: null,
      },
    ],
    evidence: [
      {
        // One row for all: evidence is never deleted, so a row per statement
        // would outlive the statement.
        evidenceKey: `finding:${sourceKey}`,
        sourceKey,
        position: 0,
        kind: "finding",
        label: "Statements that contradict your own information",
        valueText:
          group
            .slice(0, MAX_LISTED_STATEMENTS)
            .map((row) => `${AI_ENGINE_LABELS[row.engine]}: "${row.statement}"`)
            .join("; ") + (more > 0 ? ` and ${more} more` : ""),
        // A model judged the contradiction.
        provenance: "estimated",
        fromDate: window.from,
        observedAt: `${window.to}T00:00:00.000Z`,
        sampleSize: new Set(group.map((row) => row.observationId)).size,
        engines: aiEngineList(group.map((row) => row.engine)),
        href: `/p/${input.projectId}/brand-analysis`,
      },
    ],
  };
}

/** The action keeps its own text and rating: nothing is left to describe. */
function withdrawnCandidate(
  source: StoredSource,
  action: StoredAction,
  auditedAt: string,
): ActionCandidate {
  const { factorDemand, factorGap, factorBusiness } = action;
  return {
    dedupeKey: action.dedupeKey,
    type: action.type,
    theme: action.theme,
    title: action.title,
    reason: action.reason,
    steps: action.steps,
    effort: action.effort,
    factors: {
      demand: factorDemand,
      gap: factorGap,
      business: factorBusiness,
    },
    smallSample: action.smallSample,
    sources: [
      sourceOf({
        sourceKey: source.sourceKey,
        state: "withdrawn",
        label: source.label,
        seenAt: auditedAt,
        // Without it the source would count as deleted.
        brandStatementId: source.brandStatementId,
      }),
    ],
    targets: [],
    evidence: [],
  };
}

/**
 * Statements are new rows in every run, so a source is a prompt and a section.
 * One that a newer audit does not report is withdrawn, never resolved: the
 * audit reads a few sentences of each answer, which proves no correction.
 */
export function brandStatementCandidates(
  input: BrandStatementInput,
): ActionCandidate[] {
  const { auditedAt, window, archivedPromptIds } = input;
  if (!auditedAt || !window) return [];
  const storedByKey = new Map(input.stored.map((s) => [s.sourceKey, s]));
  const actionById = new Map(input.actions.map((a) => [a.id, a]));
  const groups = groupBy(
    sortBy(input.statements, (statement) => statement.id),
    statementSourceKey,
  );

  const open = sortBy(Object.entries(groups), ([key]) => key).flatMap(
    ([sourceKey, group]) => {
      if (archivedPromptIds.has(group[0].promptId)) return [];
      const stored = storedByKey.get(sourceKey);
      // The run that spoke last was deleted; an older one revives nothing.
      if (stored && auditedAt < stored.lastSeenAt) return [];
      const owner = actionById.get(stored?.actionId ?? "");
      return openCandidate(group, owner?.dedupeKey, auditedAt, window, input);
    },
  );
  const withdrawn = sortBy(input.stored, (s) => s.sourceKey).flatMap(
    (source) => {
      const action = actionById.get(source.actionId);
      return action &&
        !(source.sourceKey in groups) &&
        auditedAt > source.lastSeenAt
        ? withdrawnCandidate(source, action, auditedAt)
        : [];
    },
  );
  return [...open, ...withdrawn];
}
