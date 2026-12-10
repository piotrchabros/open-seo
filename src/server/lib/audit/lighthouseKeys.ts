// Where one Lighthouse check of a site audit is kept in R2. Everything sits
// under the audit's prefix, so deleting the audit deletes it.

export function lighthousePayloadKey(input: {
  projectId: string;
  auditId: string;
  pageId: string;
  strategy: "mobile" | "desktop";
}) {
  return `site-audit/${input.projectId}/${input.auditId}/${input.pageId}-${input.strategy}.json`;
}

/**
 * The check's full-page screenshot, next to its payload. Only checks that
 * found contrast errors keep one: the report crops the failing elements out
 * of it.
 */
export function lighthouseScreenshotKey(payloadKey: string) {
  return payloadKey.replace(/\.json$/, "-screenshot");
}
