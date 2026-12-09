/**
 * Reads the stored Lighthouse payloads of a site audit (at most 20: 10 sampled
 * pages, mobile + desktop) into per-page lab metrics, heavy images and
 * accessibility lists. Callers pass rows only after the audit was scoped to
 * the project. Items keep the check and CSS selector they came from, so the
 * report can say which file or element to fix.
 */
import { sortBy } from "remeda";
import { z } from "zod";
import type { listAuditLighthouseResults } from "@/server/features/audit/repositories/auditResultsQueries";
import { readStoredLighthousePayload } from "@/server/lib/lighthousePayload";
import type { StoredLighthousePayload } from "@/server/lib/lighthouseStoredPayload";
import { getJsonFromR2 } from "@/server/lib/r2";
import { jsonCodec } from "@/shared/json";
import type { WebsiteAuditDetails } from "@/types/schemas/websiteAudit";

type LighthouseRow = Awaited<
  ReturnType<typeof listAuditLighthouseResults>
>[number];

type Details = NonNullable<WebsiteAuditDetails["coreWebVitals"]>;
type Accessibility = NonNullable<WebsiteAuditDetails["accessibility"]>;

type LighthousePage = Omit<Details["pages"][number], "field" | "failing">;
type LighthouseImage = Omit<
  NonNullable<WebsiteAuditDetails["images"]>["items"][number],
  "fix"
>;
type ContrastItem = Omit<Accessibility["contrast"]["items"][number], "fix">;
type UnnamedControlItem = Omit<
  Accessibility["unnamedControls"]["items"][number],
  "fix"
>;
type ImageCheck = LighthouseImage["check"];

const IMAGE_CHECKS: readonly ImageCheck[] = [
  "uses-optimized-images",
  "modern-image-formats",
  "uses-responsive-images",
  "offscreen-images",
  "image-delivery-insight",
];

/** Raw Lighthouse facts; the details read adds thresholds and fix hints. */
export type LighthouseDetails = {
  pages: LighthousePage[];
  /** Distinct pages whose payload was read. */
  pagesChecked: number;
  images: {
    pagesChecked: number;
    imagesWithSavings: number;
    totalSavingsKb: number;
    items: LighthouseImage[];
  } | null;
  accessibility: {
    pagesChecked: number;
    contrast: { count: number; items: ContrastItem[] };
    unnamedControls: { count: number; items: UnnamedControlItem[] };
  } | null;
};

const MAX_IMAGES = 15;
const MAX_CONTRAST = 15;
const MAX_UNNAMED = 10;
const MAX_ELEMENT_CHARS = 120;
const CONTRAST_CHECK = "color-contrast";
const UNNAMED_CHECKS: Record<string, "link" | "button"> = {
  "link-name": "link",
  "button-name": "button",
};

// Items are stored as compact JSON strings; the fields below are the ones
// Lighthouse sets on image savings rows and on accessibility node rows.
const imageItemCodec = jsonCodec(
  z.object({
    url: z.string(),
    totalBytes: z.number().optional(),
    wastedBytes: z.number(),
  }),
);
const nodeItemCodec = jsonCodec(
  z.object({
    node: z.object({
      snippet: z.string().optional(),
      nodeLabel: z.string().optional(),
      selector: z.string().optional(),
      explanation: z.string().optional(),
    }),
  }),
);

type NodeItem = z.infer<typeof nodeItemCodec>["node"];

type ReadPayload = {
  row: LighthouseRow;
  pageUrl: string;
  payload: StoredLighthousePayload;
};

async function readPayload(row: LighthouseRow): Promise<ReadPayload | null> {
  if (row.errorMessage || !row.r2Key) return null;
  try {
    const { storedPayload } = readStoredLighthousePayload(
      await getJsonFromR2(row.r2Key),
    );
    if (!storedPayload) return null;
    return {
      row,
      pageUrl: row.pageUrl ?? storedPayload.metadata.requestedUrl,
      payload: storedPayload,
    };
  } catch (error) {
    console.warn("[website-audit] skipped a Lighthouse payload", row.id, error);
    return null;
  }
}

function roundMs(value: number | null): number | null {
  return value === null ? null : Math.round(value);
}

function toPage({ row, pageUrl, payload }: ReadPayload): LighthousePage {
  const { metrics } = payload;
  const cls = metrics.cumulativeLayoutShift.numericValue;
  return {
    url: pageUrl,
    strategy: row.strategy,
    performanceScore: row.performanceScore ?? payload.scores.performance,
    fcpMs: roundMs(metrics.firstContentfulPaint.numericValue),
    lcpMs: roundMs(metrics.largestContentfulPaint.numericValue),
    tbtMs: roundMs(metrics.totalBlockingTime.numericValue),
    cls: cls === null ? null : Math.round(cls * 1000) / 1000,
    speedIndexMs: roundMs(metrics.speedIndex.numericValue),
  };
}

function isImageCheck(auditKey: string): auditKey is ImageCheck {
  return IMAGE_CHECKS.some((check) => check === auditKey);
}

/**
 * The image audits overlap (one file can be both unoptimized and offscreen),
 * so savings are not additive: keep each image's largest saving.
 */
type ImageSaving = Omit<LighthouseImage, "sizeKb" | "savingsKb"> & {
  totalBytes: number | null;
  savingsBytes: number;
};

const toKb = (bytes: number) => Math.round(bytes / 1024);

function collectImages(payloads: ReadPayload[]): ImageSaving[] {
  const byUrl = new Map<string, ImageSaving>();
  for (const { pageUrl, payload } of payloads) {
    for (const issue of payload.issues) {
      const check = issue.auditKey;
      if (!isImageCheck(check)) continue;
      for (const raw of issue.items) {
        const item = imageItemCodec.safeParse(raw);
        if (!item.success || item.data.wastedBytes <= 0) continue;
        const known = byUrl.get(item.data.url);
        if (known && known.savingsBytes >= item.data.wastedBytes) continue;
        byUrl.set(item.data.url, {
          url: item.data.url,
          pageUrl,
          totalBytes: item.data.totalBytes ?? known?.totalBytes ?? null,
          savingsBytes: Math.round(item.data.wastedBytes),
          check,
        });
      }
    }
  }
  return sortBy([...byUrl.values()], [(image) => image.savingsBytes, "desc"]);
}

function elementLabel(node: NodeItem): string | null {
  const label = node.nodeLabel?.trim() || node.snippet?.trim();
  return label ? label.slice(0, MAX_ELEMENT_CHARS) : null;
}

function readRatio(explanation: string | undefined, pattern: RegExp) {
  const match = explanation?.match(pattern);
  return match ? Number(match[1]) : null;
}

/**
 * Yields each failing node of one accessibility check once per page: mobile
 * and desktop usually report the same element.
 */
function* failingNodes(payloads: ReadPayload[], auditKeys: Set<string>) {
  const seen = new Set<string>();
  for (const { pageUrl, payload } of payloads) {
    for (const issue of payload.issues) {
      if (!auditKeys.has(issue.auditKey)) continue;
      for (const raw of issue.items) {
        const item = nodeItemCodec.safeParse(raw);
        if (!item.success) continue;
        const { node } = item.data;
        const element = elementLabel(node);
        if (!element) continue;
        const key = `${pageUrl}\n${node.selector ?? node.snippet ?? element}`;
        if (seen.has(key)) continue;
        seen.add(key);
        yield {
          pageUrl,
          auditKey: issue.auditKey,
          element,
          selector: node.selector ?? null,
          node,
        };
      }
    }
  }
}

function collectContrast(payloads: ReadPayload[]): ContrastItem[] {
  const items = Array.from(
    failingNodes(payloads, new Set([CONTRAST_CHECK])),
    ({ pageUrl, element, selector, node }) => ({
      pageUrl,
      element,
      selector,
      ratio: readRatio(node.explanation, /contrast of ([\d.]+)/),
      required: readRatio(
        node.explanation,
        /Expected contrast ratio of ([\d.]+):1/,
      ),
    }),
  );
  // Worst contrast first; unreadable ratios last.
  return sortBy(items, [
    (item) => item.ratio ?? Number.POSITIVE_INFINITY,
    "asc",
  ]);
}

function collectUnnamedControls(payloads: ReadPayload[]): UnnamedControlItem[] {
  return Array.from(
    failingNodes(payloads, new Set(Object.keys(UNNAMED_CHECKS))),
    ({ pageUrl, auditKey, element, selector }) => ({
      pageUrl,
      kind: UNNAMED_CHECKS[auditKey],
      element,
      selector,
    }),
  );
}

export async function readLighthouseDetails(
  rows: LighthouseRow[],
): Promise<LighthouseDetails> {
  const payloads = (await Promise.all(rows.map(readPayload))).filter(
    (payload): payload is ReadPayload => payload !== null,
  );
  const pagesChecked = new Set(payloads.map((payload) => payload.pageUrl)).size;
  const pages = sortBy(
    payloads.map(toPage),
    (page) => page.url,
    (page) => (page.strategy === "mobile" ? 0 : 1),
  );
  if (pagesChecked === 0) {
    return { pages, pagesChecked, images: null, accessibility: null };
  }

  const images = collectImages(payloads);
  const contrast = collectContrast(payloads);
  const unnamedControls = collectUnnamedControls(payloads);
  return {
    pages,
    pagesChecked,
    images: {
      pagesChecked,
      imagesWithSavings: images.length,
      totalSavingsKb: toKb(
        images.reduce((total, image) => total + image.savingsBytes, 0),
      ),
      items: images
        .slice(0, MAX_IMAGES)
        .map(({ totalBytes, savingsBytes, ...image }) => ({
          ...image,
          sizeKb: totalBytes === null ? null : toKb(totalBytes),
          savingsKb: toKb(savingsBytes),
        })),
    },
    accessibility: {
      pagesChecked,
      contrast: {
        count: contrast.length,
        items: contrast.slice(0, MAX_CONTRAST),
      },
      unnamedControls: {
        count: unnamedControls.length,
        items: unnamedControls.slice(0, MAX_UNNAMED),
      },
    },
  };
}
