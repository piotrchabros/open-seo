import type { AiEngine } from "@/shared/ai-visibility";
import type { WebsiteAuditStartResult } from "@/types/schemas/websiteAudit";

// Result shapes of the website audit's AI visibility part: what the start
// tool reports and what the visibility read returns from storage. Plain types:
// the services build them from their own queries, so there is no trust
// boundary to validate.

export const WEBSITE_AUDIT_KEYWORD_KINDS = [
  "ranked",
  // The rest of the fetched ranked keywords, read for cannibalization only.
  "ranked_more",
  "ai_overview",
  "opportunity",
] as const;

/** Topics generated for the audit's AI prompts (5 prompts each). */
export const WEBSITE_AUDIT_AI_TOPICS = 2;

export type WebsiteAuditAiStart = {
  status: "started" | "skipped" | "failed";
  /** Why the part was skipped or failed. */
  note: string | null;
  trackerId: string | null;
  runId: string | null;
  engines: AiEngine[];
  prompts: string[];
  brandAnalysisPlanned: boolean;
};

export type WebsiteAuditVisibility = {
  websiteAuditId: string | null;
  state: "running" | "ready";
  progress: string | null;
  /** Read back from storage; null when the crawl has no website audit record. */
  organic: Omit<WebsiteAuditStartResult["visibility"], "aiVisibility"> | null;
  aiVisibility: {
    runId: string;
    status: "queued" | "running" | "completed" | "failed";
    checkedAt: string;
    engines: AiEngine[];
    promptCount: number;
    coverage: {
      expected: number;
      completed: number;
      failed: number;
      noAnswer: number;
    };
    brands: {
      name: string;
      domain: string;
      own: boolean;
      answers: number;
      mentions: number;
      citations: number;
      avgPosition: number | null;
    }[];
    perEngine: {
      engine: AiEngine;
      answers: number;
      ownMentions: number;
      ownCitations: number;
    }[];
    /** At most 10. */
    prompts: {
      promptId: string;
      text: string;
      topic: string;
      engines: {
        engine: AiEngine;
        status: string;
        ownMentioned: boolean;
        ownCited: boolean;
        position: number | null;
        competitorsMentioned: string[];
      }[];
    }[];
    /** At most 10. */
    topSources: {
      domain: string;
      ownership: "own" | "competitor" | "other";
      answers: number;
    }[];
    /** /p/<id>/ai-visibility */
    appPath: string;
  } | null;
  aiVisibilityNote: string | null;
  promptIntelligence: {
    rated: number;
    awaiting: number;
    health: {
      healthy: number;
      average: number;
      weak: number;
      topFactor: string | null;
    };
    leastCoveredStage: string | null;
    /** At most 10. */
    prompts: {
      text: string;
      priority: number | null;
      funnelStage: string | null;
      health: string | null;
      healthFactor: string | null;
      visibility: number | null;
    }[];
  } | null;
  promptIntelligenceNote: string | null;
  brandAnalysis: {
    runId: string;
    windowStart: string;
    windowEnd: string;
    brandMentioned: boolean;
    /** At most 8. */
    topics: {
      topic: string;
      leaderName: string;
      gapPct: number;
      severity: string | null;
      whyLeaderWins: string | null;
      whyWeMiss: string | null;
    }[];
    /** At most 5. */
    statements: {
      statement: string;
      /** Label of the project fact the statement contradicts. */
      conflictsWith: string;
      explanation: string;
    }[];
  } | null;
  brandAnalysisNote: string | null;
};

export type WebsiteAuditListLink = {
  siteAuditId: string;
  websiteAuditId: string;
};
