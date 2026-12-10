# Report delivery to a company CRM

A saved report is the end of an audit workflow, and for many teams the next step is to get it in front of the sales or account owner. Copying Markdown into a CRM by hand loses the structure and the link back to the report. This feature sends a saved Markdown report to the company's CRM in one step, from the report page or from the AI Agent.

The CRM is operator configuration. OpenSEO knows one endpoint and one bearer token for it; it has no built-in knowledge of any particular CRM product or host.

## What a person gets

- On a report saved as Markdown, a **Send to CRM** button opens a dialog. The person pastes a link to a deal, lead, contact or account in the CRM and sends.
- The AI Agent has a `send_report_to_crm` tool. It asks for the link if it was not given one, and shows an approval card with the report title and the link. Nothing is sent until the person approves.
- After a successful send, the report page shows a "Sent to CRM" line with the link to the CRM document, its version and the PDF status the CRM reported at send time.
- Sending the same report to the same record again adds a new version of the same CRM document. It does not create a duplicate.
- Where the operator has not configured the CRM, the button is not shown and the AI Agent does not have the tool.

## The delivery

One HTTPS POST per send, with a bearer token, to the configured endpoint. The body carries the report (id, title, kind, language, timestamps, the report URL and the Markdown), the parsed front matter, the site the report is about, who sent it and from where (app or AI Agent), and the target the person pasted.

- **Idempotency.** Every send has its own delivery id, and the same value is the `Idempotency-Key` header. A retry reuses it, so the CRM can answer a repeated request with the original result.
- **Versions.** The CRM keys its document on the report id and the target record. A re-send gets a new delivery id and becomes version 2, 3 and so on.
- **Site.** Taken from the website audit linked to the report, else from the project's domain. A report that cannot be tied to a site is refused before anything is sent.
- **Kind.** From the front matter's report type, else the report's skill, else `report`.
- **Language.** From the front matter, else the project's language, else Polish.
- **Pictures.** A report that references pictures (`images/<name>` in the Markdown) sends them with the report as base64, each with its path and content type, so the CRM never fetches anything from OpenSEO or the audited site. Pictures are small crops and thumbnails; if they would push the request over the size limit, the last ones are left out and the text is sent whole. A CRM that ignores the field still gets complete text.
- **Front matter.** The leading YAML block of the Markdown is parsed and sent as structured `meta`, so the CRM does not have to parse Markdown. If the block is missing or does not parse, `meta` is null and the Markdown is still sent whole.

## The CRM link

The link must be an HTTPS link on the same origin as the configured endpoint, and its path must be one of the four record types: pipeline (deal), leads, contacts or accounts, followed by a record id. Query strings and fragments are dropped; links with credentials in them are rejected.

OpenSEO never fetches the pasted link. It is sent to the CRM as data, and the CRM resolves it. That keeps a person-supplied URL out of any server-side request. The endpoint itself is fixed operator configuration, and requests to it use a timeout and do not follow redirects, so the bearer token is only ever sent to the configured host.

Deriving the allowed origin from the endpoint, rather than naming a host in code, keeps the feature usable by any operator and keeps one company's hostname out of the product.

## Failures and retries

A send makes at most one retry, with the same body and idempotency key: after a network error, a timeout or a server error following a short wait, and after a rate-limit response only when the CRM asks for a short wait. The CRM's contract allows a longer schedule; one retry was chosen because a person is waiting on the call and a longer wait is worse than a clear error they can retry.

CRM-side failures come back to the page or the chat as a result with the CRM's error code and message. They are not thrown, because only the bare error code would reach the browser and the CRM's message is what tells the person what to fix.

## Only successful sends are stored

A delivery row is written once, after the CRM accepts the report. It backs the "Sent to CRM" line and records who sent what where. A failed attempt is shown to the person and logged, but not stored.

Storing failures was rejected. It needs status and error columns, a screen for them, and a way to recover a row left in "sending" when a request dies halfway. A person who sees a failure simply presses send again, and the idempotency key and report id make that safe. For the same reason the PDF status is not polled: the page shows the status from send time, and a status refresh can be added later if people ask for it.

## Why the AI Agent only, and with approval

The tool is registered for the in-app AI Agent, not on the public MCP server. Sending a report outside the project is visible to other people and cannot be undone from OpenSEO, and the public MCP server has no approval step. It is also specific to an operator's CRM, and a new public tool would force every plugin user to update. The AI Agent already has an approval card for work that is visible outside the project, so sending always goes through it.

Alternatives that lost: a public MCP tool, a hard-coded CRM host, storing failed attempts, and polling the CRM for PDF status.

## Configuration

Two settings enable the feature: the CRM endpoint (HTTPS only) and the bearer token. If either is missing, or the endpoint is not a valid HTTPS URL, the feature is off everywhere.
