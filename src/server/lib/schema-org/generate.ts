/**
 * Deterministic JSON-LD generators for the schema-markup feature. Pure: all
 * inputs (project profile, page analysis, page signals) are passed in.
 */
import type { PageAnalysis } from "@/server/lib/audit/types";
import { isQuestionHeading } from "@/server/lib/readiness/checks";
import type { PageSignals } from "@/server/lib/readiness/pageSignals";
import { AppError } from "@/server/lib/errors";
import type { ProjectProfile } from "@/types/schemas/projectProfile";
import type { SchemaGeneratableType } from "@/types/schemas/schemaMarkup";

export type GeneratedMarkup = { markup: string; instructions: string[] };
/** `url` is the site origin plus "/". */
type Site = { name: string; url: string };

const SITE_WIDE_TYPES: SchemaGeneratableType[] = ["Organization", "WebSite"];

export function instructionsFor(
  type: SchemaGeneratableType,
  targetUrl: string,
): string[] {
  const where = SITE_WIDE_TYPES.includes(type)
    ? "every page, or your site template"
    : targetUrl;
  const steps = [`Paste into the <head> of ${where}`];
  if (type === "Article") {
    steps.push("Add the author and datePublished properties before publishing");
  }
  steps.push("Publish, then Mark deployed to re-check");
  return steps;
}

function wrap(data: Record<string, unknown>): string {
  const json = JSON.stringify(
    { "@context": "https://schema.org", ...data },
    null,
    2,
  );
  // Keep a "</script>" inside a value from closing the tag.
  return `<script type="application/ld+json">\n${json.replaceAll("<", "\\u003c")}\n</script>`;
}

function result(
  type: SchemaGeneratableType,
  targetUrl: string,
  data: Record<string, unknown>,
): GeneratedMarkup {
  return { markup: wrap(data), instructions: instructionsFor(type, targetUrl) };
}

export function generateOrganization(
  profile: ProjectProfile,
  site: Site,
): GeneratedMarkup {
  const hasAddress = Boolean(profile.street || profile.locality);
  const address = hasAddress
    ? {
        "@type": "PostalAddress",
        streetAddress: profile.street,
        addressLocality: profile.locality,
        addressRegion: profile.region,
        postalCode: profile.postalCode,
        addressCountry: profile.countryCode,
      }
    : null;
  const data = {
    "@type": hasAddress ? "LocalBusiness" : "Organization",
    name: site.name,
    url: site.url,
    legalName: profile.legalName,
    logo: profile.logoUrl,
    telephone: profile.phone,
    email: profile.email,
    foundingDate: profile.foundingDate,
    address,
    sameAs: profile.sameAs.length > 0 ? profile.sameAs : null,
  };
  return result("Organization", site.url, dropNulls(data));
}

export function generateWebSite(site: Site): GeneratedMarkup {
  return result("WebSite", site.url, {
    "@type": "WebSite",
    name: site.name,
    url: site.url,
  });
}

export function generateBreadcrumb(url: string): GeneratedMarkup {
  const { origin, pathname } = new URL(url);
  const segments = pathname.split("/").filter(Boolean);
  const items = [
    { name: "Home", item: `${origin}/` },
    ...segments.map((segment, i) => ({
      name: titleCase(decodeURIComponent(segment)),
      item: `${origin}/${segments.slice(0, i + 1).join("/")}`,
    })),
  ];
  return result("BreadcrumbList", url, {
    "@type": "BreadcrumbList",
    itemListElement: items.map((entry, i) => ({
      "@type": "ListItem",
      position: i + 1,
      ...entry,
    })),
  });
}

export function generateFaq(
  signals: PageSignals,
  url: string,
): GeneratedMarkup {
  const questions = signals.headingAnswers.filter((h) =>
    isQuestionHeading(h.heading),
  );
  if (questions.length === 0) {
    throw new AppError(
      "VALIDATION_ERROR",
      "No question headings with answers were found on this page, so there is no FAQ to mark up.",
    );
  }
  return result("FAQPage", url, {
    "@type": "FAQPage",
    mainEntity: questions.map((q) => ({
      "@type": "Question",
      name: q.heading,
      acceptedAnswer: { "@type": "Answer", text: q.answer },
    })),
  });
}

export function generateArticle(
  analysis: PageAnalysis,
  url: string,
  publisher: Site & { logoUrl: string | null },
): GeneratedMarkup {
  const data = {
    "@type": "Article",
    headline: analysis.h1s[0] || analysis.title || null,
    description: analysis.metaDescription || null,
    image: analysis.ogImage,
    mainEntityOfPage: url,
    publisher: dropNulls({
      "@type": "Organization",
      name: publisher.name,
      url: publisher.url,
      logo: publisher.logoUrl
        ? { "@type": "ImageObject", url: publisher.logoUrl }
        : null,
    }),
  };
  return result("Article", url, dropNulls(data));
}

function dropNulls(data: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(data).filter(([, v]) => v !== null && v !== undefined),
  );
}

function titleCase(segment: string): string {
  return segment
    .replace(/[-_]+/g, " ")
    .replace(/\b\p{L}/gu, (c) => c.toUpperCase());
}
