/**
 * Thresholds and short fix hints for the website audit's details, so an agent
 * fixing the site knows the target value and the next step for every finding.
 * English; the report translates them.
 */
import type { WebsiteAuditDetails } from "@/types/schemas/websiteAudit";

/** Lighthouse "good" limits (lab data). */
export const CWV_THRESHOLDS = {
  lcpMs: 2500,
  fcpMs: 1800,
  tbtMs: 200,
  cls: 0.1,
  speedIndexMs: 3400,
  performanceScore: 90,
} as const;

type ImageCheck = NonNullable<
  WebsiteAuditDetails["images"]
>["items"][number]["check"];

const IMAGE_FIXES: Record<ImageCheck, string> = {
  "uses-optimized-images":
    "Compress the image (quality around 80) before uploading it.",
  "modern-image-formats": "Serve the image as WebP or AVIF.",
  "uses-responsive-images":
    "Serve a smaller file sized to how the image is displayed (srcset and sizes).",
  "offscreen-images": 'Lazy-load the image with loading="lazy".',
  "image-delivery-insight":
    "Compress the image, serve it as WebP or AVIF, and size it to how it is displayed.",
};

export function imageFix(check: ImageCheck): string {
  return IMAGE_FIXES[check];
}

export const A11Y_FIXES = {
  contrast:
    "Darken the text or lighten the background until the contrast ratio reaches the required value.",
  imageAlt:
    'Add an alt attribute describing the image, or alt="" if it is decorative.',
  link: "Give the link visible text or an aria-label that says where it leads.",
  button:
    "Give the button visible text or an aria-label that says what it does.",
} as const;

/** Why a page's content is not rated good; the first failing rule wins. */
export type ContentFixReason =
  | "too_short"
  | "no_content_links"
  | "few_words"
  | "few_questions"
  | "few_content_links";

const CONTENT_FIXES: Record<ContentFixReason, string> = {
  too_short:
    "Expand the page to at least 300 words that answer what visitors come for.",
  no_content_links:
    "Link to related pages from the body text, not only from the menu or footer.",
  few_words: "Expand the page to at least 600 words.",
  few_questions:
    "Add at least two headings phrased as the questions visitors ask, each answered below it.",
  few_content_links: "Link to at least three related pages from the body text.",
};

export function contentFix(reason: ContentFixReason): string {
  return CONTENT_FIXES[reason];
}

/** A content-structure problem found on one page. */
export type StructureProblem =
  | "no_h1"
  | "multiple_h1"
  | "heading_skip"
  | "no_subheadings"
  | "faq_without_schema";

export const STRUCTURE_FIXES: Record<StructureProblem, string> = {
  no_h1: "Add one H1 that names the page's main topic.",
  multiple_h1: "Keep one H1 and turn the other H1 headings into H2.",
  heading_skip:
    "Use heading levels in order (H2 under H1, H3 under H2) without skipping a level.",
  no_subheadings:
    "Split the text into sections with H2 headings that describe each part.",
  faq_without_schema:
    "Mark up the FAQ section with FAQPage structured data (JSON-LD).",
};
