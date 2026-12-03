import type { ColumnDef } from "@tanstack/react-table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import type { ContentLibraryRow, ContentScore } from "@/types/schemas/content";
import { SCORE_LABELS } from "./libraryLabels";

const ALL = "all";
const NEEDS_WORK = "needs_work";

const SCORE_ITEMS = [
  { value: ALL, label: "Any score" },
  { value: NEEDS_WORK, label: "Needs work" },
];

const SCORE_DOT: Record<ContentScore, string> = {
  green: "bg-green-600",
  orange: "bg-amber-600",
  red: "bg-red-600",
};

export const matchesScoreFilter = (row: ContentLibraryRow, filter: string) =>
  filter === ALL ||
  [row.seoScore, row.readabilityScore].some(
    (score) => score === "orange" || score === "red",
  );

function ScoreDot({
  name,
  score,
}: {
  name: string;
  score: ContentScore | null;
}) {
  const label = `${name}: ${score ? SCORE_LABELS[score] : "Not checked"}`;
  return (
    <span
      role="img"
      title={label}
      aria-label={label}
      className={`inline-block size-2 rounded-full ${score ? SCORE_DOT[score] : "bg-muted-foreground/30"}`}
    />
  );
}

function ScoreDots({ row }: { row: ContentLibraryRow }) {
  return (
    <div className="flex items-center gap-1.5">
      <ScoreDot name="SEO" score={row.seoScore} />
      <ScoreDot name="Readability" score={row.readabilityScore} />
    </div>
  );
}

export function ScoreFilter({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Select
      items={SCORE_ITEMS}
      value={value}
      onValueChange={(next) => next && onChange(next)}
    >
      <SelectTrigger size="sm" aria-label="Filter by score">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {SCORE_ITEMS.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export const scoresColumn: ColumnDef<ContentLibraryRow> = {
  id: "scores",
  header: "Scores",
  enableSorting: false,
  cell: ({ row }) => <ScoreDots row={row.original} />,
};
