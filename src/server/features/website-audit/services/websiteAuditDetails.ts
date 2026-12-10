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
import { REPORT_IMAGE_DIR } from "./auditReportMarkdown";
import {
  ensureReportImages,
  reportImagesPrefix,
  type ReportImageJob,
} from "./reportImages";
import { rankIssues, resolveAuditRun } from "./websiteAuditDigest";

type CwvPage = NonNullable<
  WebsiteAuditDetails["coreWebVitals"]
>["pages"][number];

const EXAMPLES_PER_ISSUE = 3;
const MAX_DETAIL_CHARS = 200;
const MAX_ALT_ITEMS = 20;
// Pictures per list, so a report's pictures stay near 200 KB in all.
const CONTRAST_PICTURES = 8;
const IMAGE_PICTURES = 10;
const ALT_PICTURES = 10;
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
  if (
    lighthouse.pages.length === 0 &&
    lighthouse.failedRuns.length === 0 &&
    !field.origin
  )
    return null;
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
    failedRuns: lighthouse.failedRuns,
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
  const [missing, rows] = await Promise.all([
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
      image: null,
    }));
  });
  return {
    count: missing.images,
    pages: missing.pages,
    items: items.slice(0, MAX_ALT_ITEMS),
  };
}

type ContrastSource = NonNullable<
  LighthouseDetails["accessibility"]
>["contrast"]["items"][number];

const contrastKey = (item: ContrastSource) =>
  `${item.pageUrl}\n${item.selector ?? item.element}`;

async function shortHash(value: string) {
  const digest = await crypto.subtle.digest(
    "SHA-1",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest).slice(0, 5), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

type Pictures = {
  contrast: (item: ContrastSource) => string | null;
  thumbnail: (src: string) => string | null;
};

/**
 * Names and makes the report's pictures for the first rows of each list. A
 * name hashes what the picture shows, so it stays the same however the rows
 * are ordered on a later read.
 */
async function readPictures(
  projectId: string,
  siteAuditId: string,
  lighthouse: LighthouseDetails,
  imagesWithoutAlt: { items: { src: string }[] },
): Promise<Pictures> {
  const contrast = (lighthouse.accessibility?.contrast.items ?? [])
    .filter((item) => item.crop)
    .slice(0, CONTRAST_PICTURES);
  const srcs = [
    ...new Set([
      ...(lighthouse.images?.items ?? [])
        .slice(0, IMAGE_PICTURES)
        .map((image) => image.url),
      ...imagesWithoutAlt.items.slice(0, ALT_PICTURES).map((item) => item.src),
    ]),
  ];
  const contrastNames = new Map<string, string>();
  const thumbnailNames = new Map<string, string>();
  const jobs: ReportImageJob[] = [];
  for (const item of contrast) {
    const name = `kontrast-${await shortHash(contrastKey(item))}.webp`;
    contrastNames.set(contrastKey(item), name);
    if (item.crop) jobs.push({ name, crop: item.crop });
  }
  for (const src of srcs) {
    const name = `obraz-${await shortHash(src)}.webp`;
    thumbnailNames.set(src, name);
    jobs.push({ name, src });
  }
  const ready = await ensureReportImages(
    reportImagesPrefix(projectId, siteAuditId),
    jobs,
  );
  const path = (name: string | undefined) =>
    name && ready.has(name) ? `${REPORT_IMAGE_DIR}${name}` : null;
  return {
    contrast: (item) => path(contrastNames.get(contrastKey(item))),
    thumbnail: (src) => path(thumbnailNames.get(src)),
  };
}

function withAccessibilityFixes(
  accessibility: LighthouseDetails["accessibility"],
  imagesWithoutAlt: NonNullable<
    WebsiteAuditDetails["accessibility"]
  >["imagesWithoutAlt"],
  pictures: Pictures,
): NonNullable<WebsiteAuditDetails["accessibility"]> {
  // No Lighthouse payload: pagesChecked 0 says the lists were not checked.
  const contrast = accessibility?.contrast ?? { count: 0, items: [] };
  const unnamed = accessibility?.unnamedControls ?? { count: 0, items: [] };
  return {
    pagesChecked: accessibility?.pagesChecked ?? 0,
    contrast: {
      count: contrast.count,
      items: contrast.items.map((item) => {
        const { crop: _crop, ...shown } = item;
        return {
          ...shown,
          fix: A11Y_FIXES.contrast,
          image: pictures.contrast(item),
        };
      }),
    },
    imagesWithoutAlt: {
      ...imagesWithoutAlt,
      items: imagesWithoutAlt.items.map((item) => ({
        ...item,
        image: pictures.thumbnail(item.src),
      })),
    },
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
  const pictures = await readPictures(
    input.projectId,
    siteAuditId,
    lighthouse,
    imagesWithoutAlt,
  );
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
        image: pictures.thumbnail(image.url),
      })),
    },
    contentPages: candidates.length > 0 ? rateContentPages(candidates) : null,
    accessibility: withAccessibilityFixes(
      lighthouse.accessibility,
      imagesWithoutAlt,
      pictures,
    ),
    issueExamples,
  };
}
