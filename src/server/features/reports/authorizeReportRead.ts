import { env } from "cloudflare:workers";
import { usesBetterAuth } from "@/lib/auth-mode";
import { resolveUserContextFromHeaders } from "@/middleware/ensure-user/resolve";
import { ProjectRepository } from "@/server/features/projects/repositories/ProjectRepository";
import { ReportRepository } from "@/server/features/reports/repositories/ReportRepository";
import { asAppError } from "@/server/lib/errors";
import { textResponse } from "@/shared/report-sandbox";

// The member read check both raw report routes share: the document viewer
// (/r/<id>) and the Markdown download (/r/<id>.md). Raw-Response routes, so no
// `_authenticated` guard runs — this is their auth.

// One body for "no such report" and "another organization's report", so report
// ids cannot be probed for existence. An archived project of the reader's own
// organization gets its own message: the reader is already a member, so naming
// it leaks nothing and "does not exist" would send them hunting.
export const NOT_FOUND_BODY =
  "This report does not exist or you do not have access to it.";

export const reportNotFound = () => textResponse(NOT_FOUND_BODY, 404);

/**
 * The report's project once the reader may read it, or the Response to answer
 * with instead. Authorizes before any document column is read, so an
 * unauthorized request never pulls a document onto the worker's heap.
 */
export async function authorizeReportRead(
  reportId: string,
  request: Request,
): Promise<{ projectId: string } | Response> {
  let context;
  try {
    context = await resolveUserContextFromHeaders(request.headers);
  } catch (error) {
    // Only a missing session is answered here, and only where the app has
    // its own sign-in page. A config or session-store failure must not
    // masquerade as "you are logged out", and the delegated self-hosted modes
    // have no sign-in page to complete.
    if (asAppError(error)?.code !== "UNAUTHENTICATED") throw error;
    if (!usesBetterAuth(env.AUTH_MODE)) {
      return textResponse("Sign in to read this report.", 401);
    }
    // The most likely real entry: someone opening a report link in a browser
    // whose session expired. Back to the path they asked for, so a download
    // link resumes as a download.
    const target = new URL(request.url).pathname;
    return new Response(null, {
      status: 302,
      headers: {
        Location: `/sign-in?redirect=${encodeURIComponent(target)}`,
        "Cache-Control": "private, no-store",
      },
    });
  }

  // Reads go through the repository rather than ReportService: the service's
  // job is the save-time caps and refusal copy, and the only policy on a read
  // is the authorization here.
  const projectId = await ReportRepository.getReportProjectId(reportId);
  if (!projectId) return reportNotFound();

  // The canonical project-access check — org ownership plus "not archived" —
  // the same one ensureUserMiddleware uses for server functions. Org ids are
  // never compared by hand.
  const project = await ProjectRepository.getProjectForOrganization(
    projectId,
    context.organizationId,
  );
  if (!project) {
    const archived = await ProjectRepository.getArchivedProjectForOrganization(
      projectId,
      context.organizationId,
    );
    if (!archived) return reportNotFound();
    return textResponse(
      `This project is archived, so its reports are hidden. Restore ${archived.name} to read them.`,
      404,
    );
  }
  return { projectId };
}
