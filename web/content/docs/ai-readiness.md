---
title: "AI Readiness"
description: "Check whether your pages are easy for AI assistants to find, read and cite, and see exactly what to fix."
---

An AI readiness audit checks up to 25 of your pages against eight checks that affect whether AI assistants can find, read and cite them. Each failed check comes with a fix you can act on. The checks are fixed rules, not an AI opinion, so the same page gets the same result every time.

## Run an audit

1. Open **AI Readiness** in the project sidebar, under My Site.
2. Click **Add audit**.
3. Enter the pages to check under **Page URLs, one per line**. You can add up to 25. Duplicates are removed.
4. Click **Start audit**.

The page refreshes on its own while the audit runs. Results appear in the **Results** table, with one row per URL.

## What the checks mean

Each check shows **Pass**, **Fail**, or a dash when it doesn't apply to that page.

| Check        | Applies to                                                                                  | How to pass                                                                                                                      |
| ------------ | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| HowTo        | Pages with an ordered list under a "how to" or "step by step" heading, or with HowTo markup | Add HowTo structured data with the steps                                                                                         |
| Organization | Your home page and about or company pages                                                   | Add Organization (or business-type) structured data with a name                                                                  |
| Breadcrumb   | Every page except the home page                                                             | Add BreadcrumbList structured data with items                                                                                    |
| FAQ          | Pages with at least two question headings, or with FAQPage markup                           | Add FAQPage structured data with at least one question that has an accepted answer                                               |
| Structure    | Every page                                                                                  | Use exactly one h1, skip no heading levels, include at least one list or table, and keep the first paragraph to 60 words         |
| AI crawl     | Every page                                                                                  | Don't use `noindex`, and let GPTBot, OAI-SearchBot, ClaudeBot and PerplexityBot in through `robots.txt` (a missing file is fine) |
| Authority    | Every page                                                                                  | Show at least three of: an author, a published or modified date, links to at least two other sites, an about or contact link     |
| Style        | English or Polish pages with at least 50 words                                              | Write at a reading age of 15 to 18                                                                                               |

Only JSON-LD structured data is read. Microdata and RDFa are ignored, so a page that uses them can still show as failing the markup checks.

The four markup checks (HowTo, Organization, Breadcrumb and FAQ) link to the [Schema](/docs/schema-markup) page, where you can generate the missing markup and re-check it.

## Read the results

- **Score** is the checks a page passed out of the checks that apply to it, for example 5/7 (71%).
- **Reading age** is estimated from sentence and word length. For English it is the Flesch-Kincaid grade plus 5. For Polish it is the Gunning FOG index plus 6. Other languages are marked as not applicable. The target is 15 to 18, the range most readers handle comfortably.
- **Q/A style** is the share of headings phrased as questions. It is for information only and doesn't affect the score.
- Click a row to open the fixes for that page, grouped under each check. A page that passes everything shows **No fixes needed**.
- The summary cards above the table cover your latest result for each URL: **Passed checks**, **Most common gap** and **Average reading age**.

Use the export button to send results to Google Sheets, or download them as CSV or JSON.

### When a page "Could not be checked"

A row reads **Could not be checked** when OpenSEO couldn't read the page. The reason is shown next to it:

- The address points to a private or blocked host.
- Too many redirects (more than 5).
- The site blocked the request (bot protection).
- The site rate-limited the request.
- The page returned an HTTP error.
- The URL is not an HTML page.
- The page took too long to respond (over 15 seconds).
- Could not connect to the page.

Pages over 1 MB of HTML are cut off. The audit identifies itself as `OpenSEO-Audit/1.0`, so allow that name in your firewall if bot protection is the reason.

### JavaScript-only pages

Some sites send an empty shell and build the page in the browser. OpenSEO loads these in a browser once before checking them. If it can't render the page, or you're out of credits, the row reads **Could not be checked: The page builds its content with JavaScript, so it could not be checked.** You aren't charged for that page.

## History

Under **History**, search past audits by URL. Each row shows the date, status (Queued, Running, Completed or Failed), number of URLs, duration and checks passed. Click one to reopen its results. The list shows your last 50 audits.

## Credits and limits

Hosted OpenSEO gives each plan a monthly allowance of URLs to check. It counts one URL per page, resets on the 1st of each month (UTC), and shows as **{used} / {limit} URLs this month** on the page.

| Plan      | URLs per month |
| --------- | -------------- |
| Free/Base | 5              |
| Pro       | 25             |
| Agency    | 100            |

URLs that can't be checked give their allowance back. Reading a page needs no credits. The one exception is rendering a JavaScript-only page, which costs about 1 to 4 credits (roughly $0.001 to $0.004) per page on hosted OpenSEO.

## Use your assistant

With [OpenSEO MCP](/docs/mcp), your agent can run an audit with `run_ai_readiness_audit` and read results with `get_ai_readiness_audit`. Reading is free. Running uses your monthly allowance.

## Self-hosting

Self-hosted OpenSEO has no monthly allowance, and the checks need no API keys. To check JavaScript-only pages, set a Context.dev key in `CONTEXT_API_KEY`. Without it, those pages show as could not be checked. See [self-hosting](/docs/self-hosting).
