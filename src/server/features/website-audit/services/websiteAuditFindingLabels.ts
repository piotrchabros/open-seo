/**
 * Crawl issue types in the report's words, with the report area each belongs
 * to. Crawl stops and crawler-side notes describe how the crawl went, not the
 * site, and give no finding.
 */
import { CRAWL_STOP_ISSUE_TYPES } from "@/shared/audit-issues";
import type { WebsiteAuditFindings } from "@/types/schemas/websiteAudit";

type Area = WebsiteAuditFindings["rows"][number]["area"];

// Crawl issues in the report's words. Crawl stops and crawler-side notes are
// facts about the crawl, not the site, and give no row.
export const CRAWL_ROWS: Record<
  string,
  { area: Area; problem: string; unit?: "links" }
> = {
  "server-error": { area: "Techniczne SEO", problem: "Błąd serwera (5xx)" },
  "broken-internal-link": {
    area: "Linkowanie",
    problem: "Niedziałające linki wewnętrzne",
    unit: "links",
  },
  "missing-title": { area: "Meta dane", problem: "Brak tytułu strony" },
  "broken-page": {
    area: "Techniczne SEO",
    problem: "Strony z błędem (4xx)",
  },
  "duplicate-title": { area: "Meta dane", problem: "Powielone tytuły" },
  "duplicate-meta-description": {
    area: "Meta dane",
    problem: "Powielone opisy meta",
  },
  "duplicate-content": { area: "Treść", problem: "Powielona treść stron" },
  "missing-meta-description": {
    area: "Meta dane",
    problem: "Brak opisu meta",
  },
  "missing-h1": { area: "Techniczne SEO", problem: "Brak nagłówka H1" },
  "multiple-h1": { area: "Techniczne SEO", problem: "Kilka nagłówków H1" },
  "redirect-chain": {
    area: "Techniczne SEO",
    problem: "Łańcuchy przekierowań",
  },
  "redirect-loop": { area: "Techniczne SEO", problem: "Pętle przekierowań" },
  "canonical-conflict": {
    area: "Indeksacja",
    problem: "Sprzeczne adresy kanoniczne",
  },
  "thin-content": { area: "Treść", problem: "Zbyt mało treści" },
  "orphan-page": {
    area: "Linkowanie",
    problem: "Strony bez linków wewnętrznych (osierocone)",
  },
  "no-outgoing-links": {
    area: "Linkowanie",
    problem: "Strony bez linków wychodzących",
  },
  "title-too-long": { area: "Meta dane", problem: "Za długie tytuły" },
  "title-too-short": { area: "Meta dane", problem: "Za krótkie tytuły" },
  "meta-description-too-long": {
    area: "Meta dane",
    problem: "Za długie opisy meta",
  },
  "meta-description-too-short": {
    area: "Meta dane",
    problem: "Za krótkie opisy meta",
  },
  "heading-order-skip": {
    area: "Techniczne SEO",
    problem: "Pomijanie poziomów nagłówków",
  },
  "slow-response": {
    area: "Wydajność",
    problem: "Wolna odpowiedź serwera (ponad 1,5 s)",
  },
  "noindex-page": { area: "Indeksacja", problem: "Strony wyłączone z indeksu" },
  "canonicalized-page": {
    area: "Indeksacja",
    problem: "Strony wskazujące inny adres kanoniczny",
  },
  "internal-link-to-redirect": {
    area: "Linkowanie",
    problem: "Linki wewnętrzne do przekierowań",
    unit: "links",
  },
  "deep-page": {
    area: "Linkowanie",
    problem: "Strony głęboko w strukturze serwisu",
  },
};
// Crawler-side notes: they describe how the crawl went, not the site.
export const NOT_FINDINGS = new Set<string>([
  ...CRAWL_STOP_ISSUE_TYPES,
  "blocked-page",
  "rate-limited-page",
  "javascript-rendering-suspected",
  // One row from the page count below, with the number of images.
  "images-missing-alt",
]);
