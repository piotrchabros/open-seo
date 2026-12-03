import { MEASUREMENT_REASON_LABELS, formatDay } from "./labels";
import type { ImpactRow } from "./queries";

type Checkpoint = ImpactRow["checkpoints"][number];

function formatValue(
  row: ImpactRow,
  value: number | null,
  sample: number | null,
) {
  if (value === null) {
    if (row.metric === "rank_position" && sample) return "not found";
    if (row.metric?.startsWith("gsc_") && sample === 0) return "no impressions";
    return "no data";
  }
  const text = value.toLocaleString(undefined, { maximumFractionDigits: 1 });
  return row.metric?.startsWith("ai_") ? `${text}%` : text;
}

function formatChange(row: ImpactRow, change: number) {
  if (change === 0) return "No change";
  const text = Math.abs(change).toLocaleString(undefined, {
    maximumFractionDigits: 1,
  });
  const unit = row.metric?.startsWith("ai_") ? " points" : "";
  return `Change ${change > 0 ? "+" : "-"}${text}${unit}`;
}

function Sample({ value }: { value: number | null }) {
  return value === null ? null : (
    <span className="text-muted-foreground"> (n={value.toLocaleString()})</span>
  );
}

/** Before, after and change for one checkpoint, stacked to fit a narrow cell. */
export function CheckpointCell({
  row,
  checkpoint,
}: {
  row: ImpactRow;
  checkpoint: Checkpoint;
}) {
  const { status, reason, change } = checkpoint;
  return (
    <div className="space-y-0.5 text-xs tabular-nums">
      <div>
        Before{" "}
        {formatValue(row, checkpoint.beforeValue, checkpoint.beforeSample)}
        <Sample value={checkpoint.beforeSample} />
      </div>
      {status === "pending" ? (
        <div className="text-muted-foreground">
          Due {formatDay(checkpoint.dueAt)}
        </div>
      ) : null}
      {status === "compared" || checkpoint.afterSample !== null ? (
        <div>
          After{" "}
          {formatValue(row, checkpoint.afterValue, checkpoint.afterSample)}
          <Sample value={checkpoint.afterSample} />
        </div>
      ) : null}
      {change !== null ? (
        <div className="font-medium">{formatChange(row, change)}</div>
      ) : null}
      {status === "not_enough_data" ? <div>Not enough data</div> : null}
      {reason ? (
        <div className="text-muted-foreground">
          {MEASUREMENT_REASON_LABELS[reason]}
        </div>
      ) : null}
    </div>
  );
}
