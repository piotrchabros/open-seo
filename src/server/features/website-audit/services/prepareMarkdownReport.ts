import { parseReportFrontMatter } from "@/server/features/reports/services/markdownReport";
import { AppError } from "@/server/lib/errors";
import { checkAuditReport, findReportImageNames } from "./auditReportMarkdown";
import {
  readReportImages,
  reportImagesPrefix,
  type ReportImage,
} from "./reportImages";

/**
 * Refuses a website audit report a reader would catch out (see
 * checkAuditReport) and loads the audit's pictures the Markdown shows.
 */
export async function prepareMarkdownReport(input: {
  projectId: string;
  markdown: string;
  siteAuditId: string | null;
}): Promise<ReportImage[]> {
  const meta = parseReportFrontMatter(input.markdown);
  if (meta?.openseo_report === "website-audit") {
    const problems = checkAuditReport(input.markdown, meta);
    if (problems.length > 0)
      throw new AppError(
        "VALIDATION_ERROR",
        `The report was not saved. Fix and save again:\n- ${problems.join("\n- ")}`,
      );
  }
  const names = findReportImageNames(input.markdown);
  if (names.length === 0) return [];
  if (!input.siteAuditId)
    throw new AppError(
      "VALIDATION_ERROR",
      "The report shows pictures (images/…), which exist only for a website audit: pass its websiteAuditId, or leave the pictures out.",
    );
  const images = await readReportImages(
    reportImagesPrefix(input.projectId, input.siteAuditId),
    names,
  );
  const missing = names.filter(
    (name) => !images.some((image) => image.name === name),
  );
  if (missing.length > 0)
    throw new AppError(
      "VALIDATION_ERROR",
      `This audit has no pictures named ${missing.map((name) => `images/${name}`).join(", ")}. Use the image paths get_website_audit part "details" returns, or leave them out.`,
    );
  return images;
}
