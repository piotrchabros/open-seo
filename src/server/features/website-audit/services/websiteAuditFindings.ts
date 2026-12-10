/**
 * The report's list of findings (section 1.2), counted once on the server.
 * An agent copying rows and counts cannot make the summary line, the table
 * and the front matter disagree, and one source per signal keeps a problem
 * from appearing twice with two numbers (images without alt text from the
 * crawl and from the page count; heading problems from the crawl and from the
 * content structure).
 */
import { sortBy } from "remeda";
import { CRAWL_ROWS, NOT_FINDINGS } from "./websiteAuditFindingLabels";
import type {
  WebsiteAuditDetails,
  WebsiteAuditDigest,
  WebsiteAuditFindings,
} from "@/types/schemas/websiteAudit";
import type { WebsiteAuditVisibility } from "@/types/schemas/websiteAuditVisibility";

type Severity = WebsiteAuditFindings["rows"][number]["severity"];
type Row = WebsiteAuditFindings["rows"][number];
type Area = Row["area"];

const SEVERITY_LABEL: Record<Severity, Row["label"]> = {
  critical: "krytyczny",
  high: "wysoki",
  medium: "średni",
  low: "niski",
};
const SEVERITY_RANK: Record<Severity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};
const CRAWL_SEVERITY: Record<string, Severity> = {
  critical: "critical",
  warning: "medium",
  info: "low",
};

/** Polish counting forms: 1 strona, 2–4 strony, 5+ stron (and 12–14 stron). */
function plural(count: number, one: string, few: string, many: string) {
  if (count === 1) return one;
  const tens = count % 100;
  const units = count % 10;
  return units >= 2 && units <= 4 && (tens < 12 || tens > 14) ? few : many;
}

const pages = (n: number) => `${n} ${plural(n, "strona", "strony", "stron")}`;
const links = (n: number) => `${n} ${plural(n, "link", "linki", "linków")}`;
const elements = (n: number) =>
  `${n} ${plural(n, "element", "elementy", "elementów")}`;
const images = (n: number) => `${n} ${plural(n, "obraz", "obrazy", "obrazów")}`;

type Structure = NonNullable<WebsiteAuditDigest["content"]>["structure"];

/** The content structure counts the same problem over indexable pages. */
function structureCount(type: string, structure: Structure | null) {
  if (!structure) return null;
  if (type === "missing-h1") return structure.missingH1;
  if (type === "multiple-h1") return structure.multipleH1;
  if (type === "heading-order-skip") return structure.headingSkips;
  return null;
}

function crawlRows(digest: WebsiteAuditDigest): Row[] {
  const structure = digest.content?.structure ?? null;
  return digest.issues.flatMap((issue): Row[] => {
    const known = CRAWL_ROWS[issue.type];
    if (NOT_FINDINGS.has(issue.type)) return [];
    const severity = CRAWL_SEVERITY[issue.severity] ?? "low";
    const count = structureCount(issue.type, structure) ?? issue.count;
    if (count <= 0) return [];
    return [
      row(
        severity,
        known?.area ?? "Techniczne SEO",
        known?.problem ?? issue.label,
        count,
        known?.unit === "links" ? links(count) : pages(count),
      ),
    ];
  });
}

function row(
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

type Cwv = NonNullable<WebsiteAuditDetails["coreWebVitals"]>;

function performanceRows(cwv: Cwv | null): Row[] {
  if (!cwv) return [];
  const band = (strategy: "mobile" | "desktop", from: number, to: number) =>
    new Set(
      cwv.pages
        .filter(
          (page) =>
            page.strategy === strategy &&
            page.performanceScore !== null &&
            page.performanceScore >= from &&
            page.performanceScore < to,
        )
        .map((page) => page.url),
    ).size;
  const rows: Row[] = [];
  const add = (severity: Severity, problem: string, count: number) => {
    if (count > 0)
      rows.push(
        row(
          severity,
          "Wydajność",
          problem,
          count,
          `${count} ${plural(count, "adres", "adresy", "adresów")} URL`,
        ),
      );
  };
  add(
    "high",
    "Wynik wydajności na telefonie poniżej 50",
    band("mobile", 0, 50),
  );
  add(
    "medium",
    "Wynik wydajności na komputerze poniżej 50",
    band("desktop", 0, 50),
  );
  add("medium", "Wynik wydajności na telefonie 50–89", band("mobile", 50, 90));
  add("low", "Wynik wydajności na komputerze 50–89", band("desktop", 50, 90));
  // A check whose page answered with an error page is evidence of the
  // intermittent server errors a crawl can miss.
  const errored = cwv.failedRuns.filter((run) => run.reason === "page_error");
  if (errored.length > 0) {
    const urls = new Set(errored.map((run) => run.url)).size;
    rows.push(
      row(
        "high",
        "Techniczne SEO",
        "Strona zwróciła błąd podczas testu Lighthouse",
        errored.length,
        `${errored.length} ${plural(errored.length, "test", "testy", "testów")} (${pages(urls)})`,
      ),
    );
  }
  return rows;
}

function contentRows(digest: WebsiteAuditDigest): Row[] {
  const rating = digest.content?.rating;
  if (!rating || rating.rated === 0) return [];
  const rows: Row[] = [];
  if (rating.poor > 0)
    rows.push(
      row(
        "high",
        "Treść",
        "Treść oceniona jako słaba",
        rating.poor,
        pages(rating.poor),
      ),
    );
  if (rating.average > 0)
    rows.push(
      row(
        "medium",
        "Treść",
        "Treść oceniona jako przeciętna",
        rating.average,
        pages(rating.average),
      ),
    );
  return rows;
}

function accessibilityRows(details: WebsiteAuditDetails): Row[] {
  const a11y = details.accessibility;
  if (!a11y) return [];
  const rows: Row[] = [];
  const alt = a11y.imagesWithoutAlt;
  if (alt.count > 0)
    rows.push(
      row(
        "medium",
        "Dostępność",
        "Obrazy bez tekstu alternatywnego",
        alt.count,
        alt.pages > 0
          ? `${images(alt.count)} na ${pagesLocative(alt.pages)}`
          : images(alt.count),
      ),
    );
  // Without a Lighthouse payload these two were not checked: no row.
  if (a11y.pagesChecked > 0) {
    if (a11y.contrast.count > 0)
      rows.push(
        row(
          "medium",
          "Dostępność",
          "Za niski kontrast tekstu",
          a11y.contrast.count,
          elements(a11y.contrast.count),
        ),
      );
    if (a11y.unnamedControls.count > 0)
      rows.push(
        row(
          "medium",
          "Dostępność",
          "Linki i przyciski bez dostępnej nazwy",
          a11y.unnamedControls.count,
          elements(a11y.unnamedControls.count),
        ),
      );
  }
  const savingsKb = details.images?.totalSavingsKb ?? 0;
  if (details.images && savingsKb > 0)
    rows.push(
      row(
        "low",
        "Wydajność",
        "Obrazy do optymalizacji",
        details.images.imagesWithSavings,
        `${formatSavings(savingsKb)} do zaoszczędzenia (${images(details.images.imagesWithSavings)})`,
      ),
    );
  return rows;
}

/** "na 1 stronie", "na 6 stronach". */
function pagesLocative(n: number) {
  return `${n} ${n === 1 ? "stronie" : "stronach"}`;
}

/** Over 1024 KB in MB with one decimal and a comma, as the report writes it. */
function formatSavings(kb: number) {
  return kb > 1024
    ? `${(kb / 1024).toFixed(1).replace(".", ",")} MB`
    : `${kb} KB`;
}

function securityRows(digest: WebsiteAuditDigest): Row[] {
  const security = digest.security;
  if (!security) return [];
  const rows: Row[] = [];
  const add = (
    severity: Severity,
    problem: string,
    count = 1,
    occurrences = "1",
  ) => rows.push(row(severity, "Bezpieczeństwo", problem, count, occurrences));
  if (!security.https.served) add("critical", "Strona nie działa przez HTTPS");
  else if (security.https.httpRedirectsToHttps === false)
    add("medium", "Brak przekierowania z HTTP na HTTPS");
  const certificate = security.certificate;
  if (certificate && certificate.daysLeft < 0)
    add("critical", "Certyfikat SSL wygasł");
  else if (certificate && certificate.daysLeft <= 30)
    add("high", `Certyfikat SSL wygasa za ${certificate.daysLeft} dni`);
  const wp = security.wordpress;
  if (!wp) return rows;
  if (wp.debugLogExposed) add("critical", "Publicznie dostępny plik debug.log");
  if (wp.closedPlugins > 0)
    add(
      "high",
      "Wtyczki usunięte z katalogu WordPress.org",
      wp.closedPlugins,
      String(wp.closedPlugins),
    );
  if (
    wp.versionOnSite &&
    wp.latestVersion &&
    wp.versionOnSite !== wp.latestVersion
  )
    add(
      "high",
      `WordPress ${wp.versionOnSite} starszy niż aktualny ${wp.latestVersion}`,
    );
  if (wp.outdatedPlugins > 0)
    add(
      "medium",
      "Nieaktualne wtyczki",
      wp.outdatedPlugins,
      String(wp.outdatedPlugins),
    );
  if (wp.xmlrpcEnabled) add("medium", "Włączony XML-RPC");
  if (wp.versionExposed) add("low", "Widoczna wersja WordPressa");
  return rows;
}

function aiRows(visibility: WebsiteAuditVisibility | null): Row[] {
  const ai = visibility?.aiVisibility;
  const rows: Row[] = [];
  if (ai && ai.coverage.completed > 0) {
    const own = ai.brands.find((brand) => brand.own);
    const ownMentions = own?.mentions ?? 0;
    if (ownMentions === 0)
      rows.push(
        row(
          "high",
          "Widoczność w AI",
          "Marka nie pojawia się w żadnej odpowiedzi AI",
          ai.coverage.completed,
          `${ai.coverage.completed} ${plural(ai.coverage.completed, "odpowiedź", "odpowiedzi", "odpowiedzi")}`,
        ),
      );
    const ahead = ai.brands.filter(
      (brand) => !brand.own && brand.mentions > ownMentions,
    );
    if (ahead.length > 0)
      rows.push(
        row(
          "medium",
          "Widoczność w AI",
          "Konkurenci częściej wymieniani w odpowiedziach AI niż marka",
          ahead.length,
          `${ahead.length} ${plural(ahead.length, "konkurent", "konkurentów", "konkurentów")}`,
        ),
      );
  }
  const analysis = visibility?.brandAnalysis;
  if (analysis) {
    const bySeverity: Record<string, Severity> = {
      critical: "high",
      moderate: "medium",
      low: "low",
    };
    for (const topic of analysis.topics) {
      const severity = topic.severity ? bySeverity[topic.severity] : undefined;
      if (severity)
        rows.push(
          row(
            severity,
            "Widoczność w AI",
            `Luka w temacie: ${topic.topic}`,
            1,
            `lider: ${topic.leaderName}`,
          ),
        );
    }
    if (analysis.statements.length > 0)
      rows.push(
        row(
          "medium",
          "Widoczność w AI",
          "Odpowiedzi AI sprzeczne z faktami o firmie",
          analysis.statements.length,
          `${analysis.statements.length} ${plural(analysis.statements.length, "stwierdzenie", "stwierdzenia", "stwierdzeń")}`,
        ),
      );
  }
  return rows;
}

const COUNT_WORDS: Record<Severity, [string, string, string]> = {
  critical: ["krytyczny", "krytyczne", "krytycznych"],
  high: ["wysoki", "wysokie", "wysokich"],
  medium: ["średni", "średnie", "średnich"],
  low: ["niski", "niskie", "niskich"],
};

export function buildFindings(input: {
  digest: WebsiteAuditDigest;
  details: WebsiteAuditDetails;
  visibility: WebsiteAuditVisibility | null;
}): Pick<WebsiteAuditFindings, "counts" | "line" | "rows" | "areas"> {
  const rows = sortBy(
    [
      ...crawlRows(input.digest),
      ...performanceRows(input.details.coreWebVitals),
      ...contentRows(input.digest),
      ...accessibilityRows(input.details),
      ...securityRows(input.digest),
      ...aiRows(input.visibility),
    ],
    (finding) => SEVERITY_RANK[finding.severity],
    [(finding) => finding.count, "desc"],
  );
  const counts = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const { severity } of rows) counts[severity] += 1;
  const line = `Znalezione błędy: ${(
    ["critical", "high", "medium", "low"] as const
  )
    .map((severity) => {
      const [one, few, many] = COUNT_WORDS[severity];
      return `${counts[severity]} ${plural(counts[severity], one, few, many)}`;
    })
    .join(", ")}.`;
  const areas: WebsiteAuditFindings["areas"] = {};
  for (const { area, severity } of rows) {
    const known = areas[area];
    if (!known || SEVERITY_RANK[severity] < SEVERITY_RANK[known])
      areas[area] = severity;
  }
  return { counts, line, rows, areas };
}
