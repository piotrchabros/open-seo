---
title: "Schema markup"
description: "Check the structured data on your pages, generate the markup that's missing, and confirm it once you've added it."
---

Schema markup is structured data in a page's code that tells search engines and AI assistants what the page is about: your company, your articles, your FAQs. This page helps you check what your site has, generate the markup it lacks, and confirm it's live after you add it. Checking and generating use no credits, except when a JavaScript-only page has to be rendered.

## The loop

Open **Schema** in the project sidebar, under My Site. A stepper at the top shows the four steps: **Check**, **Generate**, **Deploy**, **Re-check**. Dismiss it once you know the flow.

1. **Check.** Choose **Single page** or **Whole site**, then click **Check page** or **Check site**. The URL starts as `https://` plus your project's domain.
2. **Generate.** Each recommendation in the **Recommendations** table has a **Generate** button. It opens a dialog titled "{Type} markup" with a `<script type="application/ld+json">` block, numbered instructions, **Copy code**, and **Download**.
3. **Deploy.** Paste the code into your site yourself. OpenSEO doesn't connect to your CMS or publish anything. For site-wide markup (Organization and WebSite), paste it into the `<head>` of every page or into your site template. For page markup, paste it into the `<head>` of that page. For an Article, add the `author` and `datePublished` properties before you publish.
4. **Re-check.** After you publish, click **Mark deployed**. OpenSEO re-checks the page right away and shows "Re-check started". The recommendation becomes **Resolved**, or goes back to **Deploy** if the markup still isn't there. Marking a Schema action done in [Actions](/docs/actions) starts no re-check, unlike **Mark deployed**.

Re-checks use no credits and aren't counted against any allowance.

## Single page or whole site

- **Single page** checks one URL.
- **Whole site** checks up to 50 pages. If you ran a Site Audit on that domain that finished in the last 7 days, it uses that audit's pages. Otherwise it reads the URLs listed in `/sitemap.xml`. It doesn't follow a sitemap index that points to other sitemaps, so list your pages in a single sitemap file if you rely on this.

A whole-site check uses your monthly allowance, one unit per page. Pages that can't be reached are refunded. If the allowance runs out partway through, the check stops and covers only the pages it read. See [Credits and limits](#credits-and-limits).

## What OpenSEO recommends

The **Recommendations** table has these columns:

- **Type**: the kind of markup.
- **Why now**: the reason it was raised.
- **Site / page**: "Whole site" with your domain, or the page URL.
- **Priority**: "Priority n of 5", where 5 is most important.
- **Stage**: **Generate**, **Deploy**, **Re-check**, **Resolved**, or **Dismissed**.

Recommendations are raised when:

- No checked page has valid Organization markup (priority 5) or WebSite markup (priority 4).
- A page other than the home page has no BreadcrumbList markup (priority 2).
- Existing BreadcrumbList, FAQPage, or Article markup has critical problems (priority 4).

A page re-check also reads your home page, so site-wide markup you put only on the home page still resolves its recommendation. Markup on a page that the checked URL redirects to doesn't count for that URL.

The check validates the markup it finds against a list of required and recommended properties for these types: Organization, LocalBusiness, WebSite, WebPage, BreadcrumbList, FAQPage, HowTo, Article, BlogPosting, NewsArticle, Product, and Service. A page is **OK** even when only recommended properties are missing. Other types are listed in the results but not validated.

The row menu on each recommendation has **View code**, **Download**, and **Dismiss**. A dismissed recommendation stays dismissed while the markup still fails. If the markup later passes, it becomes **Resolved**, and a later failure raises a new recommendation.

## Generated markup

OpenSEO fills in fixed templates from your company profile and the page. It doesn't use an AI model, so the output is predictable and uses no credits. It can generate:

- **Organization**, or **LocalBusiness** when your profile has a street address or city.
- **WebSite**.
- **BreadcrumbList**, built from the page's URL path and starting with "Home".
- **FAQPage**, from headings on the page written as questions, paired with the paragraph that follows each.
- **Article**, from the page's title or H1, meta description, `og:image`, and your publisher details. It leaves out the author and date for you to add.

Review the code before you publish it. Generated markup is only as accurate as your profile and the page it reads.

## Company profile

Organization and LocalBusiness markup comes from your business details. If your profile has no legal name, a **Complete your company profile** card appears on the page. Click **Add details** to open the **Company profile** dialog.

The profile is the same one on the **Company profile** tab in Knowledge, so you fill it in once. See [Knowledge base](/docs/knowledge-base). Its fields are:

- **Legal name**
- **Street address**, **City**, **State or region**, **Postal code**, and **Country code**. Adding an address publishes LocalBusiness markup instead of Organization.
- **Phone** and **Email**
- **Logo URL**
- **Founding date**, as `YYYY` or `YYYY-MM-DD`
- **Profile links**: one URL per line for social profiles, Wikipedia, Crunchbase, and similar. Up to 20.

Click **Save profile** to save.

## History

Below the recommendations, the history lists your last 30 checks. Use it to see how a page changed over time.

- **Search by URL**, **Result**, **Schema type**, and **Group by site** narrow the list. **Result** is one of **All results**, **OK**, **Has issues**, **No schema**, or **Unreachable**.
- Each row shows the **Page**, **Site**, when it was **Checked**, the **Result**, the **Types found**, and the **Issues**. Issues are counts only, such as "1 critical, 2 recommended, 0 parse".
- **Check again** on a row re-checks that page.

## Limits

- **JSON-LD only.** The check reads JSON-LD. Markup written as Microdata or RDFa isn't read, so a page that uses only those shows as having no schema.
- **JavaScript-only pages are rendered once.** If your site builds its pages in the browser and the HTML arrives empty, OpenSEO loads the page in a browser before reading its markup. If it can't render the page, or you're out of credits, the page shows as **Unreachable**.
- **You paste the code.** OpenSEO generates the markup and checks it afterwards. Publishing it is up to you.
- **Counts, not details.** The history reports how many issues a page has, not which property is wrong. Open the markup in your own tools to see exactly where.

## Credits and limits

Single-page checks, re-checks, and generating markup use no credits. The one exception is rendering a JavaScript-only page, which costs about 1 to 4 credits (roughly $0.001 to $0.004) per page on hosted OpenSEO. Whole-site checks use a monthly allowance on hosted OpenSEO:

| Plan   | Whole-site pages per month |
| ------ | -------------------------- |
| Free   | 25                         |
| Pro    | 100                        |
| Agency | 500                        |

The allowance resets on the 1st of each month (UTC). The page shows your use as "{used} / {limit} checks this month · resets {date}", and each count is a page. When it's used up, whole-site checks stop until it resets. Single-page checks keep working.

## Use your assistant

With [OpenSEO MCP](/docs/mcp), your assistant can run the same loop:

- `check_schema_markup` checks a single page or a whole site.
- `get_schema_recommendations` lists the current recommendations.
- `generate_schema_markup` generates the code for a recommendation, or for a type and URL you name. It moves the recommendation to the **Deploy** stage.

- `mark_schema_deployed` marks a recommendation deployed and starts a free re-check of the page.
- `dismiss_schema_recommendation` dismisses a recommendation.

## Self-hosting

Self-hosted OpenSEO has no monthly allowance, and schema checks need no API keys. Whole-site checks are still capped at 50 pages. See [Self-hosting](/docs/self-hosting).
