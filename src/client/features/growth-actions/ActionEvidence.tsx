import { SafeExternalLink } from "@/client/components/SafeExternalLink";
import { Badge } from "@/client/components/ui/badge";
import { ACTION_LABELS } from "@/types/schemas/growthActions";
import type { ActionRow } from "./queries";
import { formatDay } from "./labels";

const LINK_CLASS =
  "inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline";

const FACTORS = [
  ["demand", "Demand"],
  ["gap", "Gap"],
  ["business", "Business value"],
  ["confidence", "Confidence"],
] as const;

/** Why an action ranks where it does. A missing factor used a neutral value. */
export function RankFactors({
  factors,
  score,
  smallSample,
}: {
  factors: ActionRow["factors"];
  score: number | null;
  smallSample: boolean;
}) {
  return (
    <div className="space-y-1 text-xs text-muted-foreground">
      <p>
        {score === null ? "Not ranked yet." : `Rank score ${score} of 100.`}
        {smallSample
          ? " Small sample: the data behind this is thin, so treat the rank as a rough guide."
          : null}
      </p>
      <ul className="flex flex-wrap gap-x-4 gap-y-0.5">
        {FACTORS.map(([key, label]) => (
          <li key={key}>
            {label}:{" "}
            {factors[key] === null
              ? "neutral value used"
              : `${Math.round(factors[key] * 100)}%`}
          </li>
        ))}
      </ul>
    </div>
  );
}

function EvidenceLink({
  projectId,
  href,
}: {
  projectId: string;
  href: string;
}) {
  // Evidence links to pages in this app are relative; anything else is external.
  if (href.startsWith(`/p/${projectId}/`)) {
    return (
      <a className={LINK_CLASS} href={href}>
        Open
      </a>
    );
  }
  return <SafeExternalLink url={href} label="Open" className={LINK_CLASS} />;
}

function dateText(item: ActionRow["evidence"][number]) {
  const observed = `Observed ${formatDay(item.observedAt)}`;
  return item.fromDate
    ? `${observed}, since ${formatDay(item.fromDate)}`
    : observed;
}

/** The facts behind an action, each with when it was observed. */
export function EvidenceList({
  projectId,
  evidence,
}: {
  projectId: string;
  evidence: ActionRow["evidence"];
}) {
  if (evidence.length === 0) {
    return <p className="text-sm text-muted-foreground">No evidence yet.</p>;
  }
  return (
    <ul className="space-y-2">
      {evidence.map((item) => (
        <li key={item.id} className="space-y-0.5 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span data-ph-mask>{item.label}</span>
            {item.valueText ? (
              <span className="font-medium" data-ph-mask>
                {item.valueText}
              </span>
            ) : null}
            {item.provenance === "estimated" ? (
              <Badge variant="outline">Estimated</Badge>
            ) : null}
            {item.provenance === "missing" ? (
              <Badge variant="outline">No data</Badge>
            ) : null}
            {item.removed ? (
              <Badge variant="warning">{ACTION_LABELS.removed}</Badge>
            ) : null}
            {item.href ? (
              <EvidenceLink projectId={projectId} href={item.href} />
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            {dateText(item)}
            {item.sampleSize === null ? "" : `, ${item.sampleSize} samples`}
            {item.engines ? `, ${item.engines}` : ""}
          </p>
        </li>
      ))}
    </ul>
  );
}
