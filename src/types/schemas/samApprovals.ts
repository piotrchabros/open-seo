import { z } from "zod";

/**
 * The AI Agent's tools that run only after the user approves them: they write
 * an action, start or schedule paid work, or are visible outside the project
 * (FR-116, FR-205).
 */
export const SAM_APPROVAL_TOOLS = [
  "create_action",
  "update_action",
  "run_action_step",
  "run_growth_analysis",
  "run_site_audit",
  "run_ai_visibility_check",
  "set_ai_visibility_schedule",
  "save_ai_visibility_tracker",
  "complete_ai_research_setup",
  "research_ai_visibility_prompts",
  "run_rank_tracker",
  "add_rank_tracking_keywords",
  "create_rank_tracker",
  "run_brand_analysis",
  "run_ai_readiness_audit",
  "check_schema_markup",
  "mark_schema_deployed",
  "dismiss_schema_recommendation",
  "load_source_domain_metrics",
  "create_recommendation_from_gap",
  "suggest_article_titles",
  "start_website_audit",
  "save_report",
  "send_report_to_crm",
  "update_monitoring_incident",
  "create_action_from_incident",
] as const;

export const samToolApprovalSchema = z.object({
  projectId: z.string().min(1),
  toolName: z.enum(SAM_APPROVAL_TOOLS),
  input: z.record(z.string(), z.unknown()),
});

export type SamApprovalTool = (typeof SAM_APPROVAL_TOOLS)[number];

/** What the approval card shows. Computed by the server, never by the model. */
export type SamToolApproval = {
  /** One sentence: what happens when the user approves. */
  effect: string;
  /** The affected titles, URLs, keywords or prompts. */
  items: string[];
  /** Raw provider USD. 0 is free; null means no estimate, see costNote. */
  costUsd: number | null;
  /** Hosted only. */
  costCredits: number | null;
  /** What the figure leaves out, or how the work is billed without one. */
  costNote: string | null;
  /** Why this cannot be approved now. */
  blocked: string | null;
};
