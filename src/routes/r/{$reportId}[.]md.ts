import { createFileRoute } from "@tanstack/react-router";
import {
  authorizeReportRead,
  reportNotFound,
} from "@/server/features/reports/authorizeReportRead";
import { ReportRepository } from "@/server/features/reports/repositories/ReportRepository";

// The Markdown download: the source a report was saved from, as an attachment.
// Same member check and same 404 as the viewer at /r/<id>; a report saved as
// HTML has no source and answers that 404 too. `{$reportId}` is the suffix
// param syntax — a bare `$reportId.md` would name the param "reportId.md".

// A filename from the title. Diacritics are folded rather than dropped, so a
// Polish title keeps its words (ł is the one letter NFKD leaves whole); the
// fallback covers a title with no letters.
const fileSlug = (title: string) =>
  title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replaceAll("ł", "l")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "report";

async function handleReportMarkdownRequest(
  reportId: string,
  request: Request,
): Promise<Response> {
  const access = await authorizeReportRead(reportId, request);
  if (access instanceof Response) return access;

  const report = await ReportRepository.getReportMarkdown(
    access.projectId,
    reportId,
  );
  if (!report) return reportNotFound();

  return new Response(report.markdown, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileSlug(report.title)}.md"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

// Handler only, like /r/$reportId: no component, so cloudflare:workers stays
// out of the client bundle.
export const Route = createFileRoute("/r/{$reportId}.md")({
  server: {
    handlers: {
      GET: ({ params, request }) =>
        handleReportMarkdownRequest(params.reportId, request),
    },
  },
});

export { handleReportMarkdownRequest };
