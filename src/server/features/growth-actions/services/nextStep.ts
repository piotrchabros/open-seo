import { sortBy } from "remeda";
import type { growthActionTargets } from "@/db/schema";
import { BrandAnalysisRepository } from "@/server/features/brand-analysis/repositories/BrandAnalysisRepository";
import { sectionLabels } from "@/server/features/brand-analysis/services/sectionLabels";
import { ProjectContextService } from "@/server/features/project-context/services/ProjectContextService";
import { AiVisibilityRepository } from "@/server/features/ai-visibility/repositories/AiVisibilityRepository";
import { listWindowAnswers } from "@/server/features/ai-visibility/repositories/aiResultsWindowRepository";
import { CUSTOM_SECTION_KEY_PREFIX } from "@/types/schemas/projectContext";
import type {
  StoredAction,
  StoredSource,
} from "@/server/features/growth-actions/types";
import { schemaTypeOfKey } from "@/shared/action-keys";
import { getIssueDescriptor } from "@/shared/audit-issues";
import type {
  GrowthActionStatus,
  GrowthActionType,
} from "@/types/schemas/growthActions";
import type {
  SchemaGeneratableType,
  SchemaRecommendationStage,
} from "@/types/schemas/schemaMarkup";
import { readOutreachDetails, type OutreachDetails } from "./outreachStep";
import { readRecheckScope } from "./recheckPages";
import { readSchemaTarget, readSignalSchemaTarget } from "./schemaRecheck";

type StoredTarget = typeof growthActionTargets.$inferSelect;

const MAX_LISTED_URLS = 50;
const ANSWER_LIMIT = 24_000;
const RUN_READINESS_AGAIN =
  "Fix it, run a new AI readiness check, then run the growth analysis again.";
const ACTIVE_STATUSES: GrowthActionStatus[] = ["open", "in_progress"];
const SETTLED_STATUSES: GrowthActionStatus[] = ["done", "measured"];

type NextStepDetails =
  | {
      kind: "technical";
      /** Absent when no site audit found the issue. */
      auditId?: string;
      issueType: string;
      urls: string[];
      totalUrls: number;
      howToFix: string;
      canRecheck: boolean;
    }
  | {
      kind: "schema";
      recommendationId: string | null;
      stage: SchemaRecommendationStage | null;
      schemaType: SchemaGeneratableType | null;
      url: string | null;
    }
  | { kind: "indexing"; urls: string[] }
  | {
      kind: "facts";
      statement: { title: string; reason: string };
      answer: {
        observationId: string;
        promptId: string;
        prompt: string;
        engine: string;
        answeredAt: string | null;
        markdown: string;
      } | null;
      sources: { url: string; domain: string; title: string | null }[];
      /** Set when the action comes from a statement in a brand analysis. */
      conflictsWith: { label: string; content: string | null } | null;
      note: string;
    }
  | OutreachDetails;

type ActionNextStep = {
  kind: GrowthActionType;
  /** Only a registered tool; null when no tool can do the step. */
  tool: "generate_article" | "optimize_content" | "run_action_step" | null;
  step: "recheck" | "submit_indexing" | null;
  effect: string;
  requiresConfirmation: boolean;
  details: NextStepDetails | null;
};

type Input = {
  projectId: string;
  action: StoredAction;
  sources: StoredSource[];
  targets: StoredTarget[];
};

type StepFields = Partial<Omit<ActionNextStep, "kind" | "effect">>;

/** The hint for what to do next; nothing here runs the step. */
export async function nextStepFor(
  input: Input,
): Promise<ActionNextStep | null> {
  const { action } = input;
  const { type, status } = action;
  if (type === "other") return null;
  const step = (effect: string, fields: StepFields = {}): ActionNextStep => ({
    kind: type,
    tool: null,
    step: null,
    requiresConfirmation: false,
    details: null,
    ...fields,
    effect,
  });

  if (status === "proposed") return step("Keep this action first.");
  const active = ACTIVE_STATUSES.includes(status);
  const settled = SETTLED_STATUSES.includes(status);

  if (type === "technical" && (active || settled)) {
    return technicalStep(input, step, active);
  }
  if (type === "schema" && (active || settled)) {
    return schemaStep(input, step, active);
  }
  if (!active) return null;

  switch (type) {
    case "content":
    case "optimize":
      if (action.contentItemId) {
        return step(
          `Continue in the linked content. If it has no text yet, call ${type === "content" ? "generate_article" : "optimize_content"} with this action's id as actionId; this uses credits.`,
        );
      }
      return type === "content"
        ? step(
            "Write the article with generate_article and this action's id as actionId. This uses credits.",
            {
              tool: "generate_article",
              requiresConfirmation: true,
            },
          )
        : step(
            "Rewrite the page with optimize_content and this action's id as actionId. This uses credits.",
            { tool: "optimize_content", requiresConfirmation: true },
          );
    case "indexing":
      return indexingStep(input, step);
    case "facts":
      return factsStep(input, step);
    case "outreach":
      return step("Send the message yourself, then mark the action done.", {
        details: await readOutreachDetails(input),
      });
    default:
      return step("Follow the steps, then mark the action done.");
  }
}

type MakeStep = (effect: string, fields?: StepFields) => ActionNextStep;

async function technicalStep(
  input: Input,
  step: MakeStep,
  active: boolean,
): Promise<ActionNextStep | null> {
  const { action, sources, targets } = input;
  const scope = await readRecheckScope(input.projectId, sources, targets);
  if (!scope) {
    if (!active) return null;
    // Bots can be blocked where a plain fetch is not, so it proves nothing.
    return step(
      sources.some((row) => row.sourceKey.startsWith("signal:bot-errors:"))
        ? "Follow the steps, then check AI traffic and mark the action done."
        : "Follow the steps, then run a new site audit or mark the action done.",
    );
  }
  if (!scope.canRecheck && scope.auditId === null) {
    if (!active) return null;
    // Without details, which would send the user to the site audit.
    return step(
      scope.issueType === "readiness-crawl"
        ? "Fix it, then mark the action done."
        : RUN_READINESS_AGAIN,
    );
  }
  const details: NextStepDetails = {
    kind: "technical",
    auditId: scope.auditId ?? undefined,
    issueType: scope.issueType,
    urls: scope.urls.slice(0, MAX_LISTED_URLS),
    totalUrls: scope.urls.length,
    howToFix: getIssueDescriptor(scope.issueType)?.howToFix ?? action.steps,
    canRecheck: scope.canRecheck,
  };
  if (!scope.canRecheck) {
    return active
      ? step(
          "A single page check cannot confirm this one. Fix it, then run a new site audit.",
          { details },
        )
      : null;
  }
  return step(
    `Fetch the ${scope.urls.length} affected ${scope.urls.length === 1 ? "page" : "pages"} again and check them. This is free.`,
    { tool: "run_action_step", step: "recheck", details },
  );
}

async function schemaStep(
  input: Input,
  step: MakeStep,
  active: boolean,
): Promise<ActionNextStep | null> {
  const { action, sources, targets } = input;
  const rec = await readSchemaTarget(input.projectId, sources);
  const target = rec ?? readSignalSchemaTarget(action, targets);
  if (target) {
    return step(
      "Check the page again for the deployed markup. This may use rendering credits when the page needs JavaScript.",
      {
        tool: "run_action_step",
        step: "recheck",
        requiresConfirmation: true,
        details: {
          kind: "schema",
          recommendationId: rec?.id ?? null,
          stage: rec?.stage ?? null,
          schemaType: target.schemaType,
          url: target.url,
        },
      },
    );
  }
  if (!active) return null;
  return step(
    sources.some((source) => source.kind === "analysis_signal")
      ? RUN_READINESS_AGAIN
      : "Generate the markup in Schema, add it to the page, then mark this action done by hand.",
    {
      details: {
        kind: "schema",
        recommendationId: null,
        stage: null,
        schemaType: schemaTypeOfKey(action.dedupeKey),
        url: pageTargetUrls(targets)[0] ?? null,
      },
    },
  );
}

function indexingStep(input: Input, step: MakeStep): ActionNextStep {
  const urls = pageTargetUrls(input.targets);
  if (urls.length === 0) {
    return step(
      "Add the page to submit to this action first, then submit it for indexing.",
    );
  }
  return step(
    `Submit ${urls.length === 1 ? "this URL" : `these ${urls.length} URLs`} for indexing. This makes the URLs visible to search engines.`,
    {
      tool: "run_action_step",
      step: "submit_indexing",
      requiresConfirmation: true,
      details: { kind: "indexing", urls },
    },
  );
}

async function factsStep(
  input: Input,
  step: MakeStep,
): Promise<ActionNextStep> {
  const { action, projectId } = input;
  const statement = { title: action.title, reason: action.reason };
  const promptIds = input.targets.flatMap((target) =>
    target.kind === "prompt" && target.promptId ? [target.promptId] : [],
  );
  const note = (text: string, answer = null as FactsAnswer | null) =>
    step("Correct the statement at its sources, then mark the action done.", {
      details: {
        kind: "facts",
        statement,
        answer: answer?.answer ?? null,
        sources: answer?.sources ?? [],
        conflictsWith: null,
        note: text,
      },
    });
  const statementId = input.sources.find(
    (source) => source.kind === "brand_statement" && source.brandStatementId,
  )?.brandStatementId;
  const fromStatement = statementId
    ? await statementFacts(projectId, statementId)
    : null;
  if (fromStatement) {
    return step(
      "Correct the statement at its sources, then mark the action done.",
      {
        details: {
          kind: "facts",
          ...fromStatement,
          note: "The answer below states this, and it conflicts with the section named.",
        },
      },
    );
  }
  if (promptIds.length === 0) return note("Link a prompt to show an answer.");

  const found = await Promise.all(
    promptIds.map((promptId) => latestOwnBrandAnswer(projectId, promptId)),
  );
  const newest = sortBy(
    found.flatMap((answer) => answer ?? []),
    [(answer) => answer.answer.answeredAt ?? "", "desc"],
  )[0];
  return newest
    ? note(
        "Closest stored answer: the latest one that names your brand.",
        newest,
      )
    : note("No stored answer names your brand.");
}

type FactsDetails = Extract<NextStepDetails, { kind: "facts" }>;

/** The stored statement, its own answer and the section it conflicts with. */
async function statementFacts(
  projectId: string,
  statementId: string,
): Promise<Pick<
  FactsDetails,
  "statement" | "answer" | "sources" | "conflictsWith"
> | null> {
  const stored = await BrandAnalysisRepository.getStatement(
    projectId,
    statementId,
  );
  if (!stored) return null;
  const [[answer], { sources }, labelFor, context] = await Promise.all([
    BrandAnalysisRepository.getAnswers(projectId, [stored.observationId]),
    AiVisibilityRepository.getEvidence([stored.observationId]),
    sectionLabels(projectId, [stored.conflictsWith]),
    ProjectContextService.getProjectContext(projectId),
  ]);
  const content =
    context.sections.find((section) => section.key === stored.conflictsWith)
      ?.content ??
    context.customSections.find(
      ({ slug }) =>
        `${CUSTOM_SECTION_KEY_PREFIX}${slug}` === stored.conflictsWith,
    )?.content ??
    null;
  return {
    statement: { title: stored.statement, reason: stored.explanation },
    answer:
      answer?.answerMarkdown != null
        ? {
            observationId: answer.observationId,
            promptId: answer.promptId,
            prompt: answer.prompt,
            engine: answer.engine,
            answeredAt: answer.collectedAt,
            markdown: answer.answerMarkdown.slice(0, ANSWER_LIMIT),
          }
        : null,
    sources: sources.map(({ url, domain, title }) => ({ url, domain, title })),
    conflictsWith: {
      label: labelFor(stored.conflictsWith),
      content,
    },
  };
}

type FactsAnswer = {
  answer: NonNullable<Extract<NextStepDetails, { kind: "facts" }>["answer"]>;
  sources: { url: string; domain: string; title: string | null }[];
};

async function latestOwnBrandAnswer(
  projectId: string,
  promptId: string,
): Promise<FactsAnswer | null> {
  const { observations } = await listWindowAnswers({
    projectId,
    start: "1970-01-01T00:00:00.000Z",
    end: "9999-12-31T00:00:00.000Z",
    promptId,
    branded: "all",
    competitorGap: false,
    brand: "own",
    limit: 1,
  });
  const observation = observations[0];
  if (!observation?.answerMarkdown) return null;
  const { sources } = await AiVisibilityRepository.getEvidence([
    observation.id,
  ]);
  return {
    answer: {
      observationId: observation.id,
      promptId,
      prompt: observation.prompt,
      engine: observation.engine,
      answeredAt: observation.collectedAt ?? observation.runCreatedAt,
      markdown: observation.answerMarkdown.slice(0, ANSWER_LIMIT),
    },
    sources: sources.map(({ url, domain, title }) => ({ url, domain, title })),
  };
}

function pageTargetUrls(targets: StoredTarget[]): string[] {
  return targets.flatMap((target) =>
    target.kind === "page" && target.url ? [target.url] : [],
  );
}
