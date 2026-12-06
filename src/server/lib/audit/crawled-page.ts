import { sha256Hex } from "@/server/lib/audit/ids";
import type { CrawledPageResult } from "@/server/lib/audit/types";
import { normalizeUrl } from "@/server/lib/audit/url-utils";
import { extractJsonLdNodes } from "@/server/lib/schema-org/extract";

/** Parse `Link: <url>; rel="canonical"` response headers. */
export function parseLinkHeaderCanonical(
  linkHeader: string | null,
  pageUrl: string,
): string | null {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(",")) {
    const match = part.match(/<([^>]+)>\s*;([^]*)/);
    if (!match) continue;
    if (/rel\s*=\s*"?canonical"?/i.test(match[2])) {
      return normalizeUrl(match[1].trim(), pageUrl, {
        keepTrackingParams: true,
      });
    }
  }
  return null;
}

/** Builds the page record from a readable HTML response. */
export async function buildCrawledPage(input: {
  url: string;
  statusCode: number;
  html: string;
  responseTimeMs: number;
  xRobotsTag: string | null;
  headerCanonicalUrl: string | null;
  crawlDepth: number | null;
  inSitemap: boolean;
  rateLimited: boolean;
}): Promise<CrawledPageResult> {
  const {
    url,
    statusCode,
    html,
    responseTimeMs,
    xRobotsTag,
    headerCanonicalUrl,
    crawlDepth,
    inSitemap,
    rateLimited,
  } = input;
  // Dynamic import keeps the HTML parser out of the worker's startup
  // module graph: SiteAuditWorkflow is re-exported from src/server.ts, so
  // a static import would evaluate it in every isolate's baseline heap,
  // not just when an audit actually crawls.
  const { analyzeHtml } = await import("@/server/lib/audit/page-analyzer");
  const analysis = analyzeHtml(html, url, statusCode, responseTimeMs);
  // Rendered HTML can still be the loading shell (a weak render), so the
  // same check applies whether or not the page was rendered.
  const javascriptShell = analysis.javascriptShell === true;
  const robotsDirectives = [analysis.robotsMeta, xRobotsTag]
    .filter(Boolean)
    .join(",")
    .toLowerCase();
  const isIndexable = !robotsDirectives.includes("noindex");
  const headingCount = (level: number) =>
    analysis.headingOrder.filter((h) => h === level).length;
  const firstH1 = analysis.h1s
    .map((h) => h.replace(/\s+/g, " ").trim())
    .find((h) => h.length > 0);

  // Parser strings can be V8 slices backed by the entire HTML body. Detach
  // the finished result before persistence queues retain it: otherwise a
  // few KB of metadata can keep ~2 MiB of decoded HTML alive per page.
  return structuredClone({
    id: crypto.randomUUID(),
    url,
    statusCode,
    fetchClass: "ok",
    redirectUrl: null,
    title: analysis.title,
    metaDescription: analysis.metaDescription,
    canonicalUrl: analysis.canonical
      ? (normalizeUrl(analysis.canonical, url, {
          keepTrackingParams: true,
        }) ?? analysis.canonical)
      : null,
    robotsMeta: analysis.robotsMeta,
    xRobotsTag,
    headerCanonicalUrl,
    ogTitle: analysis.ogTitle,
    ogDescription: analysis.ogDescription,
    ogImage: analysis.ogImage,
    h1Count: analysis.h1s.filter((h) => h.length > 0).length,
    h2Count: headingCount(2),
    h3Count: headingCount(3),
    h4Count: headingCount(4),
    h5Count: headingCount(5),
    h6Count: headingCount(6),
    headingOrder: analysis.headingOrder,
    wordCount: analysis.wordCount,
    questionCount: analysis.questionCount,
    contentHash:
      analysis.bodyText && !javascriptShell
        ? await sha256Hex(analysis.bodyText)
        : null,
    isHtml: true,
    javascriptShell,
    htmlBytes: html.length,
    rateLimited,
    imagesTotal: analysis.images.length,
    // Only a truly absent alt attribute counts: alt="" is the correct
    // markup for decorative images.
    imagesMissingAlt: analysis.images.filter((img) => img.alt === null).length,
    images: analysis.images,
    links: analysis.links,
    hasStructuredData: analysis.hasStructuredData,
    h1Text: firstH1 ? firstH1.slice(0, 200) : null,
    hasFaqSection: analysis.hasFaqSection,
    hasFaqSchema: extractJsonLdNodes(analysis.jsonLdScripts).nodes.some((n) =>
      n.types.includes("FAQPage"),
    ),
    hreflangTags: analysis.hreflangTags,
    isIndexable,
    responseTimeMs,
    crawlDepth,
    inSitemap,
  });
}
