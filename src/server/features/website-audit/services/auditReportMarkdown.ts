/**
 * Checks a website audit report (front matter `openseo_report:
 * website-audit`) before it is saved, and finds the pictures it uses. A
 * report goes to a client and into the CRM as written, so the mistakes a
 * reader notices first are refused here instead of shipped: counts in the
 * summary line, the findings table and the front matter that disagree, tool
 * values left untranslated, and placeholders left where data was missing.
 */
/** How a report refers to a picture: `images/kontrast-3f9a1c2b7e.webp`. */
export const REPORT_IMAGE_DIR = "images/";
const NAME_PATTERN = /^[a-z0-9-]+\.webp$/;

/** `images/<name>` → `<name>`, or null when the path is not a report picture. */
function reportImageName(path: string): string | null {
  if (!path.startsWith(REPORT_IMAGE_DIR)) return null;
  const name = path.slice(REPORT_IMAGE_DIR.length);
  return NAME_PATTERN.test(name) ? name : null;
}

const IMAGE_REF = /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;

/** Every `images/<name>` the Markdown shows, once each, in order. */
export function findReportImageNames(markdown: string): string[] {
  const names = new Set<string>();
  for (const match of markdown.matchAll(IMAGE_REF)) {
    const name = reportImageName(match[1]);
    if (name) names.add(name);
  }
  return [...names];
}

/** Image references under images/ that are not a valid picture name. */
function badImagePaths(markdown: string): string[] {
  return [...markdown.matchAll(IMAGE_REF)]
    .map((match) => match[1])
    .filter(
      (path) => path.startsWith(REPORT_IMAGE_DIR) && !reportImageName(path),
    );
}

const SEVERITY_WORDS = {
  critical: /^krytyczn/,
  high: /^wysok/,
  medium: /^średni/,
  low: /^nisk/,
} as const;
type Severity = keyof typeof SEVERITY_WORDS;
const SEVERITIES: readonly Severity[] = ["critical", "high", "medium", "low"];

const FRONT_MATTER = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;

function severityOf(cell: string): Severity | null {
  const word = cell.replace(/[*_`]/g, "").trim().toLowerCase();
  return (
    SEVERITIES.find((severity) => SEVERITY_WORDS[severity].test(word)) ?? null
  );
}

/** The text of section 1.2, up to the next heading of level 1 to 3. */
function findingsSection(body: string): string | null {
  const start = body.search(/^###\s+1\.2\b/m);
  if (start < 0) return null;
  const rest = body.slice(start).split("\n");
  const end = rest.findIndex(
    (line, index) => index > 0 && /^#{1,3}\s/.test(line),
  );
  return (end < 0 ? rest : rest.slice(0, end)).join("\n");
}

function tableCells(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("|")) return null;
  const cells = trimmed
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((c) => c.trim());
  if (cells.every((cell) => /^:?-{3,}:?$/.test(cell))) return null;
  return cells;
}

function countTableRows(section: string) {
  const counts: Record<Severity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
  };
  for (const line of section.split("\n")) {
    const cells = tableCells(line);
    const severity = cells ? severityOf(cells[0]) : null;
    if (severity) counts[severity] += 1;
  }
  return counts;
}

/** The numbers of "Znalezione błędy: 1 krytyczny, 5 wysokich, …". */
function countsInLine(
  section: string,
): Partial<Record<Severity, number>> | null {
  const line = /Znalezione błędy:([^\n]*)/i.exec(section)?.[1];
  if (!line) return null;
  const counts: Partial<Record<Severity, number>> = {};
  for (const match of line.matchAll(/(\d+)\s+([a-ząćęłńóśźż]+)/gi)) {
    const severity = severityOf(match[2]);
    if (severity) counts[severity] = Number(match[1]);
  }
  return counts;
}

function frontMatterCounts(meta: Record<string, unknown>) {
  const findings = meta.findings;
  if (typeof findings !== "object" || findings === null) return null;
  const counts: Partial<Record<Severity, number>> = {};
  for (const severity of SEVERITIES) {
    const value: unknown = Reflect.get(findings, severity);
    if (typeof value === "number") counts[severity] = value;
  }
  return counts;
}

const describe = (counts: Partial<Record<Severity, number>>) =>
  SEVERITIES.map((severity) => `${severity} ${counts[severity] ?? "?"}`).join(
    ", ",
  );

// A whole table cell that is a tool value the client cannot read.
const RAW_CELL =
  /^(red|orange|green|no_data|n\/a|na|true|false|null|undefined)$/i;
const PLACEHOLDER =
  /\[(?:DANE|TODO|TBD|BRAK DANYCH|PLACEHOLDER)\b[^\]]*\]|\bTODO:/i;

/** What is wrong with the report, one line per problem; empty when nothing. */
export function checkAuditReport(
  markdown: string,
  meta: Record<string, unknown>,
): string[] {
  const body = markdown.replace(FRONT_MATTER, "");
  const problems: string[] = [];

  const section = findingsSection(body);
  if (section) {
    const rows = countTableRows(section);
    const line = countsInLine(section);
    const front = frontMatterCounts(meta);
    if (line && SEVERITIES.some((s) => (line[s] ?? 0) !== rows[s]))
      problems.push(
        `Section 1.2: the "Znalezione błędy" line says ${describe(line)}, but the table has ${describe(rows)} rows. Copy line, rows and counts from get_website_audit part "findings".`,
      );
    if (front && SEVERITIES.some((s) => (front[s] ?? 0) !== rows[s]))
      problems.push(
        `The front matter's findings (${describe(front)}) do not match the rows of the 1.2 table (${describe(rows)}). Copy counts from get_website_audit part "findings".`,
      );
  }

  const raw = new Set<string>();
  for (const line of body.split("\n")) {
    for (const cell of tableCells(line) ?? []) {
      if (RAW_CELL.test(cell.replace(/[*_`]/g, ""))) raw.add(cell);
    }
  }
  if (raw.size > 0)
    problems.push(
      `Table cells hold untranslated tool values (${[...raw].join(", ")}). Write them in Polish: dobrze / do poprawy / słabo, tak / nie, brak danych or nie dotyczy.`,
    );

  const placeholder = PLACEHOLDER.exec(body)?.[0];
  if (placeholder)
    problems.push(
      `The report still has a placeholder (${placeholder}). Write the value, or "brak danych" with the reason, or leave the line out.`,
    );

  const badPaths = badImagePaths(body);
  if (badPaths.length > 0)
    problems.push(
      `Unknown picture paths (${badPaths.join(", ")}). Use the image paths exactly as get_website_audit part "details" returns them.`,
    );
  return problems;
}
