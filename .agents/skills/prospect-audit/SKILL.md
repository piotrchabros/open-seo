---
name: prospect-audit
description: "Full website audit in one paid run (crawl, Core Web Vitals, images, content, accessibility, security, AI readiness, structured data, organic and AI visibility) with a Polish report of ranked findings and a proposed scope of work, stored so another agent can fix the site. The default for any request to audit a website or company (\"audyt\", \"pełny audyt\", \"audyt SEO\", a new client, a prospect, an offer). Use seo-audit only when the user explicitly asks for a short \"what to do first\" report."
---

# OpenSEO Prospect Audit

## Goal

Give an agency a complete, factual audit of a prospect's website that it can send before a sales call: what is broken, what is missing, where the site stands in search, and which workstreams would fix it. One estimate, one approval, one report.

Use this whenever the user asks to audit a website or a company, including "audyt SEO" or "pełny audyt", whether the site is a prospect or a client. Use `seo-audit` only when the user explicitly asks for a short report of the first few moves rather than a full audit.

## Project context

The project-context tools are free and shared with the app and other agents.

1. **One project per prospect.** Call `get_project_context` (or read the project block in your system prompt). If the project's website is not the prospect's domain, recommend creating a project for the prospect first, so the crawl, reports and research log stay with that prospect: `create_project` over MCP, or the Projects page in the app for the AI Agent. Continue in the current project only if the user says so.
2. The market (location and language codes) comes from the project. Every visibility number in the report is for that market.
3. Check the research log. A prospect audit run within the last 30 days is reused, not re-bought: point the user at the saved report (`list_reports`).
4. On finish, append `{ appendResearchLog: { summary: "Prospect audit: <host> (website audit <websiteAuditId>). Verdict: <conclusion>" } }` with `update_project_context`.

## OpenSEO MCP tools

- `map_links`, `read_pages` (AI Agent; free) or your own web reading (MCP clients): read the home page, navigation and sitemap before spending anything.
- `start_website_audit`: the whole audit in one call. Without `maxCostUsd` it returns a free estimate with a cost breakdown and starts nothing. With `maxCostUsd` it starts the crawl (Lighthouse on) and the AI readiness check, looks up organic visibility, runs free passive security checks, and returns a `websiteAuditId`. Everything it collects is stored under that id.
- AI visibility is part of the audit by default: up to 10 buyer prompts are written for the site and checked once in ChatGPT, Google AI Overviews and Google AI Mode, and a brand analysis follows automatically. The prompts are saved as a paused tracker, so nothing repeats.
- `get_audit_status` with the returned `siteAuditId`: waits for the crawl. Free.
- `get_website_audit` with `websiteAuditId` and `part`: the free read of the stored audit. It never starts paid work. A part returns `state: "running"` with `progress` until its data has finished.
  - `summary`: crawl, top issues with fixes, Core Web Vitals medians, AI readiness, structured data, the checked content sample (up to 15 service and article pages, each against one focus keyphrase), content-rating counts, content-structure counts (`content.structure`), security, and the lookups that failed (`errors`).
  - `details`: per-page Core Web Vitals (lab and real-user), heavy images, every page's content rating, accessibility lists and example pages per issue. Each finding has the page, the element or file, the measured value and a fix; thresholds are given once.
  - `visibility`: organic visibility (overview, TOP 3/10/50, AI Overview citations, ranked keywords, competitors, keyword opportunities), the backlink profile (`organic.backlinks`: counts, the year's gained and lost referring domains, spam score, broken backlinks, the strongest referring domains, the link texts of the strongest link from each linking domain; the first three competitors carry their own `backlinks`), the AI answers, Prompt Intelligence and Brand Analysis.
  - `pages`: every indexable page's content structure: words, H1 count and text, H2/H3 counts, heading-level skips, question headings, FAQ section, FAQPage markup and the problems found. 100 rows per call, problems first; pass `offset: nextOffset` for more until `nextOffset` is `null`. The fixes are given once in `fixes`.
  - `architecture`: internal linking (`internalLinking`: links from other crawled pages per page, the average, pages by clicks from the start page, pages with Google traffic and at most two links from other pages, other weakly linked pages, the most linked pages) and cannibalization (`cannibalization`: groups of pages competing for one phrase, each with its `reason`). `internalLinking.counted: false` means the links were not counted.
  - `findings`: section 1.2 counted on the server: `rows` (severity in Polish, area, problem, occurrences), `counts` per severity, the summary `line`, and `areas` (the most severe finding per area). It uses one source per signal, so a problem never appears twice with two numbers.
- Pictures: in `details`, each contrast item, heavy image and image without alt text has `image`, a path such as `images/kontrast-3f9a1c2b7e.webp` (the element cropped from the page screenshot, or a thumbnail), or `null` when there is none. Show a picture with `![opis](<image>)`, the path copied exactly. Saving the report embeds the pictures and sending it to the CRM carries them along; a path the audit does not have is refused.
- `list_site_audits` (MCP clients): each crawl row has a `websiteAuditId` when it was part of a website audit. Use it to find an older audit.
- `get_audit_issues` with the `siteAuditId`: the full, paged list of pages for one issue type. Free.
- `list_reports`, `save_report`, `get_report`. The AI Agent saves Markdown; MCP clients save HTML through the `seo-report` skill.
- `create_action`: only after the report is saved and the user says yes (step 9).
- `send_report_to_crm` (AI Agent only, when the tool is listed): only after the report is saved and the user gives the CRM link (step 9).

Never call `set_ai_visibility_schedule`, `run_ai_visibility_check` or `run_brand_analysis` in this skill. The audit already ran the one check and the brand analysis inside its single approval; weekly monitoring is a separate decision for the user.

Never run `check_schema_markup` or other project-bound site tools against a prospect's domain from a different project.

## Workflow

### 1. Resolve the project

Apply "One project per prospect" above before anything else. Call `list_reports` and stop if a recent prospect audit already exists for this site.

### 2. Read the site (free)

With `map_links` and `read_pages`, read the home page, the main navigation and the sitemap. Write down:

- what the business sells and to whom, and the brand name as the site writes it;
- `pageUrls`: up to 10 URLs for the AI readiness check: home page, the main service or product pages, one category page, two or three articles;
- `seedKeywords`: up to 3 short, real search phrases for the main offer, in the market's language. The first two also become the topics of the AI prompts;
- `competitors`: up to 3 competitor domains. AI answers are checked for them; with none, the top search competitors are used;
- whether the site needs a browser to render (an empty page without JavaScript); set `renderJavaScript` only then, it costs extra per page;
- three to six observations for section 10: is it clear in the first screen what the company does, is the navigation readable, are there clear calls to action and contact details, do pages answer questions directly, is the text in the HTML or only in images and scripts.

When the project is the prospect's own project, save what you learned before the estimate with one `update_project_context` call: `business_overview` if it is empty, and `addCompetitors` if the project has no competitors. The AI prompts are written from this context.

### 3. Estimate

Call `start_website_audit` without `maxCostUsd`, with the inputs from step 2. The estimate is free and starts nothing; it is not an approval.

- Leave `includeAiVisibility` at its default. Set it to `false` only when the user asks to skip AI visibility.
- Parts marked `billedAsUsed` (the AI model and the brand analysis) are estimates charged as they run; they are not part of `providerUsd`.
- Read `notes`. "AI visibility is skipped: …" means that part will not run, and why: the project's website is not the audited site, its Prompt Tracking has no active prompts, or the server has no AI model or DataForSEO key. The rest of the audit still runs. Carry the reason into the report. When the project already tracks AI visibility, the audit is not skipped: it checks the tracked prompts once more, priced in the estimate, followed by a brand analysis.

### 4. One approval

Call `start_website_audit` again with the same inputs and `maxCostUsd` set to the estimate's `providerUsd`. That is the only paid call.

- In the AI Agent, make this call in the same turn as the estimate, without asking in text first: the call itself shows the user an approval card with the cost breakdown, and the audit starts only when they press Approve. The card is the approval. Never tell the user to approve a card you have not called.
- Over MCP, state the total and the main parts of the breakdown in one or two lines and wait for the user's yes before this call.

If it is refused because the cost rose, estimate again and state the new price; do not raise the cap yourself. If the site refused the crawler, report the reason and stop.

Keep the `websiteAuditId`. The start result also carries the organic visibility, security and `errors`, but nothing lives only there: all of it can be read back later.

### 5. Wait

Call `get_audit_status` with the `siteAuditId` until the crawl has finished. A crawl of 100 pages takes a few minutes. The AI check usually finishes a few minutes after the crawl, and the brand analysis after that.

If a turn ends before the audit finishes and the user comes back (for example "is the audit done?"), resume here and carry the workflow through steps 6 to 9 in that turn. A summary of the results is not the deliverable; the saved report is.

### 6. Read all six parts

Call `get_website_audit` with the `websiteAuditId` in this order: `part: "summary"`, `part: "details"`, `part: "visibility"`, `part: "pages"`, `part: "architecture"`, `part: "findings"`.

- Page through `pages` before writing: call it again with `offset: nextOffset` until `nextOffset` is `null`, so 7.5 is written from every page, not from the first 100.
- `state: "running"` on summary, details, pages, architecture or findings: wait with `get_audit_status` and call again. Findings waits for the visibility part too.
- `state: "running"` on visibility: the AI answers or the brand analysis are still being collected. Call it again, up to five times. If it is still running, tell the user what `progress` says and finish the report when they next ask; do not write the report from a running part.
- In the visibility part a `null` section comes with a note (`aiVisibilityNote`, `promptIntelligenceNote`, `brandAnalysisNote`) that says why.

### 7. Write the report

Write the whole report in Polish: headings, prose, table headers and labels. Only the front-matter keys stay in English. The tools' fix hints are English; translate them.

- **No raw tool values in the text.** The reader is the client, not a developer. Translate every enum and field value: `green`/`orange`/`red` are "dobrze", "do poprawy", "słabo"; `no_data` and `error` take the wordings under "Not checked is not zero"; `true`/`false` are "tak"/"nie". Never write field names (`location_code`, `perEngine`, `seed`, `providerUsd`), tool names or the app's menu names (Prompt Tracking is "monitoring odpowiedzi AI"). The market is the country and language in words ("Polska, język polski"), not codes. Keep the raw values only in the front matter.

- **No placeholders, no empty items.** Never write a bracketed note such as "[DANE: …]", "TODO" or "Brak pozycji". A missing value is "brak danych" with the reason; a table or list with nothing in it is left out, with one sentence saying why. Saving refuses a report with a placeholder or an untranslated tool value in a table cell.
- **Every number is copied from a tool output** (the six parts or the start result). The tools already round them (milliseconds to whole numbers, CLS to three decimals, sizes to KB, keyword traffic to one decimal). Do not round differently, recompute medians, or fill a gap with a guess. A missing value is `null` in the front matter and "brak danych" in the text, with the reason (lookup failed, not collected, not applicable).
- **Not checked is not zero.**
  - A section named in `errors` says the lookup failed.
  - `accessibility.pagesChecked: 0` means contrast and unnamed controls were not checked: write "nie sprawdzano", never "brak błędów". The count of images without alt text comes from the crawl and stays valid.
  - `coreWebVitals.fieldDataConfigured: false`: real-user data was "nie sprawdzano". A metric set with `status: "no_data"`: "brak danych z prawdziwych sesji" (too little traffic in the Chrome UX Report). `status: "error"`: "brak danych (błąd odczytu)".
  - `null` in `content.structure` counts, or in a page's `h1Text`, `faqSection` or `faqSchema`: the audit was made before these signals were collected. Write "nie sprawdzano", never 0 or "nie".
  - `keyphrase: null` on a checked page: "brak frazy (nie dało się jej ustalić)"; the keyphrase rules were not judged for that page.
  - `security: null`: the security checks did not run. `wordpress: null`: WordPress was not detected, so 12.2 says so in one line.
- **State the samples.** Lighthouse runs on a sample of pages (`pagesTested`, `pagesChecked`), and each check lists at most 10 items per page, so the image and accessibility lists are examples, not the full site. The content check covers the pages in `content.checked` (at most 15). The content rating covers the pages counted in `rated`, and the structure counts the pages in `content.structure.pages`. The AI check is `promptCount` prompts, asked once.
- Never invent revenue, conversion rates, traffic gains or prices. Visibility figures are provider estimates, not measured visits; say so once in the methodology.
- Security findings say only what public URLs show. Never write that the site is hacked or vulnerable. The certificate date comes from public Certificate Transparency logs; the server may use a different certificate.
- Scope work as workstreams with effort S, M or L (S: up to a few days, M: one to three weeks, L: longer or ongoing). No prices and no hours.
- Content checks: link and image rules (`excludedRules`) could not be checked from the page text. Say this under 7.2 so nobody reads a missing link score as a pass or a fail. Each page is checked against one focus keyphrase, and `keyphrase.source` says where it came from:
  - `ranking`: the page's top-traffic keyword from the audit's organic data. Write "fraza z rankingu, poz. X" with `keyphrase.position`.
  - `h1` or `title`: taken from the page's H1 or title, because the audit's organic data has no ranking keyword for the page. Say this is an assumption, not the phrase the client chose.
  - `keyphrase.inH1: null` with source `h1` means "nie dotyczy" (the phrase is the H1); with another source it means the page has no H1.
- Keep the whole document under 35,000 characters. Cut table rows before cutting findings, and say when a table is cut.
- Plain, calm tone. Gloss each term of art on first use (canonical, structured data, Core Web Vitals, crawl, prompt).

#### Front matter

The report starts with this front matter, with exactly these keys:

```yaml
---
openseo_report: website-audit
schema_version: 2
website_audit_id: <websiteAuditId>
site: <host>
audited_at: <YYYY-MM-DD>
market:
  location_code: <project location code>
  language_code: <project language code>
pages_crawled: <crawl.pagesCrawled>
findings: # copied from the findings part's counts
  critical: <counts.critical>
  high: <counts.high>
  medium: <counts.medium>
  low: <counts.low>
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
  images_savings_kb: <images.totalSavingsKb, or null>
  field_data: <true when an origin metric set has status ok; false when no_data; null when not configured>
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
  pages_checked: <content.checked length>
  keyphrase_from_ranking: <checked pages with keyphrase.source ranking>
  seo_green: <checked pages with seo green>
  seo_orange: <checked pages with seo orange>
  seo_red: <checked pages with seo red>
  pages_rated: <content.rating.rated>
  pages_good: <content.rating.good>
  pages_average: <content.rating.average>
  pages_poor: <content.rating.poor>
content_structure: # counts are null when not checked
  pages: <content.structure.pages>
  missing_h1: <content.structure.missingH1>
  multiple_h1: <content.structure.multipleH1>
  heading_skips: <content.structure.headingSkips>
  no_subheadings: <content.structure.noSubheadings>
  faq_sections: <content.structure.faqSections>
  faq_schema: <content.structure.faqSchemas>
  faq_without_schema: <content.structure.faqWithoutSchema>
visibility:
  organic_traffic_est: <organic.overview.organicTraffic>
  organic_keywords: <organic.overview.organicKeywords>
  top3: <organic.overview.top3>
  top10: <organic.overview.top10>
  top50: <organic.overview.top50>
  ai_overview_citations: <organic.aiOverview.citedKeywords>
backlinks: # null when the backlink lookup failed
  backlinks: <organic.backlinks.backlinks>
  referring_domains: <organic.backlinks.referringDomains>
  domain_rank: <organic.backlinks.rank>
  spam_score: <organic.backlinks.spamScore>
  referring_domains_year_ago: <organic.backlinks.year.referringDomainsYearAgo>
  broken_backlinks: <organic.backlinks.brokenBacklinks>
internal_linking: # null when internalLinking.counted is false
  average_inbound: <internalLinking.averageInbound>
  weak_important_pages: <internalLinking.weakImportantCount>
  few_links_pages: <internalLinking.fewLinksCount>
cannibalization:
  groups: <cannibalization.count>
  pages: <cannibalization.pages>
accessibility: # contrast_errors and unnamed_controls are null when pages_checked is 0
  pages_checked: <accessibility.pagesChecked>
  contrast_errors: <accessibility.contrast.count>
  images_without_alt: <accessibility.imagesWithoutAlt.count>
  unnamed_controls: <accessibility.unnamedControls.count>
security: # null when the checks did not run; WordPress keys are null when it was not detected
  https: <security.https.served>
  certificate_expires: <security.certificate.notAfter as YYYY-MM-DD>
  wordpress: <true | false>
  wordpress_version_site: <wordpress.versionOnSite>
  wordpress_version_latest: <wordpress.latestVersion>
  wordpress_version_exposed: <wordpress.versionExposed>
  plugins_outdated: <wordpress.outdatedPlugins>
  plugins_closed: <wordpress.closedPlugins>
  xmlrpc_enabled: <wordpress.xmlrpcEnabled>
  debug_log_exposed: <wordpress.debugLogExposed>
ai_visibility: # null when the AI check did not run
  checked_at: <aiVisibility.checkedAt as YYYY-MM-DD>
  prompts_checked: <aiVisibility.promptCount>
  engines: <aiVisibility.engines, for example [chatgpt, google_ai_overview, google_ai_mode]>
  answers: <aiVisibility.coverage.completed>
  brand_mentions: <mentions of the brand with own true>
  brand_citations: <citations of the brand with own true>
  per_engine: # one key per engine in perEngine
    chatgpt: { answers: <answers>, mentions: <ownMentions>, citations: <ownCitations> }
  top_competitor: <the brand with own false and the most mentions, or null>
prompt_intelligence: # null when promptIntelligence is null
  prompts_rated: <promptIntelligence.rated>
  healthy: <health.healthy>
  average: <health.average>
  weak: <health.weak>
  least_covered_stage: <leastCoveredStage>
brand_analysis: # null when brandAnalysis is null
  gap_topics: <topics length>
  statements: <statements length>
  brand_mentioned: <brandMentioned>
priorities:
  - id: P1
    area: <technical | performance | ai_readiness | structured_data | content | visibility | ai_visibility | accessibility | security | ux>
    action: <one line, in Polish>
    impact: <high | medium | low>
    effort: <S | M | L>
---
```

The two percentages are the only computed values; counting rows (issue types per severity, checked pages per SEO color or keyphrase source) and adding the error status counts are allowed. The findings counts are copied from the findings part, never recounted. Everything else is copied.

Include at least one priority for every impact level the findings cover: high-impact priorities are the 30-day stage, medium the 60-day stage and low the 90-day stage of the plan the CRM draws, and a stage with no priority prints empty. Write three to seven priorities.

#### Headings

Then these headings, in this order, numbered exactly so:

```markdown
# Audyt strony: <host>

## 1. Podsumowanie
### 1.1 Najważniejsze wnioski
### 1.2 Znalezione niezgodności
## 2. Karta wyników
## 3. Techniczne SEO
### 3.1 Przegląd crawla
### 3.2 Problemy
### 3.3 Linkowanie wewnętrzne
## 4. Wydajność i Core Web Vitals
### 4.1 Mediany
### 4.2 Wyniki dla stron
### 4.3 Nieoptymalne obrazy
## 5. Gotowość na AI (AI readiness)
## 6. Dane strukturalne (schema)
## 7. Treści i artykuły
### 7.1 Wykrycie
### 7.2 Sprawdzone strony (usługi i artykuły)
### 7.3 Najczęstsze problemy
### 7.4 Ocena treści wszystkich stron
### 7.5 Struktura treści
### 7.6 Kanibalizacja treści
## 8. Widoczność w wyszukiwarce i słowa kluczowe
### 8.1 Przegląd
### 8.2 Najlepsze słowa kluczowe
### 8.3 Blisko TOP (pozycje 4–20)
### 8.4 Konkurenci
### 8.5 Szanse na słowa kluczowe
### 8.6 Profil linków
## 9. Widoczność w AI
### 9.1 Sprawdzone prompty
### 9.2 Wzmianki i cytowania
### 9.3 Marka na tle konkurentów
### 9.4 Cytowane źródła
### 9.5 Prompty do zdobycia
### 9.6 Inteligencja promptów
### 9.7 Analiza marki
## 10. Doświadczenie użytkownika i przyjazność dla AI
## 11. Dostępność cyfrowa
### 11.1 Błędy kontrastu
### 11.2 Obrazy bez tekstu alternatywnego
### 11.3 Linki i przyciski bez dostępnej nazwy
## 12. Bezpieczeństwo
### 12.1 Certyfikat SSL
### 12.2 WordPress i wtyczki
### 12.3 Inne kontrole
## 13. Rekomendacje według priorytetu
## 14. Proponowany zakres prac
## 15. Metodologia i źródła danych
```

Write 9.6 only when `promptIntelligence` is not null and 9.7 only when `brandAnalysis` is not null. Leave an omitted one out entirely and do not renumber: a report may go from 9.5 to 9.7, or end section 9 at 9.5.

#### Section 1.2

1.2 is copied from the `findings` part: its `line` above the table as written, then one table `Ważność | Obszar | Problem | Wystąpienia` with one row per entry of `rows`, in the same order, with `label`, `area`, `problem` and `occurrences`. Do not add, merge, split or recount rows, and do not write findings of your own here: the server maps every signal to a severity once (for example, crawl issues by their severity, one row per performance band, one row for images without alt text across the crawl, a Lighthouse check that hit an error page as a high finding), so the line, the table and the front matter always agree. Saving refuses a report where they do not.

#### What goes in each section

1. **Podsumowanie**: 1.1 a verdict in one or two sentences (the biggest problem and the biggest opportunity), then three to six bullets with the deciding numbers, one of them about AI visibility. 1.2 as above.
2. **Karta wyników**: one table `Obszar | Metryka | Wartość | Status`, one row per front-matter area. Status is the most severe finding of that area in the findings part's `areas`, in the same words as 1.2 ("krytyczny", "wysoki", "średni", "niski"); "w normie" when the area has no finding; "nie sprawdzano" when it was not checked. The areas map to rows so: Techniczne SEO, Meta dane and Indeksacja to the crawl and technical rows; Linkowanie to the internal linking row; Profil linków to the backlinks row; the cannibalization row is "średni" when 1.2 has the cannibalization finding, else "w normie"; Wydajność to performance and Core Web Vitals; Treść to content; Dostępność, Bezpieczeństwo and Widoczność w AI to theirs. Never judge a status yourself from a threshold: a metric the summary calls high must not be "krytyczne" in the scorecard.
3. **Techniczne SEO**: 3.1 pages crawled, status split, average response time, why the crawl stopped. When the average response time and the Lighthouse TTFB median both appear in the report, explain the difference in one or two sentences: the crawl measures the time to the first response of every crawled page, at the first visit, often before the server has the page in its cache and with several pages requested at once; Lighthouse measures TTFB only on the sampled pages, one at a time, and often gets a cached page. So the crawl's average shows what a first visitor and a search robot wait on a less visited page, and the TTFB median shows the best case. When the findings include "Strona zwróciła błąd podczas testu Lighthouse" and the crawl found no 5xx, say that the site answered with errors during the tests, so the errors come and go and the crawl did not happen to hit them. 3.2 a table `Typ | Ważność | Wystąpienia | Znaczenie | Naprawa`, at most 15 rows, most severe first. "Wystąpienia" is the issue's `count` (pages, or links for link issues), "Znaczenie" one plain sentence on why it matters, "Naprawa" the issue's `howToFix`. Under the table give one or two example pages for the top issues from `issueExamples`. 3.3 from `architecture.internalLinking`: one paragraph with the average number of links from other pages (`averageInbound`) and why it matters (internal links pass strength between pages and lead visitors and search robots to them). A table `Kliknięcia od strony głównej | Strony` from `depth`: `clicks` 4 is "4 i więcej", null is "tylko w mapie witryny". Then `URL | Linki z innych stron | Kliknięcia | Fraza | Pozycja | Ruch` for `weakImportantPages`, with `weakImportantCount` (the same number as its 1.2 row), then `URL | Linki z innych stron | Kliknięcia` for `fewLinks` with `fewLinksCount`, then the most linked pages (`mostLinked`) in one sentence. Pages nothing links to are the orphan pages of 3.2; do not list them again. The fix in one or two sentences: link to these pages from the body text of related pages with descriptive link text, and from category or hub pages. With `counted: false` write that the links between pages were not counted ("nie sprawdzano") and give only the depth table.
4. **Wydajność i Core Web Vitals**: 4.1 mobile and desktop medians (performance, LCP, CLS, INP, TTFB) and pages tested. 4.2 a table `URL | Urządzenie | Wynik | FCP | LCP | TBT | CLS | SI | Prawdziwe sesje` with every page in `coreWebVitals.pages`, the mobile row ("telefon") before the desktop row ("komputer") of each URL, worst mobile score first; the thresholds from `thresholds` named once and the `failing` metrics marked. Then the checks in `failedRuns`, one line each with the URL, the device and the reason: `page_error` "strona zwróciła stronę błędu (np. błąd 500) albo nie odpowiedziała", `timeout` "strona nie wczytała się w czasie testu", `other` "test się nie udał"; each failed once more before it was given up; "Prawdziwe sesje" is the page's real-user LCP, INP and CLS, or the not-checked wording above. Add the origin's real-user result in one line. Under the table explain each metric once in plain Polish, one line each: FCP (First Contentful Paint) – kiedy na ekranie pojawia się pierwszy tekst lub obraz; LCP (Largest Contentful Paint) – kiedy wyświetla się największy element widoczny na ekranie, zwykle główne zdjęcie lub nagłówek; TBT (Total Blocking Time) – jak długo skrypty blokują stronę, zanim zacznie reagować na kliknięcia; CLS (Cumulative Layout Shift) – jak bardzo elementy przeskakują podczas ładowania; SI (Speed Index) – jak szybko wypełnia się widoczna część strony; INP (Interaction to Next Paint) – jak szybko strona reaguje na kliknięcie u prawdziwych użytkowników; TTFB (Time to First Byte) – ile czasu mija do pierwszej odpowiedzi serwera. 4.3 a table `Podgląd | Plik | Strona | Rozmiar (KB) | Możliwa oszczędność (KB)` from `image`, `sizeKb` and `savingsKb`, at most 10 rows; "Podgląd" is `![miniatura](<image>)`, or "—" when `image` is null; largest saving first, then the total from `totalSavingsKb` (in MB when it is over 1024 KB, as KB / 1024 with one decimal) and the number of images. Say "nie mierzono" if Lighthouse did not run.
5. **Gotowość na AI**: score, a table of the checks (pass, fail, n/a) and the fixes with their URLs.
6. **Dane strukturalne**: coverage across crawled pages and the Organization, Breadcrumb, FAQ and HowTo results from the readiness checks.
7. **Treści i artykuły**:
   - 7.1 articles detected, the sections they live in, average length.
   - 7.2 the pages in `content.checked` (at most 15) in two tables. First `URL | Typ | Słowa | Fraza kluczowa | Źródło frazy | SEO | Czytelność`: "Typ" is usługa, artykuł or strona (`kind` service, article, page); "Źródło frazy" is "ranking (poz. X)", "H1" or "tytuł"; "SEO" and "Czytelność" are "dobrze", "do poprawy" or "słabo". Then `URL | Gęstość | Tytuł | H1 | Wstęp | Śródtytuły | Meta opis | Adres URL` for the keyphrase: "Gęstość" is `keyphrase.density` in %, the other columns are `inTitle`, `inH1`, `inIntroduction`, `inSubheadings`, `inMetaDescription` and `inSlug` written "tak" (green or true), "częściowo" (orange), "nie" (red or false) and "—" (na or null). Words, not symbols: the PDF's fonts do not have every check mark. A page with `keyphrase: null` gets "brak frazy" in the second table. Under the tables the caveat on excluded link and image rules and on the keyphrase source.
   - 7.3 the most common failing rules from `commonIssues`, how many pages each affects (`pages`) and its target (`target`), with rule ids translated to plain Polish.
   - 7.4 the counts of good, average and poor pages, the rule in one sentence (poor: under 300 words or no links from the body text; good: at least 600 words, two question headings and three links from the body text; the rest average), then a table `URL | Słowa | Odpowiedzi na pytania | Linki w treści | Ocena`, at most 25 rows, poor first.
   - 7.5 one paragraph with the counts from `content.structure`: pages without an H1, with more than one H1, with skipped heading levels, without subheadings, with question headings, with an FAQ section, with FAQPage markup, and FAQ sections without the markup. Then a table `URL | Słowa | H1 | Treść H1 | H2/H3 | Przeskoki nagłówków | Pytania | Sekcja FAQ | Schema FAQPage` from the `pages` part, at most 25 rows, pages with problems first, and the `fixes` for the problems shown, translated once under the table. A `null` value is "nie sprawdzano".
   - 7.6 from `architecture.cannibalization`: one sentence on what it is (several pages of the site compete for one phrase, so Google splits their strength and may show the weaker one), the number of groups (`count`, as in 1.2) and of pages (`pages`), then a table `Fraza | Powód | Strony` with every group in `groups`. "Powód" is "kilka stron w wynikach Google" (`ranking`), "inna strona ma tę frazę w tytule lub H1" (`targeting`) or "ten sam nagłówek H1" (`same_h1`); "Strony" lists each URL, with its position when it has one ("/maszyny/ (poz. 8)"), separated by commas. Then the fix in two or three sentences: choose one page per phrase, merge or redirect (301) the duplicates, give the other pages a different focus and link them to the chosen page. Say once that the groups are signals from the audit's keyword data and headings, to confirm before merging pages. With `count` 0 write that no competing pages were found among the `keywordsChecked` keywords and the crawled pages.
8. **Widoczność w wyszukiwarce**: 8.1 estimated organic traffic, keywords, TOP 3, TOP 10 and TOP 50 counts, with one line saying they come from the provider's keyword index, which leaves out many low-volume and brand phrases, so other tools may count more (when `organicKeywords` is `0`, say plainly that the site ranks for no keyword in the top 100 of Google's index for this market, which is itself a key finding for the offer, and lean on 8.5 keyword ideas and the content and AI sections; it is not missing data), "cytowania w AI Overviews (szacunek)" with up to 10 cited keywords, backlinks, referring domains. When `aiOverview` is `null` or `citedKeywords` is `0` but the AI check's `perEngine` row for `google_ai_overview` has `ownCitations` above 0, write both: the index estimate (or "brak w indeksie dostawcy") and "w naszym sprawdzeniu strona była cytowana w X odpowiedziach AI Overviews na Y" with those two numbers from `perEngine`. 8.2 the top ranked keywords by traffic. 8.3 keywords in positions 4 to 20, the closest wins. 8.4 a table `Domena | Wspólne słowa kluczowe | Śr. pozycja | TOP 3 | TOP 10 | TOP 50`; rank counts exist for the first five competitors only. Marketplaces, directories, social and video sites (Allegro, OLX, YouTube and the like) are left out of this list, so say once that it lists businesses competing for the same searches. 8.5 a table `Fraza wyjściowa | Słowo kluczowe | Wolumen | Trudność (KD)` with the keyword ideas per seed (a missing value is "brak danych"); ideas that share too few words with the seed are already left out, so a seed may list fewer than 15. 8.6 from `organic.backlinks`: a short paragraph with backlinks, referring domains and the domain rank (`rank`, 0 to 100), the referring domains a year ago and how many were gained and lost (`year`), and what the trend means; the spam score in plain words (under 30 is low); broken backlinks as links from other sites to addresses that no longer exist, worth redirecting. A table `Domena | Linki | Ranga domeny | Spam score | Od` from `topReferringDomains`. A table `Tekst linku | Domeny | Dofollow` from `anchorSample.anchors`, saying once that it covers the strongest link from each of `anchorSample.domains` linking domains, with the dofollow share (`dofollowDomains` of `domains`); an empty anchor is "link bez tekstu (np. obraz)". Judge the mix in one sentence: brand and address anchors are natural, many exact-phrase anchors look unnatural. Then `Domena | Domeny odsyłające | Linki | Ranga domeny` with the audited site first and every competitor that has `backlinks`. When `anchorSample` is null, say the link texts could not be read. When `organic.backlinks` is null, write "nie sprawdzano" and leave out the tables.
9. **Widoczność w AI**:
   - 9.1 the method in one sentence (how many prompts, written for this site, asked once on which date, in which engines), then the prompts with their topic.
   - 9.2 a table `Silnik | Odpowiedzi | Wzmianki marki | Cytowania strony` from `perEngine`, and the coverage (answers collected, failed, without an answer).
   - 9.3 a table `Marka | Wzmianki | Cytowania | Śr. pozycja` from `brands`, the prospect's row first.
   - 9.4 a table `Domena | Typ | Odpowiedzi` from `topSources`, at most 10 rows; "Typ" is własna, konkurent or inna.
   - 9.5 the prompts where competitors are mentioned and the brand is not, with who is mentioned.
   - 9.6 (optional) the counts of healthy, average and weak prompts, the most common weakness, the least covered funnel stage, and the prompts by priority.
   - 9.7 (optional) a table `Temat | Lider | Luka | Dlaczego lider wygrywa | Dlaczego marka jest pomijana`, then the conflicting statements with what each contradicts.
   - When the project already tracks AI visibility, the audit checked the prompts from that monitoring again: 9.1 says the questions come from the project's ongoing monitoring of AI answers, and 9.2 to 9.7 are written as usual. In 14, propose expanding the monitored prompts instead of starting weekly monitoring. An older audit may instead carry an `aiVisibilityNote` saying it read the latest finished check from that monitoring; then 9.1 gives that check's date (`checkedAt`) and 9.7 is left out.
   - If the AI check did not run or failed, 9.1 says so with the reason from the note, 9.2 to 9.4 are left out, and 9.5 gives recommendations from the readiness results and the question-form keywords in 8.2 to 8.5.
10. **Doświadczenie użytkownika i przyjazność dla AI**: three to six bullets from the pages you read in step 2 and the audit's facts, opened with one line saying this is an expert assessment, not a measurement. No numbers that are not in a tool output.
11. **Dostępność cyfrowa**: the pages checked first. 11.1 `Strona | Element | Zrzut ekranu | Kontrast | Wymagany`; "Zrzut ekranu" is `![zrzut elementu](<image>)`, or "—" when `image` is null. 11.2 the count across the crawl and the number of pages (`imagesWithoutAlt.count` and `pages`, the same numbers as the 1.2 row), then `Podgląd | Strona | Obraz`, at most 15 rows, "Podgląd" as in 4.3. 11.3 `Strona | Rodzaj | Element`. With `pagesChecked: 0`, 11.1 and 11.3 say "nie sprawdzano".
12. **Bezpieczeństwo**: 12.1 HTTPS active or not, the certificate's expiry date and days left, with the Certificate Transparency caveat. 12.2 the WordPress version on the site against the current one, the counts of outdated plugins and plugins closed on WordPress.org, and a table `Wtyczka | Wersja | Aktualna | Status`, at most 20 rows; a plugin "not in directory" is usually a premium plugin, not a removed one. 12.3 a table `Sprawdzenie | Wykryto` for XML-RPC, public `debug.log`, visible WordPress version and the HTTP to HTTPS redirect.
13. **Rekomendacje według priorytetu**: the same items as `priorities`, in the same order, each with its area, action, why (the number behind it, as 1.2 states it), impact and effort.
14. **Proponowany zakres prac**: three to seven workstreams (for example technical fixes, performance and images, accessibility, security and updates, structured data, content and internal linking, link building, AI visibility). Each with what is included, which recommendations it covers, effort S/M/L, and what the client would get. When the AI check ran, propose "Monitoring widoczności w AI (co tydzień)" as its own workstream: effort S, ongoing, the same prompts checked weekly. No prices.
15. **Metodologia i źródła danych**: audit date, market, pages crawled and crawl limit, which tools produced which sections, the samples, which lookups failed or were not checked, what the content check excludes and where its keyphrases come from, that visibility and backlink figures are provider estimates, that internal links are counted between the crawled pages only, that cannibalization groups come from the audit's ranked keywords and the crawled titles and H1s, and that the AI answers were checked once: the prompts are saved as a paused tracker and weekly monitoring is a separate service.

### 8. Save

Call `list_reports`; if this prospect already has an audit report from this run, pass its `reportId` to replace it. Save with `save_report`, title `Audyt strony: <host>`, a one-line Polish summary, `skill: "prospect-audit"` and `websiteAuditId`, which links the report to the stored audit.

- AI Agent: pass the Markdown above as `markdown`.
- MCP clients: deliver through the `seo-report` skill, keeping the same Polish headings, order and numbers; the front matter goes into its "How this report was made" evidence block. If that skill is not available, say so and stop before writing HTML.

### 9. Reply

Reply in the user's language with:

- the report link (`url`) and the Markdown download link (`markdownUrl`, when saved as Markdown);
- the verdict in one sentence and the credits the audit used;
- the `websiteAuditId`, with one line for whoever fixes the site: `get_website_audit` with that id and `part: "details"` lists every finding with its page, element, measured value, threshold and fix, `part: "pages"` lists every page's heading and FAQ problems, and `get_audit_issues` lists every page of one crawl issue;
- an offer, not an action: "Mogę dodać 5 najważniejszych priorytetów do Działań (Actions)". Only when the user says yes, call `create_action` once for each of P1 to P5, with the affected pages as targets. It is free. Do not offer it when the project is not the prospect's own project.
- when `send_report_to_crm` is in your tools, a second offer: "Mogę wysłać raport do CRM — podaj link do deala, leada, kontaktu lub firmy." Call it only with a link the user gave in this conversation; never guess or reuse one. The approval card is the confirmation.
