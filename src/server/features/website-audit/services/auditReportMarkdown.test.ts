import { describe, expect, it } from "vitest";
import { checkAuditReport, findReportImageNames } from "./auditReportMarkdown";

const meta = { findings: { critical: 0, high: 1, medium: 1, low: 0 } };

const report = (line: string, extra = "") => `---
openseo_report: website-audit
---

# Audyt strony: example.com

## 1. Podsumowanie
### 1.2 Znalezione niezgodności
${line}

| Ważność | Obszar | Problem | Wystąpienia |
|---|---|---|---|
| wysoki | Treść | Treść oceniona jako słaba | 48 stron |
| średni | Dostępność | Obrazy bez tekstu alternatywnego | 66 obrazów |

## 2. Karta wyników
${extra}
`;

describe("checkAuditReport", () => {
  it("accepts a report whose line, table and front matter agree", () => {
    expect(
      checkAuditReport(
        report(
          "Znalezione błędy: 0 krytycznych, 1 wysoki, 1 średni, 0 niskich.",
        ),
        meta,
      ),
    ).toEqual([]);
  });

  it("refuses a summary line that counts differently from the table", () => {
    const problems = checkAuditReport(
      report(
        "Znalezione błędy: 0 krytycznych, 5 wysokich, 14 średnich, 14 niskich.",
      ),
      meta,
    );

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("Znalezione błędy");
  });

  it("refuses untranslated tool values and placeholders", () => {
    const problems = checkAuditReport(
      report(
        "Znalezione błędy: 0 krytycznych, 1 wysoki, 1 średni, 0 niskich.",
        "| / | orange |\n|---|---|\n\nINP [DANE: INP nie został zebrany]",
      ),
      meta,
    );

    expect(problems).toHaveLength(2);
  });
});

describe("findReportImageNames", () => {
  it("finds each picture the report shows once, and nothing else", () => {
    expect(
      findReportImageNames(
        "| ![zrzut](images/kontrast-3f9a1c2b7e.webp) |\n![a](images/kontrast-3f9a1c2b7e.webp) ![b](https://example.com/x.png) ![c](images/../secret)",
      ),
    ).toEqual(["kontrast-3f9a1c2b7e.webp"]);
  });
});
