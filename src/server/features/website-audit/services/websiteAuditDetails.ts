/**
 * The website audit's second read: per-page and per-item detail an agent can
 * fix from. Every finding carries the page, the element or file where known,
 * the measured value and a fix hint; thresholds are given once. Lab data comes
 * from the stored Lighthouse payloads, real-user data from the Chrome UX
 * Report, content ratings and missing alt text from the crawl.
 */
import { z } from "zod";
import {
  getAuditIssueGroups,
  listArticleCandidatePages,
  listAuditIssues,
  listAuditLighthouseResults,
  sumImagesMissingAlt,
} from "@/server/features/audit/repositories/auditResultsQueries";
import { jsonCodec } from "@/shared/json";
import {
  A11Y_FIXES,
  CWV_THRESHOLDS,
  imageFix,
} from "@/shared/website-audit-fixes";
import type { WebsiteAuditDetails } from "@/types/schemas/websiteAudit";
import { rateContentPages } from "./contentRating";
import { fetchFieldData } from "./cruxFieldData";
import {
  readLighthouseDetails,
  type LighthouseDetails,
} from "./lighthouseDetails";
import { rankIssues, resolveAuditRun } from "./websiteAuditDigest";

type CwvPage = NonNullable<
  WebsiteAuditDetails["coreWebVitals"]
>["pages"][number];

const EXAMPLES_PER_ISSUE = 3;
const MAX_DETAIL_CHARS = 200;
const MAX_ALT_ITEMS = 20;
// Pages whose missing-alt issue is read for image URLs (each lists up to 10).
const ALT_ISSUE_PAGES = 50;

const detailsCodec = jsonCodec(z.record(z.string(), z.unknown()));
const missingAltCodec = jsonCodec(
  z.object({ srcs: z.array(z.string()).optional() }),
);

function over(value: number | null, limit: number) {
  return value !== null && value > limit;
}

function failingMetrics(page: Omit<CwvPage, "field" | "failing">) {
  const failing: CwvPage["failing"] = [];
  if (over(page.lcpMs, CWV_THRESHOLDS.lcpMs)) failing.push("lcp");
  if (over(page.fcpMs, CWV_THRESHOLDS.fcpMs)) failing.push("fcp");
  if (over(page.tbtMs, CWV_THRESHOLDS.tbtMs)) failing.push("tbt");
  if (over(page.cls, CWV_THRESHOLDS.cls)) failing.push("cls");
  if (over(page.speedIndexMs, CWV_THRESHOLDS.speedIndexMs)) failing.push("si");
  return failing;
}

async function readCoreWebVitals(
  startUrl: string,
  lighthouse: LighthouseDetails,
): Promise<WebsiteAuditDetails["coreWebVitals"]> {
  const field = await fetchFieldData({
    origin: new URL(startUrl).origin,
    urls: lighthouse.pages.map((page) => page.url),
  });
  if (lighthouse.pages.length === 0 && !field.origin) return null;
  return {
    pagesTested: lighthouse.pagesChecked,
    fieldDataConfigured: field.configured,
    thresholds: CWV_THRESHOLDS,
    origin: field.origin,
    pages: lighthouse.pages.map((page) => ({
      ...page,
      failing: failingMetrics(page),
      field: field.byUrl.get(page.url)?.[page.strategy] ?? null,
    })),
  };
}

/** An issue's stored details as one line, e.g. `targetUrl: … · targetStatus: 404`. */
function formatDetail(detailsJson: string | null): string | null {
  if (!detailsJson) return null;
  const details = detailsCodec.safeParse(detailsJson);
  if (!details.success) return null;
  const text = Object.entries(details.data)
    .filter(([, value]) => value !== null && value !== undefined)
    .map(
      ([key, value]) =>
        `${key}: ${Array.isArray(value) ? value.join(" → ") : String(value)}`,
    )
    .join(" · ");
  return text ? text.slice(0, MAX_DETAIL_CHARS) : null;
}

async function readIssueExamples(
  siteAuditId: string,
): Promise<WebsiteAuditDetails["issueExamples"]> {
  const groups = await getAuditIssueGroups(siteAuditId);
  // A type stored under two severities shows up twice before ranking.
  const types = [...new Set(rankIssues(groups).map((issue) => issue.type))];
  return Promise.all(
    types.map(async (type) => {
      const rows = await listAuditIssues(siteAuditId, {
        issueType: type,
        page: 1,
        pageSize: EXAMPLES_PER_ISSUE,
      });
      return {
        type,
        examplePages: rows.map((row) => ({
          pageUrl: row.pageUrl,
          detail: formatDetail(row.detailsJson),
        })),
      };
    }),
  );
}

async function readImagesWithoutAlt(
  siteAuditId: string,
): Promise<
  NonNullable<WebsiteAuditDetails["accessibility"]>["imagesWithoutAlt"]
> {
  const [count, rows] = await Promise.all([
    sumImagesMissingAlt(siteAuditId),
    listAuditIssues(siteAuditId, {
      issueType: "images-missing-alt",
      page: 1,
      pageSize: ALT_ISSUE_PAGES,
    }),
  ]);
  // Audits from before image URLs were stored have counts but no srcs.
  const items = rows.flatMap((row) => {
    const details = missingAltCodec.safeParse(row.detailsJson ?? "");
    const srcs = details.success ? (details.data.srcs ?? []) : [];
    return srcs.map((src) => ({
      pageUrl: row.pageUrl,
      src,
      fix: A11Y_FIXES.imageAlt,
    }));
  });
  return { count, items: items.slice(0, MAX_ALT_ITEMS) };
}

function withAccessibilityFixes(
  accessibility: LighthouseDetails["accessibility"],
  imagesWithoutAlt: NonNullable<
    WebsiteAuditDetails["accessibility"]
  >["imagesWithoutAlt"],
): NonNullable<WebsiteAuditDetails["accessibility"]> {
  // No Lighthouse payload: pagesChecked 0 says the lists were not checked.
  const contrast = accessibility?.contrast ?? { count: 0, items: [] };
  const unnamed = accessibility?.unnamedControls ?? { count: 0, items: [] };
  return {
    pagesChecked: accessibility?.pagesChecked ?? 0,
    contrast: {
      count: contrast.count,
      items: contrast.items.map((item) => ({
        ...item,
        fix: A11Y_FIXES.contrast,
      })),
    },
    imagesWithoutAlt,
    unnamedControls: {
      count: unnamed.count,
      items: unnamed.items.map((item) => ({
        ...item,
        fix: A11Y_FIXES[item.kind],
      })),
    },
  };
}

/**
 * Reads the details of a website audit. While the crawl or the readiness
 * check runs it returns only progress and reads no payloads. Each id defaults
 * to the project's latest run.
 */
export async function getDigestDetails(input: {
  projectId: string;
  organizationId: string;
  siteAuditId?: string;
  readinessAuditId?: string;
}): Promise<WebsiteAuditDetails> {
  const run = await resolveAuditRun(input);
  const { siteAuditId, url } = run.base;
  if (run.running) {
    return {
      ...run.base,
      state: "running",
      progress: run.progress,
      coreWebVitals: null,
      images: null,
      contentPages: null,
      accessibility: null,
      issueExamples: [],
    };
  }

  const [lighthouse, candidates, imagesWithoutAlt, issueExamples] =
    await Promise.all([
      listAuditLighthouseResults(siteAuditId).then(readLighthouseDetails),
      listArticleCandidatePages(siteAuditId),
      readImagesWithoutAlt(siteAuditId),
      readIssueExamples(siteAuditId),
    ]);
  const { images } = lighthouse;
  return {
    ...run.base,
    state: "ready",
    progress: null,
    coreWebVitals: await readCoreWebVitals(url, lighthouse),
    images: images && {
      ...images,
      items: images.items.map((image) => ({
        ...image,
        fix: imageFix(image.check),
      })),
    },
    contentPages: candidates.length > 0 ? rateContentPages(candidates) : null,
    accessibility: withAccessibilityFixes(
      lighthouse.accessibility,
      imagesWithoutAlt,
    ),
    issueExamples,
  };
}
