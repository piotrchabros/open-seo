# Website audit report

A prospect or client audit used to be a dozen separate tool calls: crawl, speed tests, domain overview, backlinks, ranked keywords, competitors, keyword ideas, AI readiness. The agent had to remember the order, decide how much to spend and then write the result up. This feature turns that into one request that is priced up front, one digest to read back, and a saved report a person can send.

## What a person gets

- One MCP tool, `start_website_audit`, runs the whole data collection for a domain. Without a spending cap it only returns an estimate and spends nothing. With a cap (`maxCostUsd`) the call is the approval and the work starts.
- One free MCP tool, `get_website_audit`, returns a digest of everything collected: crawl issues, Lighthouse scores, AI readiness, domain overview, backlinks, ranked keywords, SERP competitors and keyword ideas, plus article detection and article checks.
- The `prospect-audit` skill turns the digest into a Polish report with a fixed structure and saves it with `save_report`.
- The AI Agent (SAM) can save, list and read reports, so the same report can be written from inside the app.
- A report can be downloaded as Markdown.

## What the audit collects

The crawl runs with Lighthouse. The other sources are fixed and bounded so the price is known before anything runs: AI readiness on at most 10 URLs, a domain overview, backlinks, ranked keywords, SERP competitors and keyword research from at most 3 seed keywords. An AI visibility brand lookup is available but off by default, because it is the most expensive optional part and many reports don't need it.

A step that fails or has no data for a small site is reported as missing in the digest instead of failing the audit, so the report can say what it could not check.

## Estimate, then one approval

The estimate lists each source with its cost, and the total is what the cap is compared with. A cap below the estimate is refused. Passing a cap is the only approval, so an agent can never start paid work by accident, and the AI Agent shows its usual approval card with the same total.

One approval for the whole bundle was chosen over asking before each source. A person who wants an audit wants all of it, and ten prompts in a row would make agents skip the audit and call single tools instead. Running the sources one by one under a shared budget was rejected because the total could not be shown before the work began.

## The digest

`get_website_audit` is free and can be called repeatedly while the audit finishes. It reports which sources are done. It detects article pages from the crawl, picks up to five, and runs the article SEO checker (see spec 0025) on their text. Checking every article was rejected: the digest would grow without bound, and five examples are enough for a report to show a pattern.

The digest is capped in size. Lists are cut to their highest-value rows, such as keywords ranked by traffic, and the cut is stated so the report does not present a sample as the full set.

## Markdown reports

Reports store either HTML or Markdown, not both. Markdown fits the AI Agent, which writes Markdown more reliably than a full HTML page, and it is easy to paste into a document or an email.

- A Markdown report is shown in the app as a rendered page, and shared links render it the same way.
- `/r/<id>.md` and the **Download Markdown** button return the source.
- MCP `get_report` returns the Markdown source when `includeMarkdown` is set. The default stays metadata only so listing and reading a report does not fill the agent's context.

Converting Markdown to HTML on save was rejected: the stored text would no longer be what the author wrote, and edits would round-trip badly.

## The AI Agent and reports

The AI Agent gets `save_report`, `list_reports` and `get_report`. Saving and reading are free, so they need no approval card. The AI Agent saves Markdown only, because its chat interface can't preview a full HTML page before saving. It reads and lists both kinds.

Keeping the AI Agent out of reports, as the first version did, left the in-app chat unable to finish the job it had just done: the audit ended with a chat answer that a person had to copy out.
