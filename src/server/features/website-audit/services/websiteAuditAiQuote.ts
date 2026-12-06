import { AiVisibilityRepository } from "@/server/features/ai-visibility/repositories/AiVisibilityRepository";
import {
  AI_MENTION_ASSESSMENT_USD_PER_ANSWER,
  aiCostForAnswers,
} from "@/server/features/ai-visibility/services/aiVisibilityCost";
import { BRAND_ANALYSIS_CREDITS_PER_CALL } from "@/server/features/brand-analysis/services/BrandAnalysisService";
import { dataforseoPricing } from "@/server/lib/dataforseo/pricing";
import { getOpenRouterAccess } from "@/server/lib/openrouter";
import { hasDataforseoAccess } from "@/server/lib/provider-access";
import { getWorkersEnv } from "@/server/lib/runtime-env";
import {
  aiEngineList,
  aiEnginesWithoutLocation,
  type AiEngine,
} from "@/shared/ai-visibility";
import {
  AUTUMN_SEO_DATA_CREDITS_PER_USD,
  creditsForProviderUsd,
  SEO_DATA_COST_MARKUP,
} from "@/shared/billing";
import {
  getKeywordDataProvider,
  isLanguageServedForLocation,
} from "@/shared/keyword-locations";
import type { WebsiteAuditEstimate } from "@/types/schemas/websiteAudit";
import { WEBSITE_AUDIT_AI_TOPICS } from "@/types/schemas/websiteAuditVisibility";

// Prices the website audit's AI visibility part: prompts written for the site,
// saved as a paused tracker and checked once, then a brand analysis. The plan
// returned here is what websiteAuditAiStart.ts runs.

export type AiAuditPlan = {
  engines: AiEngine[];
  /** One topic per entry; null lets the model name the topic. */
  seeds: (string | null)[];
  promptCount: number;
  answerCount: number;
  grounded: boolean;
  brandAnalysis: boolean;
};

type QuoteInput = {
  include: boolean;
  host: string;
  projectId: string;
  project: {
    domain: string | null;
    locationCode: number;
    languageCode: string;
  };
  seeds: string[];
  hosted: boolean;
};

const AI_ENGINES: AiEngine[] = [
  "chatgpt",
  "google_ai_overview",
  "google_ai_mode",
];
// generateAiPrompts writes 5 prompts per topic.
const PROMPTS_PER_TOPIC = 5;
// The generator's Google keyword lookup per topic (aiPromptSuggestions.ts).
const GROUNDING_LIMIT = 50;
// Upper-bound model costs, billed as used.
const PROMPT_GENERATION_USD_ESTIMATE = 0.01;
const PROMPT_RATING_USD_ESTIMATE = 0.0005;

const skipped = (note: string) => ({
  plan: null,
  parts: [],
  aiCredits: 0,
  notes: [`AI visibility is skipped: ${note}`],
});

/** Why the AI part cannot run for this project, or null when it can. */
async function skipReason(input: QuoteInput) {
  const projectHost = input.project.domain?.toLowerCase().replace(/^www\./, "");
  if (projectHost !== input.host)
    return "answers are matched against the project's brand, so the project's website must be the audited site.";
  if (!getOpenRouterAccess((await getWorkersEnv()) ?? {}))
    return "no AI model is configured on this server.";
  if (!(await hasDataforseoAccess()))
    return "DataForSEO is not configured on this server.";
  if (await AiVisibilityRepository.getTracker(input.projectId))
    return "this project already tracks AI visibility; read Prompt Tracking.";
  return null;
}

export async function quoteAiVisibility(input: QuoteInput): Promise<{
  plan: AiAuditPlan | null;
  parts: WebsiteAuditEstimate["parts"];
  aiCredits: number;
  notes: string[];
}> {
  if (!input.include) return { plan: null, parts: [], aiCredits: 0, notes: [] };
  const reason = await skipReason(input);
  if (reason) return skipped(reason);
  const { locationCode, languageCode } = input.project;
  const dropped = aiEnginesWithoutLocation(AI_ENGINES, locationCode);
  const engines = AI_ENGINES.filter((engine) => !dropped.includes(engine));
  if (engines.length === 0)
    return skipped(`${aiEngineList(dropped)} cannot check this country.`);

  const seeds: (string | null)[] = input.seeds.length
    ? input.seeds.slice(0, WEBSITE_AUDIT_AI_TOPICS)
    : [null];
  const promptCount = seeds.length * PROMPTS_PER_TOPIC;
  const answerCount = promptCount * engines.length;
  const grounded =
    seeds[0] !== null &&
    getKeywordDataProvider(locationCode) === "labs" &&
    isLanguageServedForLocation(locationCode, languageCode);

  const answers = aiCostForAnswers(
    Array.from({ length: promptCount }, () => engines).flat(),
    input.hosted,
    "live",
  );
  const groundingUsd = grounded
    ? seeds.map((seed) =>
        dataforseoPricing.keywords.suggestions({
          keyword: seed ?? "",
          locationCode,
          languageCode,
          limit: GROUNDING_LIMIT,
        }),
      )
    : [];
  const modelUsd =
    seeds.length * PROMPT_GENERATION_USD_ESTIMATE +
    promptCount * PROMPT_RATING_USD_ESTIMATE +
    answerCount * AI_MENTION_ASSESSMENT_USD_PER_ANSWER;
  const brandAnalysisCredits =
    (seeds.length + 1) * BRAND_ANALYSIS_CREDITS_PER_CALL;

  const parts: WebsiteAuditEstimate["parts"] = [
    {
      label: `AI answers: ${promptCount} prompts × ${engines.length} engines (${aiEngineList(engines)}), checked once`,
      usd: answers.providerCostUsd,
    },
  ];
  if (grounded)
    parts.push({
      label: "Google keyword data for the prompts",
      usd: groundingUsd.reduce((sum, usd) => sum + usd, 0),
    });
  parts.push(
    {
      label:
        "AI model: writing and rating the prompts, judging answer sentiment",
      usd: modelUsd,
      billedAsUsed: true,
    },
    {
      label: input.hosted
        ? "Brand analysis (uses 1 of this month's brand analyses)"
        : "Brand analysis",
      // Brand analysis is priced in credits; shown as the provider USD that
      // bills exactly that many.
      usd:
        brandAnalysisCredits /
        (AUTUMN_SEO_DATA_CREDITS_PER_USD * SEO_DATA_COST_MARKUP),
      billedAsUsed: true,
    },
  );

  return {
    plan: {
      engines,
      seeds,
      promptCount,
      answerCount,
      grounded,
      brandAnalysis: true,
    },
    parts,
    // Each grounding lookup and the answers are charged per call, so their
    // credits are ceiled one by one, as startRun requires up front.
    aiCredits: input.hosted
      ? answers.costCredits +
        groundingUsd.reduce((sum, usd) => sum + creditsForProviderUsd(usd), 0) +
        creditsForProviderUsd(modelUsd) +
        brandAnalysisCredits
      : 0,
    notes: [
      "AI answers are checked once. The tracker is saved paused: no weekly checks run until you turn them on.",
      ...(dropped.length
        ? [
            `${aiEngineList(dropped)} cannot check this country, so ${dropped.length === 1 ? "it is" : "they are"} left out.`,
          ]
        : []),
    ],
  };
}
