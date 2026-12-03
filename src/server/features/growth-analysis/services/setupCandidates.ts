// What an empty project can connect or run first.
import type { ActionCandidate } from "@/server/features/growth-actions/types";
import { actionKeySetup } from "@/shared/action-keys";
import { ANALYSIS_SOURCE_INFO } from "@/shared/growth-analysis-sources";
import { signalCandidate, type Collected } from "./signalCandidate";

const SETUPS = [
  {
    source: "search_console",
    title: "Connect Google Search Console",
    steps:
      "1. Open Integrations in the project settings.\n2. Connect the Google account that can read the site.\n3. Choose the Search Console property.\n4. Run the growth analysis again.",
    page: "settings/integrations",
  },
  {
    source: "analytics",
    title: "Connect Google Analytics",
    steps:
      "1. Open Integrations in the project settings.\n2. Connect the Google account that can read the site.\n3. Choose the Google Analytics property.\n4. Run the growth analysis again.",
    page: "settings/integrations",
  },
  {
    source: "audit",
    title: "Run a site audit",
    steps:
      "1. Open Site Audit and start an audit of your site.\n2. Wait until it is completed.\n3. Run the growth analysis again.",
    page: "audit",
  },
  {
    source: "ai_visibility",
    title: "Track prompts in AI visibility",
    steps:
      "1. Open AI visibility and add the prompts your customers ask.\n2. Run a check.\n3. Run the growth analysis again.",
    page: "ai-visibility",
  },
] as const;

/**
 * The setup signals that are open now: for a project without any used source,
 * and later for the open signals it already has. `storedSetupKeys` are the
 * `signal:setup:*` source keys whose stored state is open.
 *
 * This only reports. `proposeActions` sets a stored open `signal:setup:*`
 * source that is not returned here to `resolved`: its source is connected.
 */
export function setupCandidates(
  projectId: string,
  collected: Collected[],
  storedSetupKeys: Set<string>,
): ActionCandidate[] {
  const statusOf = new Map(
    collected.map(({ input }) => [input.source, input.status]),
  );
  const emptyProject = !collected.some(({ input }) => input.status === "used");
  // The absence is observed now. A setup that was resolved and lost again is news.
  const seenAt = new Date().toISOString();
  return SETUPS.flatMap(({ source, title, steps, page }) => {
    const sourceKey = `signal:setup:${source}` as const;
    const status = statusOf.get(source);
    const stored = storedSetupKeys.has(sourceKey);
    // A failed read proves neither a connection nor its absence.
    const open =
      status === "missing"
        ? emptyProject || stored
        : stored && (status === undefined || status === "failed");
    if (!open) return [];
    const { label, adds } = ANALYSIS_SOURCE_INFO[source];
    return signalCandidate({
      sourceKey,
      seenAt,
      label: title,
      action: {
        dedupeKey: actionKeySetup(source),
        type: "other",
        theme: "Data sources",
        title,
        reason: `The growth analysis has no data from ${label}. It would add: ${adds}`,
        steps,
        effort: "small",
        factors: { demand: null, gap: null, business: null },
        smallSample: false,
        targets: [],
      },
      evidence: [
        {
          evidenceKey: "page",
          kind: "link",
          label: `${label} setup`,
          valueText: adds,
          provenance: "missing",
          fromDate: null,
          observedAt: seenAt,
          sampleSize: null,
          engines: null,
          href: `/p/${projectId}/${page}`,
        },
      ],
    });
  });
}
