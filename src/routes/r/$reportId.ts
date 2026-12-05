import { createFileRoute } from "@tanstack/react-router";
import {
  authorizeReportRead,
  NOT_FOUND_BODY,
  reportNotFound,
} from "@/server/features/reports/authorizeReportRead";
import { ReportRepository } from "@/server/features/reports/repositories/ReportRepository";
import { createReportMapGrants } from "@/server/features/reports/reportMapGrant";
import { reportDocumentResponse } from "@/shared/report-sandbox";

// The report viewer: the stored document, served byte for byte from the app's
// own origin and locked down by REPORT_CSP. A raw-Response route, so no React
// and no `_authenticated` guard runs — authorizeReportRead is its auth.

async function handleReportRequest(
  reportId: string,
  request: Request,
): Promise<Response> {
  const access = await authorizeReportRead(reportId, request);
  if (access instanceof Response) return access;

  const html = await ReportRepository.getReportHtml(access.projectId, reportId);
  if (html === null) return reportNotFound();

  // Print mode. "Export" in the app opens `/r/<id>?print=1`, and the appended
  // script is the only thing that makes that a one-click path: the tab opens
  // the browser's print dialog itself.
  const print = new URL(request.url).searchParams.get("print") === "1";

  return reportDocumentResponse(html, {
    print,
    cacheControl: "private, no-store",
    mapGrants: await createReportMapGrants(html),
  });
}

// Handler only, and no `component` on purpose: a component would pull this file
// (and `cloudflare:workers` with it) into the client bundle. That leaves
// `/r/$reportId` matchable but componentless in the client route tree, so
// anything navigating to it client-side must hard-navigate — see
// isDocumentRoute in src/lib/auth-redirect.ts.
export const Route = createFileRoute("/r/$reportId")({
  server: {
    handlers: {
      GET: ({ params, request }) =>
        handleReportRequest(params.reportId, request),
    },
  },
});

export { handleReportRequest, NOT_FOUND_BODY };
