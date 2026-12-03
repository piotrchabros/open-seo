import { Badge } from "@/client/components/ui/badge";
import type { ContentLibraryRow } from "@/types/schemas/content";
import { isLive, STATUS_LABELS } from "./libraryLabels";

export function StatusCell({ row }: { row: ContentLibraryRow }) {
  if (row.generationStatus === "failed") {
    return <Badge variant="destructive">Generation failed</Badge>;
  }
  if (row.generationStatus) {
    return <Badge variant="info">Generating…</Badge>;
  }
  return (
    <Badge variant={isLive(row) ? "success" : "secondary"}>
      {STATUS_LABELS[row.status]}
    </Badge>
  );
}
