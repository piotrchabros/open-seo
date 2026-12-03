import { exportRows } from "@/client/lib/exportRows";
import type { ContentLibraryRow } from "@/types/schemas/content";
import { INDEX_LABELS, SCORE_LABELS, STATUS_LABELS } from "./libraryLabels";

export function exportLibraryCsv(rows: ContentLibraryRow[]) {
  return exportRows({
    format: "csv",
    feature: "content-library",
    filename: "content-library",
    headers: [
      "Name",
      "Related prompt",
      "Status",
      "SEO score",
      "Readability score",
      "Author",
      "Publication URL",
      "Published",
      "Indexing",
      "Citations",
    ],
    rows: rows.map((row) => [
      row.title,
      row.prompt,
      STATUS_LABELS[row.status],
      row.seoScore ? SCORE_LABELS[row.seoScore] : null,
      row.readabilityScore ? SCORE_LABELS[row.readabilityScore] : null,
      row.authorName,
      row.publicationUrl,
      row.publishedAt,
      row.indexState ? INDEX_LABELS[row.indexState] : null,
      row.citations,
    ]),
  });
}
