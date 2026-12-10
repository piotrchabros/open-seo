/**
 * The finding rows' shared wording: severity labels, Polish counting forms,
 * and crawl issue types in the report's words, with the report area each
 * belongs to. Crawl stops and crawler-side notes describe how the crawl went, not the
 * site, and give no finding.
 */
import { CRAWL_STOP_ISSUE_TYPES } from "@/shared/audit-issues";
import type { WebsiteAuditFindings } from "@/types/schemas/websiteAudit";

type Row = WebsiteAuditFindings["rows"][number];
type Area = Row["area"];
type Severity = Row["severity"];

const SEVERITY_LABEL: Record<Severity, Row["label"]> = {
  critical: "krytyczny",
  high: "wysoki",
  medium: "średni",
  low: "niski",
};

export function row(
  severity: Severity,
  area: Area,
  problem: string,
  count: number,
  occurrences: string,
): Row {
  return {
    severity,
    label: SEVERITY_LABEL[severity],
    area,
    problem,
    count,
    occurrences,
  };
}

/** Polish counting forms: 1 strona, 2–4 strony, 5+ stron (and 12–14 stron). */
export function plural(count: number, one: string, few: string, many: string) {
  if (count === 1) return one;
  const tens = count % 100;
  const units = count % 10;
  return units >= 2 && units <= 4 && (tens < 12 || tens > 14) ? few : many;
}

export const pages = (n: number) =>
  `${n} ${plural(n, "strona", "strony", "stron")}`;
export const links = (n: number) =>
  `${n} ${plural(n, "link", "linki", "linków")}`;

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
