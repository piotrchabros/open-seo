# SEO monitoring and alerts

A team running SEO for one site, or an agency running it for many, finds out about most problems late: a deploy sets the home page to noindex, a money keyword falls out of the TOP 10, a referring domain disappears, a certificate expires. OpenSEO already holds the data that shows these problems (rank trackers, Search Console, Google Analytics, backlinks, AI Visibility). Monitoring checks that data on a schedule, turns each problem into one incident with evidence and a suggested fix, and tells the people responsible.

## What a person gets

- A per-project **Monitoring** section: an overview with an SEO Health Score and each area's key numbers, an alert list, backlink changes and settings.
- A setup that picks a preset (small business, e-commerce, B2B, local business, agency), the monitors, the people responsible and the priority pages and keywords, and shows the monthly credits the paid monitors add before anything is saved.
- Incidents that move from detected to acknowledged, in progress and resolved, can be assigned and muted, and can become a growth Action with the fix and evidence filled in.
- An in-app inbox behind a bell, email for the severities each member picks, and an opt-in weekly digest.
- An organization view across every monitored project, sortable by critical incidents, health score or largest drop, with credits used and projected.
- Agent tools to read the summary, incidents and backlink changes, update an incident and create an Action from it. Agents cannot turn monitoring on or change its configuration.

## How it works

### Scheduling

Each monitor of a project has its own schedule row with a next check time. The five-minute cron claims due rows and starts one durable workflow per run: load the context, collect, settle credits, store the measurements, evaluate, notify. A five-minute tick was chosen over a daily cron because self-hosted Docker only fires that one tick, and per-monitor schedules over one profile-level schedule because monitors have different frequencies and one failing monitor should not hold the others back.

Rankings and AI Visibility do not fetch anything themselves. They evaluate the runs their trackers already make, and while the monitor is on a tracker that checks less often than the monitor is raised to match it; turning the monitor off restores the tracker's old schedule. Priority keywords get a daily subset run only for keywords the tracker would not check that day.

### Collection

- **Indexation**: direct, SSRF-safe fetches of the priority pages and a stable sample of up to 100 sitemap URLs, with one retry on a timeout or server error. A failed fetch is recorded as failed, never as a status code.
- **Search Console**: final data only, as the API reports it, in calendar weeks ending on the newest final day. A window with missing days is partial.
- **Google Analytics**: the organic channel, ending the day before yesterday in the property's time zone, because yesterday is often still being processed.
- **Backlinks**: the full referring-domain list, a capped sample of links per domain, every link for domains marked watched or important, and the links the provider reports lost.
- **Performance**: weekly mobile Lighthouse on up to ten priority pages, one at a time.
- **SSL**: the newest currently valid certificate for the host in Certificate Transparency logs.

### Evaluation

Rule kinds live in code; thresholds, minimum samples, windows and cooldowns live in rows per project, seeded from the preset and editable. Each kind knows its metric, scope, comparison and direction. Evaluation is a pure function of the run's measurements, recent history and current state, which keeps it testable and identical for scheduled and tracker-driven runs.

Guards against false alarms are part of the rules, not the alerts:

- A monitor's first complete run is its baseline and opens nothing.
- A partial or failed reading never opens or resolves an incident.
- Traffic rules need a minimum sample in the comparison period.
- A keyword must be missing twice in a row before it counts as dropped; an AI visibility drop must hold across two runs.
- A disconnected Google source opens one warning and leaves every other incident untouched.

### Incidents

An incident is keyed by rule, scope and metric, with a unique index on the open incident for that key, so retries and concurrent runs update one row instead of opening duplicates. Severity changes escalate the same incident. An incident resolves only on an explicit "no longer firing" finding from a complete measurement; a problem that returns within the rule's cooldown reopens the old incident. Every change, by a person, an agent or the system, is an event in the incident's history.

Creating an Action from an incident links the two both ways and moves the incident to in progress. Completing the Action does not resolve the incident: only the data does.

### Backlink state

The backlink monitor keeps the current state of each referring domain and sampled link, plus a change log (new, lost, anchor, target and follow changes, broken links, spam spikes). A link that only leaves the sample is not lost: losses come from the provider's lost-link report or from marked domains, which are fetched in full.

### Notifications

Recipients are the project's responsible members, members who subscribed to it, and the incident's assignee, filtered by each member's severity settings and by current membership. Notification ids are deterministic per run, member and kind, so a retried step adds nothing. Email sends one message per member per run listing every incident it raised, with an idempotency key, and links only to signed-in app routes.

### Health score

Each covered area starts at 100 and loses a fixed amount per open critical incident and warning. The total is a weighted mean of covered areas only, so an unmonitored area is neither a penalty nor free points. A critical incident on the home page or a money page caps the score below "good" and the card names it. The score is stored once a day per project for trends.

### Credits and limits

Paid monitors hold credits for a whole run before collecting and settle against what the provider calls cost. Only extra spend is estimated: checks a tracker already runs on its own schedule are not counted again. A per-project monthly limit and the organization's balance are checked before a run; a skipped run opens one "paid monitoring paused" warning while free monitors keep running.

### Tenancy

Every query is scoped by project, and organization views join projects on the organization. Agent tools authorize the project against the credential's organization and refuse one outside it.

## Alternatives considered

- **Running monitors inside the cron tick**: no durable retries, and the tick has a CPU budget.
- **Reusing the paid-job workflow**: its steps and job table are built for single-shot jobs with a confirmed estimate.
- **One workflow per monitor type**: many bindings for the same pipeline.
- **A separate monitoring SERP or AI prompt run**: spends twice for data the trackers already collect.
- **Per-keyword frequency on the rank tracker**: would change the tracker's scheduling model for one consumer.
- **Weekly full copies of the backlink profile**: storage grows with profile size times weeks. Inferring every loss from absence was also rejected: the sample cap makes absence ambiguous.
- **A daily site audit for indexation**: heavy and paid; the full crawl stays monthly or manual.
- **A fixed Search Console lag**: Google's lag varies, and the API states which days are final.
- **PageSpeed Insights for performance**: needs its own key and quota. Reusing the last site audit's Lighthouse was rejected because audits are not weekly.
- **A TLS handshake for SSL expiry**: Workers do not expose certificate details. Rate-limited third-party SSL APIs and a paid crawl task were the other options.
- **A generic rule expression language or JSON rule bodies**: speculative, hard to validate, and not queryable.
- **Application-level dedup of incidents**: races between retries. Per-severity keys would open a second incident on escalation.
- **A general notification system for the whole app**: speculative; this one is scoped to monitoring.
- **Holding a month of credits up front**: locks balance the organization may need elsewhere.
- **A separate monitoring task list**: duplicates Actions.
- **A health score from raw metric levels**: needs per-site norms that do not exist yet.

## Limits

- The SSL monitor assumes the newest valid certificate in CT logs is the deployed one; a server still serving an older certificate after a renewal is not detected.
- Backlink losses outside marked domains depend on the provider's lost-link report.
- Email needs Loops and the app's public URL; installs without them get in-app notifications only.
