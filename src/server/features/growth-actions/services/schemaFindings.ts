// Pure: turns schema recommendations into action candidates, one per row.
import { actionKeySchema, actionUrlKey } from "@/shared/action-keys";
import type { GrowthActionImportRepository } from "@/server/features/growth-actions/repositories/growthActionImportRepository";
import type {
  ActionCandidate,
  CandidateSource,
} from "@/server/features/growth-actions/types";
import type {
  SchemaReasonKey,
  SchemaRecommendationStage,
} from "@/types/schemas/schemaMarkup";
import { clamp, KEY_PAGE_BUSINESS } from "./auditFindings";

type SchemaRow = Awaited<
  ReturnType<typeof GrowthActionImportRepository.listSchemaFindings>
>[number];

const STATES: Record<
  SchemaRecommendationStage,
  Pick<CandidateSource, "state" | "closedAs">
> = {
  generate: { state: "open", closedAs: null },
  deploy: { state: "open", closedAs: null },
  recheck: { state: "closed", closedAs: "done" },
  dismissed: { state: "closed", closedAs: "dismissed" },
  resolved: { state: "resolved", closedAs: null },
};

const REASONS: Record<SchemaReasonKey, string> = {
  missing_organization:
    "The checked pages have no complete Organization markup, so search and AI engines get no structured facts about your company.",
  missing_website:
    "The checked pages have no complete WebSite markup, so engines get no structured name for your site.",
  missing_breadcrumb:
    "This page has no complete BreadcrumbList markup, so engines cannot read where it sits in your site.",
  critical_issues:
    "The markup on this page is missing properties that its type requires.",
};

const STEPS =
  "1. Generate the markup in Schema and check that every value is true.\n2. Add it to the page.\n3. Mark the recommendation as deployed in Schema.\n4. Run a new check to confirm it.";

export const schemaSourceKey = (row: SchemaRow) => `schema:${row.id}`;

export function schemaCandidates(input: {
  projectId: string;
  rows: SchemaRow[];
  /** The stored action's key for a known source key, so keys stay sticky. */
  dedupeKeyOf: (sourceKey: string) => string | undefined;
  /** `actionUrlKey` after redirects and canonicals. */
  urlKeyOf: (url: string) => string | null;
  /** `actionUrlKey` of every key page. */
  keyPageKeys: Set<string>;
}): ActionCandidate[] {
  return input.rows.map((row) => {
    const { schemaType, pageUrl } = row;
    const sourceKey = schemaSourceKey(row);
    const targetKey = pageUrl && (actionUrlKey(pageUrl) ?? pageUrl);
    const label = (
      row.reasonKey === "critical_issues"
        ? `Fix ${schemaType} markup on ${pageUrl ?? row.domain}`
        : `Add ${schemaType} markup to ${pageUrl ?? row.domain}`
    ).slice(0, 300);
    const reason = REASONS[row.reasonKey];
    return {
      dedupeKey:
        input.dedupeKeyOf(sourceKey) ??
        actionKeySchema(
          schemaType,
          pageUrl && input.urlKeyOf(pageUrl),
          row.domain,
        ),
      type: "schema",
      theme: "Structured data",
      title: label.slice(0, 200),
      reason,
      steps: STEPS,
      effort: "small",
      factors: {
        demand: clamp(row.priority / 5),
        gap: null,
        business:
          targetKey && input.keyPageKeys.has(targetKey)
            ? KEY_PAGE_BUSINESS
            : null,
      },
      smallSample: false,
      sources: [
        {
          sourceKey,
          kind: "schema_recommendation",
          ...STATES[row.stage],
          label,
          seenAt: row.updatedAt,
          contentRecommendationId: null,
          schemaRecommendationId: row.id,
          auditId: null,
          issueType: null,
          citedPageId: null,
        },
      ],
      targets:
        pageUrl && targetKey
          ? [
              {
                kind: "page",
                targetKey,
                label: pageUrl,
                promptId: null,
                url: pageUrl,
                keyword: null,
              },
            ]
          : [],
      evidence: [
        {
          evidenceKey: `finding:${sourceKey}`,
          sourceKey,
          position: 0,
          kind: "finding",
          label,
          valueText: reason,
          provenance: "measured",
          fromDate: null,
          observedAt: row.updatedAt,
          sampleSize: null,
          engines: null,
          href: `/p/${input.projectId}/schema`,
        },
      ],
    };
  });
}
