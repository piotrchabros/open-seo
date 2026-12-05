---
name: prospect-audit
description: "Audit a prospect's whole website in one paid run (crawl, Core Web Vitals, AI readiness, structured data, articles, organic visibility) and deliver a Polish sales-ready report with a proposed scope of work. Use when asked to audit a prospect, a potential client's site, or to prepare an audit for a sales pitch."
---

# OpenSEO Prospect Audit

## Goal

Give an agency a complete, factual audit of a prospect's website that it can send before a sales call: what is broken, what is missing, where the site stands in search, and which workstreams would fix it. One estimate, one approval, one report.

Use this for a site the user wants to win as a client. For the user's own site and a short "do this first" report, use `seo-audit` instead.

## Project context

The project-context tools are free and shared with the app and other agents.

1. **One project per prospect.** Call `get_project_context` (or read the project block in your system prompt). If the project's website is not the prospect's domain, recommend creating a project for the prospect first, so the crawl, reports and research log stay with that prospect: `create_project` over MCP, or the Projects page in the app for the AI Agent. Continue in the current project only if the user says so.
2. The market (location and language codes) comes from the project. Every visibility number in the report is for that market.
3. Check the research log. A prospect audit run within the last 30 days is reused, not re-bought: point the user at the saved report (`list_reports`).
4. On finish, append `{ appendResearchLog: { summary: "Prospect audit: <host>. Verdict: <conclusion>" } }` with `update_project_context`. Save `business_overview` only when the project is the prospect's own project and it is empty.

## OpenSEO MCP tools

- `map_links`, `read_pages` (AI Agent; free) or your own web reading (MCP clients): read the home page, navigation and sitemap before spending anything.
- `start_website_audit`: the whole audit in one call. Without `maxCostUsd` it returns a free estimate with a cost breakdown and starts nothing. With `maxCostUsd` it starts the crawl (Lighthouse on) and the AI readiness check, and returns the organic visibility data at once. AI visibility (brand mentions in ChatGPT and Google AI Overviews) is off unless `includeAiVisibility: true`.
- `get_audit_status` with the returned `siteAuditId`: waits for the crawl. Free.
- `get_website_audit` with `siteAuditId` and `readinessAuditId`: the free digest of crawl issues, Core Web Vitals, AI readiness, structured data and a checked article sample. It returns `state: "running"` until everything has finished.
- `list_reports`, `save_report`, `get_report`. The AI Agent saves Markdown; MCP clients save HTML through the `seo-report` skill.

Never run `check_schema_markup` or other project-bound site tools against a prospect's domain from a different project.

## Workflow

### 1. Resolve the project

Apply "One project per prospect" above before anything else. Call `list_reports` and stop if a recent prospect audit already exists for this site.

### 2. Read the site (free)

With `map_links` and `read_pages`, read the home page, the main navigation and the sitemap. Write down:

- what the business sells and to whom;
- `pageUrls`: up to 10 URLs for the AI readiness check: home page, the main service or product pages, one category page, two or three articles;
- `seedKeywords`: up to 3 short, real search phrases for the main offer, in the market's language;
- `competitors`: up to 3 competitor domains, needed only if AI visibility is included;
- whether the site needs a browser to render (an empty page without JavaScript); set `renderJavaScript` only then, it costs extra per page.

### 3. Estimate

Call `start_website_audit` without `maxCostUsd`, with the inputs from step 2. The estimate is free and starts nothing; it is not an approval. Include AI visibility only when the user asked for it (it is the most expensive part and needs a paid plan); otherwise mention in one line that it can be added.

### 4. One approval

Call `start_website_audit` again with the same inputs and `maxCostUsd` set to the estimate's `providerUsd`. That is the only paid call.

- In the AI Agent, make this call in the same turn as the estimate, without asking in text first: the call itself shows the user an approval card with the cost breakdown, and the audit starts only when they press Approve. Never tell the user to approve a card you have not called.
- Over MCP, state the total and the main parts of the breakdown in one or two lines and wait for the user's yes before this call.

If it is refused because the cost rose, estimate again and state the new price; do not raise the cap yourself. If the site refused the crawler, report the reason and stop.

Keep the whole start result: the organic visibility, competitors, keyword opportunities, AI visibility and `errors` exist only there, not in the digest.

### 5. Wait

Call `get_audit_status` with the `siteAuditId` until the crawl has finished. A crawl of 100 pages takes a few minutes.

If a turn ends before the crawl finishes and the user comes back (for example "is the audit done?"), resume here and carry the workflow through steps 6 to 9 in that turn. A summary of the results is not the deliverable; the saved report is.

### 6. Read the digest

Call `get_website_audit` with both ids. If it returns `state: "running"`, wait with `get_audit_status` and call it again. Do not write the report from a running digest.

### 7. Write the report

Write the whole report in Polish: headings, prose, table headers and labels. Only the front-matter keys stay in English.

- **Every number is copied from a tool output** (the start result or the digest). Do not round differently, recompute medians, or fill a gap with a guess. A missing value is `null` in the front matter and "brak danych" in the text, with the reason (lookup failed, not collected, not applicable).
- A section listed in the start result's `errors` says the lookup failed; it is not zero.
- Never invent revenue, conversion rates, traffic gains or prices. Visibility figures are provider estimates, not measured visits; say so once in the methodology.
- Scope work as workstreams with effort S, M or L (S: up to a few days, M: one to three weeks, L: longer or ongoing). No prices and no hours.
- Article checks: link and image rules (`excludedRules`) could not be checked from the page text and no focus keyphrase was set, so keyphrase rules do not apply. Say this under 7.2 so nobody reads a missing link score as a pass or a fail.
- Keep the whole document under 25,000 characters. Cut table rows before cutting findings.
- Plain, calm tone. Gloss each term of art on first use (canonical, structured data, Core Web Vitals, crawl).

The report starts with this front matter, with exactly these keys:

```yaml
---
openseo_report: website-audit
schema_version: 1
site: <host>
audited_at: <YYYY-MM-DD>
market:
  location_code: <project location code>
  language_code: <project language code>
pages_crawled: <crawl.pagesCrawled>
technical:
  critical: <issue types in `issues` with severity critical>
  warning: <issue types with severity warning>
  info: <issue types with severity info>
  pages_with_errors: <crawl.byStatus.clientError + serverError + unreachable>
performance:
  mobile_perf_median: <performance.mobile.performanceMedian>
  desktop_perf_median: <performance.desktop.performanceMedian>
  lcp_ms_median_mobile: <performance.mobile.lcpMsMedian>
  cls_median_mobile: <performance.mobile.clsMedian>
ai_readiness:
  score_percent: <round(passed / applicable * 100)>
  checks_passed: <aiReadiness.passed>
  checks_applicable: <aiReadiness.applicable>
structured_data:
  coverage_percent: <round(crawl.structuredData.pages / of * 100)>
  organization: <pass count of the Organization check>
  breadcrumb: <pass count of the Breadcrumb check>
  faq: <pass count of the FAQ check>
  howto: <pass count of the HowTo check>
content:
  articles_detected: <content.articlesDetected>
  articles_checked: <content.checked length>
  seo_green: <checked articles with seo green>
  seo_orange: <checked articles with seo orange>
  seo_red: <checked articles with seo red>
visibility:
  organic_traffic_est: <visibility.overview.organicTraffic>
  organic_keywords: <visibility.overview.organicKeywords>
  backlinks: <visibility.backlinks.backlinks>
  referring_domains: <visibility.backlinks.referringDomains>
ai_visibility: null # or the two keys below when AI visibility ran
#  chatgpt_mentions: <ChatGPT row of perPlatform>
#  google_ai_overview_mentions: <Google AI Overview row of perPlatform>
priorities:
  - id: P1
    area: <technical | performance | ai_readiness | structured_data | content | visibility | ai_visibility>
    action: <one line, in Polish>
    impact: <high | medium | low>
    effort: <S | M | L>
---
```

The two percentages are the only computed values; counting rows (issue types per severity, articles per SEO color) and adding the error status counts are allowed. Everything else is copied.

Then these headings, in this order, numbered exactly so:

```markdown
# Audyt strony: <host>

## 1. Podsumowanie
## 2. Karta wyników
## 3. Techniczne SEO
### 3.1 Przegląd crawla
### 3.2 Problemy
## 4. Wydajność i Core Web Vitals
## 5. Gotowość na AI (AI readiness)
## 6. Dane strukturalne (schema)
## 7. Treści i artykuły
### 7.1 Wykrycie
### 7.2 Sprawdzone artykuły
### 7.3 Najczęstsze problemy
## 8. Widoczność w wyszukiwarce i słowa kluczowe
### 8.1 Przegląd
### 8.2 Najlepsze słowa kluczowe
### 8.3 Blisko TOP (pozycje 4–20)
### 8.4 Konkurenci
### 8.5 Szanse na słowa kluczowe
## 9. Widoczność w AI
### 9.1 Wzmianki
### 9.2 Cytowane strony
### 9.3 Prompty do zdobycia
## 10. Rekomendacje według priorytetu
## 11. Proponowany zakres prac
## 12. Metodologia i źródła danych
```

What goes in each:

1. **Podsumowanie**: a verdict in one or two sentences (the biggest problem and the biggest opportunity), then three to five bullets with the deciding numbers.
2. **Karta wyników**: one table `Obszar | Metryka | Wartość | Status`, one row per front-matter area. Status is "dobrze", "do poprawy" or "krytyczne", and the text says what threshold you used.
3. **Techniczne SEO**: 3.1 pages crawled, status split, average response time, why the crawl stopped. 3.2 a table `Typ | Ważność | Strony | Znaczenie | Naprawa`, at most 15 rows, most severe first; "Znaczenie" is one plain sentence on why it matters, "Naprawa" comes from the issue's `howToFix`.
4. **Wydajność i Core Web Vitals**: mobile and desktop medians (performance, LCP, CLS, INP, TTFB), pages tested, the slowest pages. Say "nie mierzono" if Lighthouse did not run.
5. **Gotowość na AI**: score, a table of the checks (pass, fail, n/a) and the fixes with their URLs.
6. **Dane strukturalne**: coverage across crawled pages and the Organization, Breadcrumb, FAQ and HowTo results from the readiness checks.
7. **Treści i artykuły**: 7.1 articles detected, the sections they live in, average length. 7.2 a table `URL | Słowa | SEO | Czytelność | Główne problemy` plus the caveat on excluded link and image rules and the missing keyphrase. 7.3 the most common failing rules and how many articles each affects.
8. **Widoczność w wyszukiwarce**: 8.1 estimated organic traffic, keywords, backlinks, referring domains. 8.2 the top ranked keywords by traffic. 8.3 keywords in positions 4 to 20, the closest wins. 8.4 the SERP competitors. 8.5 the keyword ideas per seed with volume and difficulty.
9. **Widoczność w AI**: with AI visibility data, 9.1 mentions per platform and share of voice, 9.2 the pages AI answers cite, 9.3 the queries to win. Without it, say in one line that the data was not collected in this audit, then under 9.3 derive recommendations from the readiness results and the question-form keywords in 8.2 to 8.5.
10. **Rekomendacje według priorytetu**: the same items as `priorities`, in the same order, each with its area, action, why (the number behind it), impact and effort.
11. **Proponowany zakres prac**: three to six workstreams (for example technical fixes, performance, structured data, content refresh, keyword content, AI visibility). Each with what is included, which recommendations it covers, effort S/M/L, and what the client would get. No prices.
12. **Metodologia i źródła danych**: audit date, market, pages crawled and crawl limit, which tools produced which sections, which lookups failed, what the article check excludes, and that visibility figures are provider estimates.

### 8. Save

Call `list_reports`; if this prospect already has an audit report from this run, pass its `reportId` to replace it. Save with `save_report`, title `Audyt strony: <host>`, a one-line Polish summary, and `skill: "prospect-audit"`.

- AI Agent: pass the Markdown above as `markdown`.
- MCP clients: deliver through the `seo-report` skill, keeping the same Polish headings, order and numbers; the front matter goes into its "How this report was made" evidence block. If that skill is not available, say so and stop before writing HTML.

### 9. Reply

Reply in the user's language with: the report link (`url`), the Markdown download link (`markdownUrl`, when saved as Markdown), the verdict in one sentence, and the credits the audit used.
