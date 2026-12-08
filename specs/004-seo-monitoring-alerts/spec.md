# Feature Specification: SEO Monitoring and Alerts

**Feature Branch**: `004-seo-monitoring-alerts`

**Created**: 2026-12-08

**Status**: Draft

**Input**: User description: "SEO Monitoring 360° MVP for agencies serving many clients. Each client project gets one SEO health dashboard, recurring data collection, comparison with the previous period and a historical baseline, configurable critical thresholds, alerts and notifications, incident history, and a way to create a remediation Action from an alert. Monitors: indexation (noindex, canonical, HTTP status, robots.txt, sitemap) daily; rankings (positions, TOP 3/10/20, visibility) daily or weekly; Search Console (clicks, impressions, CTR, average position) daily; Analytics (organic sessions, key events, transactions, revenue) daily; backlinks (new/lost links, domains, anchors, dofollow/nofollow) weekly; performance (LCP, INP, CLS, TTFB, Lighthouse) weekly; AI Visibility weekly. Backlink monitoring is a key element: first measurement is the baseline, later ones are diffed and classified, domains can be marked watched, important or excluded. Alert engine: collect → validate completeness → snapshot → compare with baseline → evaluate rules → create or merge incident → notify → watch for resolution; no alerts on incomplete data, Search Console ignores the latest incomplete days, no ranking alert on a single failed reading, minimum volume for GSC and Analytics, one problem is one incident, recovery sends its own notification, manual mute until a date. Screens: agency dashboard, client dashboard, alert center, monitoring configuration. Threshold presets (small business, e-commerce, B2B, local business, agency), all editable. SEO Health Score 0–100 with weights and a cap for critical problems on the home page or money pages. Projected monthly credit use shown before paid monitors start. Rollout: stage 1 foundation plus recurring backlink, ranking, indexation and Search Console monitoring first."

## Context

OpenSEO already tracks a lot for a project: the Rank Tracker re-checks keyword positions on a schedule, AI Visibility re-runs prompts on a schedule, Search Console and Google Analytics are connected per project, the site audit crawls pages and runs Lighthouse, the backlinks tool shows a domain's link profile on demand, and Actions hold remediation work with assignees, status and evidence. An organization can have several members, and each project belongs to one organization.

What is missing is a layer that watches all of this over time and says when something went wrong. Today an agency managing twenty client projects has to open each tool in each project and compare numbers by eye to notice that a money page got `noindex`, that a top keyword fell to page two, or that an important referring domain removed its link. Backlinks are only a one-off lookup, so a lost link is never noticed at all.

This feature adds recurring monitoring per project, stored measurements, a comparison against the previous period and a baseline, rules with thresholds, incidents with a life cycle, notifications in the app and by email, and dashboards for one project and for the whole organization. It reuses the existing tools as data sources rather than duplicating them.

In this spec, an **agency** is an organization, a **client** is a project, and a **money page** is a page the user marks as commercially important.

## Clarifications

### Session 2026-12-08

- Q: How much of a client's backlink profile should each weekly snapshot capture and compare? → A: Every referring domain, plus up to N links per domain (dofollow links and links to money pages first); watched and important domains always keep all their links (B).
- Q: Who in the organization is notified of a new incident by default? → A: Each project has one or more responsible members; they receive its alerts and the first one is the default assignee of new incidents. Other members opt in per project (B).
- Q: Should the rankings monitor reuse the Rank Tracker or run its own keyword list? → A: Reuse the Rank Tracker. Priority keywords are chosen from tracked keywords and checked daily; the rest follow the tracker's schedule, at least weekly. Adding a keyword to monitoring adds it to the tracker (A).
- Q: Can agents read and act on monitoring through OpenSEO's MCP tools in this version? → A: Read-and-triage only: list and read incidents with evidence, read the monitoring summary and health score, change incident status or assignee, create an Action from an incident. Configuration and thresholds stay in the app (B).
- Q: What is the highest health score a project can show with an open critical incident on its home page or a money page? → A: 59, just below the "good" band (B).
- Q (post-analysis): What does choosing "daily" for the rankings monitor mean? → A: Every tracked keyword is checked daily (the Rank Tracker schedule is raised to daily); with "weekly", priority keywords are checked daily and the rest weekly.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Turn on monitoring for a client project (Priority: P1)

An agency member opens a client project, turns on monitoring, picks the responsible members for that client, picks a threshold preset (small business, e-commerce, B2B, local business or agency), marks the home page and a few money pages as priority URLs, picks priority keywords from the project's tracked keywords, and sees the projected monthly credit cost for the paid monitors before confirming. After confirming, the first measurements are taken and become the baseline.

**Why this priority**: Nothing else works without a configured profile, a schedule and a baseline. Showing the cost first is an acceptance criterion and protects agencies from surprise spend.

**Independent Test**: Enable monitoring on a project with tracked keywords and a connected Search Console property; confirm that the cost estimate is shown before enabling, that enabling stores the chosen preset and priority assets, and that the first run creates baseline measurements with no alerts.

**Acceptance Scenarios**:

1. **Given** a project without monitoring, **When** the user opens the monitoring setup and selects monitors, frequencies and priority assets, **Then** the projected monthly credit use per monitor and in total is shown before the confirm button is enabled.
2. **Given** a projected cost above the monthly credit limit the user set for the project, **When** they try to confirm, **Then** confirmation is blocked with a message naming which monitors to reduce or switch to a lower frequency.
3. **Given** monitoring was just enabled, **When** the first run finishes, **Then** each monitor shows "baseline collected" and no incident is created from that run.
4. **Given** a preset was applied, **When** the user edits any threshold, **Then** the edited value is used from the next evaluation and the rule shows it differs from the preset.
5. **Given** Search Console or Google Analytics is not connected, **When** the user sets up monitoring, **Then** those monitors are shown as unavailable with a link to connect them, and the rest can still be enabled.

---

### User Story 2 - Get alerted when a backlink or referring domain is lost (Priority: P1)

The agency marks a few referring domains of a client as important and one as watched. Each week the backlink monitor compares the current link profile with the previous snapshot and classifies every difference. When a link from an important domain disappears, an incident is created and the assigned team is notified, with the lost link, its anchor, its target page and the dates it was last seen and found missing.

**Why this priority**: The user named backlink monitoring as one of the most important MVP elements, and today lost links are never noticed.

**Independent Test**: Take a baseline backlink snapshot, then a second snapshot where a link from a domain marked watched is missing; confirm the diff lists the lost link and lost domain, and that one critical incident with that evidence is created.

**Acceptance Scenarios**:

1. **Given** a baseline snapshot, **When** the next snapshot lacks a link present in the baseline, **Then** the diff records a "lost link" with the source URL, target URL, anchor and follow type, and a "lost domain" when no link from that domain remains.
2. **Given** a lost domain marked watched, **When** rules are evaluated, **Then** a critical incident titled like "Lost link from example.com (marked watched)" is created; a lost domain marked important raises the same incident at warning severity, and three important domains lost within 7 days raise a critical one.
3. **Given** a link whose anchor, target page or dofollow/nofollow attribute changed, **When** snapshots are compared, **Then** the diff records the specific change with old and new values.
4. **Given** a domain marked excluded, **When** links from it are lost or gained, **Then** they appear in the diff but never create an incident or count toward percentage rules.
5. **Given** 4 referring domains were lost within 7 days, **When** rules are evaluated with the default preset, **Then** one incident "4 referring domains lost in 7 days" is created, not four.
6. **Given** a change that matches no alert rule, **When** the diff is stored, **Then** it is visible in the backlink change history and the weekly report only.

---

### User Story 3 - Get alerted when a priority page becomes non-indexable or fails (Priority: P1)

Every day the indexation monitor checks the priority pages and the site-wide signals: HTTP status, `noindex`, canonical target, robots.txt rules and sitemap availability. When a money page starts returning `noindex`, a 5xx error, or a canonical pointing elsewhere, a critical incident appears with the exact response observed.

**Why this priority**: An indexation regression on a money page is the costliest SEO failure and is caught only by daily checks. It is an explicit acceptance criterion.

**Independent Test**: Mark a page as priority, change it to return a `noindex` meta tag, run the monitor, and confirm a critical incident shows the page, the observed directive, and when it was first seen.

**Acceptance Scenarios**:

1. **Given** a priority page that was indexable in the previous check, **When** it now returns `noindex` (meta tag or header), **Then** a critical incident is created naming the page, the directive and its source.
2. **Given** the home page or a money page, **When** it returns any 5xx status, **Then** a critical incident is created; **When** more than 1% of checked pages return 5xx, **Then** a warning incident is created.
3. **Given** robots.txt newly disallows a priority page or the whole site, **When** the monitor runs, **Then** a critical incident names the rule that blocks it.
4. **Given** the sitemap becomes unreachable or drops more than the configured share of URLs, **When** the monitor runs, **Then** a warning incident is created.
5. **Given** the site could not be reached at all due to a timeout, **When** the monitor runs, **Then** it retries before recording a failure, and a single transient failure does not create an indexation incident.

---

### User Story 4 - Get alerted on ranking drops without noise (Priority: P1)

Priority keywords are checked daily and all tracked keywords weekly. When a keyword in the TOP 10 drops by at least 5 positions, or a TOP 3 keyword falls out of the TOP 10, an incident is created. A failed or missing reading never triggers an alert.

**Why this priority**: Ranking drops are the most common question agencies get from clients, and it is an acceptance criterion.

**Independent Test**: With a keyword at position 4 in the baseline, record a successful reading at position 12 and confirm a critical incident; record a failed reading instead and confirm no incident.

**Acceptance Scenarios**:

1. **Given** a keyword at position 3, **When** a successful reading shows position 12, **Then** a critical incident "Keyword fell from TOP 3 out of TOP 10" is created with both positions, the ranking URL and the check date.
2. **Given** a keyword at position 7, **When** it moves to position 10, **Then** a warning incident (3-position drop) is created under the default preset.
3. **Given** a reading that failed or returned no data, **When** rules are evaluated, **Then** the keyword is skipped and no incident is created or resolved from that reading.
4. **Given** a keyword that is no longer found in the checked results, **When** this happens once, **Then** no incident is created until a second successful reading confirms it.
5. **Given** several priority keywords drop on the same day, **When** rules are evaluated, **Then** each keyword gets its own incident and notifications for that run are grouped into one message.

---

### User Story 5 - Get alerted on Search Console traffic drops only when data is complete (Priority: P1)

Daily, the Search Console monitor compares the last 7 complete days with the previous 7 days and with the 28-day baseline. Recent days that Search Console has not finalized are never compared. Drops below the minimum volume are ignored.

**Why this priority**: Click drops are the clearest business signal, and false alarms from incomplete recent data would destroy trust in alerts. Both are acceptance criteria.

**Independent Test**: Feed Search Console data where the latest two days are incomplete and look like a 60% drop; confirm no incident. Feed complete data with a 35% click drop on a baseline of 400 clicks; confirm a critical incident.

**Acceptance Scenarios**:

1. **Given** the last days of Search Console data are not final, **When** the monitor runs, **Then** those days are excluded from both the current window and its comparison.
2. **Given** 400 clicks in the previous 7 complete days and 260 in the current 7, **When** rules are evaluated, **Then** a critical incident (35% drop, minimum 100 clicks met) is created.
3. **Given** a baseline of 60 clicks, **When** clicks drop by 50%, **Then** no incident is created because the minimum sample is not met, and the dashboard shows "volume too low to alert".
4. **Given** a click-drop incident is open, **When** clicks return within the threshold on the next complete evaluation, **Then** the incident is resolved and a recovery notification is sent.

---

### User Story 6 - Work an incident: assign, act, mute, resolve (Priority: P1)

An agency member opens the alert center, filters by client and severity, opens an incident, sees what changed, when, by how much, against what, which URLs or keywords are affected, the evidence and data source, and a suggested fix. They assign it to a colleague, create an Action from it with one click, or mute it until a date during a planned deployment.

**Why this priority**: Without a working incident flow, alerts are noise. Assignment, Action creation, evidence and deduplication are all acceptance criteria.

**Independent Test**: Trigger one incident, assign it, create an Action from it, re-run the same failing check twice, and confirm only one incident and one notification exist, the Action links back to the incident, and the incident closes when data recovers.

**Acceptance Scenarios**:

1. **Given** an open incident, **When** the same condition is detected again, **Then** the incident's last-seen time and current value update and no new notification is sent.
2. **Given** an open warning incident, **When** the condition worsens past the critical threshold, **Then** the incident's severity is raised and one escalation notification is sent.
3. **Given** an incident, **When** the user assigns it to an organization member, **Then** the assignee sees it in "assigned to me" and receives a notification.
4. **Given** an incident, **When** the user creates an Action from it, **Then** an Action is created in the same project prefilled with the title, affected URLs or keywords, evidence and suggested fix, linked to the incident, and the incident moves to "in progress".
5. **Given** an incident muted until a date, **When** the condition is detected again before that date, **Then** the incident is updated but no notification is sent; **When** the date passes and the condition persists, **Then** notifications resume.
6. **Given** an incident was resolved, **When** the same problem returns within the rule's cooldown, **Then** the same incident is reopened instead of a new one being created.
7. **Given** a user of organization A, **When** they open the alert center or any incident URL, **Then** they never see incidents, measurements or assets of organization B's projects.

---

### User Story 7 - See one client's SEO health at a glance (Priority: P2)

A member opens a client's monitoring dashboard and sees the SEO Health Score, sections for indexation, rankings and visibility, traffic and conversions, backlinks, performance and AI Visibility, each with current values against the previous period, the active incidents, the change history and the recommended next steps.

**Why this priority**: It turns raw incidents into a view an account manager can show a client, but the alerts themselves deliver value first.

**Independent Test**: Open the dashboard for a project with at least two runs and confirm every enabled section shows a current value, a comparison, data freshness and a link to its incidents; disabled or unconnected sections say so.

**Acceptance Scenarios**:

1. **Given** a monitored project, **When** the dashboard opens, **Then** it shows the health score with its breakdown by area and what is lowering it.
2. **Given** an open critical incident on the home page or a money page, **When** the score is calculated, **Then** the score is capped regardless of the weighted average, and the cap reason is shown.
3. **Given** a monitor whose last successful run is older than twice its schedule interval, **When** the dashboard opens, **Then** that section is marked stale.

---

### User Story 8 - Watch all clients from one agency dashboard (Priority: P2)

An agency lead opens the organization view and sees, across all client projects: the number of critical incidents, the clients with the largest drops, projects without a fresh measurement, each project's health score, lost backlinks, ranking drops, recently resolved incidents and projected credit use.

**Why this priority**: This is what makes the feature an agency tool, but it aggregates data that P1 stories produce.

**Independent Test**: With three monitored projects in one organization, one with a critical incident and one stale, confirm the agency view ranks and flags them correctly and shows no project from another organization.

**Acceptance Scenarios**:

1. **Given** several monitored projects, **When** the agency dashboard opens, **Then** projects are sortable by critical incidents, health score and largest drop.
2. **Given** a project with no successful run in its expected window, **When** the dashboard opens, **Then** it appears under "no fresh measurement".
3. **Given** per-project credit limits, **When** the dashboard opens, **Then** projected and used credits for the month are shown per project and in total.

---

### User Story 9 - Analytics conversion monitoring and email notifications (Priority: P2)

Daily, the Analytics monitor checks organic sessions, key events, transactions and revenue against the previous period and baseline, with a minimum sample. Members can receive incident and recovery notifications by email, filtered by severity, in addition to the in-app notifications.

**Why this priority**: Part of the operational MVP (stage 2) but built on the same engine as Search Console; email reaches people who are not in the app.

**Independent Test**: Feed Analytics data with a 30% drop in organic key events above the minimum sample; confirm a critical incident and an email to a member whose filter includes critical.

**Acceptance Scenarios**:

1. **Given** organic key events fell 30% versus the previous period with enough volume, **When** rules are evaluated, **Then** a critical incident is created.
2. **Given** a member set email notifications to critical only, **When** a warning incident is created, **Then** they get an in-app notification but no email.
3. **Given** several incidents for one project in one run, **When** emails are sent, **Then** each recipient gets one email listing them.

---

### User Story 10 - Performance, AI Visibility and SSL monitoring (Priority: P3)

Weekly, priority pages are measured for LCP, INP, CLS, TTFB and the Lighthouse score, and AI Visibility results from the existing tracker are compared run to run. Daily, the SSL certificate expiry is checked.

**Why this priority**: These complete the 360° view but are lower priority than the stage 1–2 monitors, per the requested rollout.

**Independent Test**: Record a priority page with LCP 4.6 s, a visibility drop of 11 percentage points across two runs, and a certificate expiring in 10 days; confirm three critical incidents.

**Acceptance Scenarios**:

1. **Given** a priority page with LCP above 4 s, INP above 500 ms or CLS above 0.25, **When** the performance monitor runs, **Then** a critical incident names the page and the failing metric.
2. **Given** brand visibility dropped 10 percentage points or more across two consecutive AI Visibility runs, **When** rules are evaluated, **Then** a critical incident is created; a single run's drop does not create one.
3. **Given** the certificate expires in fewer than 14 days, **When** the daily check runs, **Then** a critical incident is created; fewer than 30 days creates a warning.

---

### User Story 11 - Weekly digest (Priority: P3)

Once a week, each member who opted in receives a summary per client: incidents opened and resolved, the largest changes, backlink gains and losses, and credits used.

**Why this priority**: Useful for agency reporting but not needed to catch problems.

**Independent Test**: After a week with two opened and one resolved incident, confirm the digest lists them with the week's key changes.

**Acceptance Scenarios**:

1. **Given** a member opted into the digest, **When** the weekly digest is produced, **Then** it covers only projects they can access and only the past week.

---

### Edge Cases

- **First run**: the first measurement of each monitor is the baseline and never creates an incident. Rules that compare with a 28-day baseline use the backfilled history where the source offers it (Search Console, Analytics) and wait for enough snapshots where it does not (rankings, backlinks, indexation, performance).
- **Grace period**: no incidents for a configurable period after monitoring is enabled or a rule is changed (default: until one full observation after the baseline).
- **Partial data**: a run where a source returned only part of the expected data (for example, some keywords failed, a backlink page timed out) is stored with a lower data quality mark; rules skip the affected scope rather than reading the gap as a drop.
- **Source disconnected**: when Search Console or Analytics access is revoked, the monitor stops, open incidents from that source stay as they are (not auto-resolved), and a separate "data source disconnected" warning is raised.
- **Credit limit reached mid-month**: paid monitors pause until the next month or until the limit is raised; free monitors continue; a warning incident says which monitors paused and when they resume.
- **Insufficient balance**: when the organization has no credits for a scheduled paid run, the run is skipped, not partially charged, and the same warning is raised.
- **Rule deleted or disabled**: open incidents from that rule are closed as "rule removed" without a recovery notification.
- **Priority asset removed**: open incidents for that asset are closed as "no longer monitored".
- **Backlink provider churn**: a link that disappears and reappears between snapshots shows as lost then regained; the lost-link incident resolves when it reappears.
- **Spam spike**: a sudden rise in new links from low-quality domains above the configured threshold creates a warning incident with the list of domains.
- **Domain moved or redirected**: when the home page redirects to another host, the indexation monitor reports it as a critical change rather than checking the new host silently.
- **Time zones**: daily windows and "date" filters use the project's monitoring time zone.
- **Project deleted**: its monitoring profile, measurements and incidents are deleted with it.
- **Two members act at once**: assigning or changing status is last-write-wins and every change is kept in the incident history.

## Requirements *(mandatory)*

### Functional Requirements

**Monitoring profile and schedule**

- **FR-001**: Users MUST be able to enable or disable monitoring per project, and enable, disable and set the frequency of each monitor independently within the frequencies allowed for that monitor (daily or weekly for rankings, where daily means every tracked keyword is checked daily and weekly means priority keywords daily and the rest weekly; daily for indexation, Search Console, Analytics and SSL; weekly for backlinks, performance and AI Visibility).
- **FR-002**: Each project's monitoring MUST have a time zone, a baseline window (default 28 days), an optional monthly credit limit, and record its last successful run and next scheduled run per monitor.
- **FR-003**: System MUST run each enabled monitor on its schedule without user action, and allow a member to trigger one run manually (paid monitors show the cost first).
- **FR-004**: A monitor run that fails MUST be retried a bounded number of times and, if it still fails, be recorded as failed with the reason; it MUST NOT be treated as a measurement.
- **FR-005**: Monitors MUST reuse existing project data sources where they exist: rankings from the project's Rank Tracker keywords (FR-005a), AI Visibility from its existing tracker, performance from the same measurement the site audit uses, and Search Console and Analytics from the connected properties. Enabling monitoring MUST NOT run the same paid check twice on the same day for the same project.
- **FR-005a**: The rankings monitor MUST use the project's Rank Tracker keywords and readings as its only ranking source and history. Priority keywords MUST be checked daily, which raises the tracker's check frequency for those keywords; all other tracked keywords are evaluated on the tracker's schedule, raised to at least the rankings monitor's frequency (weekly, or daily when the user picks daily) while monitoring is on. Adding a keyword to monitoring that is not tracked MUST add it to the Rank Tracker. Turning monitoring off MUST return those keywords to their previous tracker frequency. The cost preview (FR-090) MUST show only the extra checks monitoring adds beyond the tracker's current schedule.

**Monitored assets**

- **FR-010**: Users MUST be able to mark pages as priority (including money pages and the home page, which is priority by default), Rank Tracker keywords and keyword groups as priority, AI Visibility prompt groups as watched, and competitors.
- **FR-011**: Users MUST be able to mark referring domains as watched, important or excluded for the backlink monitor.
- **FR-012**: System SHOULD suggest priority pages (top landing pages by organic clicks or sessions) and priority keywords (top tracked keywords by position and volume) during setup.

**Measurements and baselines**

- **FR-020**: Every run MUST store each measurement with the metric, the scope it applies to (project, page, keyword, keyword group, prompt group, domain), the collection time, the value, the previous value, the sample size, the data source and a data quality mark (complete, partial, failed).
- **FR-021**: System MUST validate completeness before evaluating rules: required fields present, expected item counts met within tolerance, and source-specific completeness (FR-022).
- **FR-022**: For Search Console, days not yet finalized by the source MUST be excluded from both current and comparison windows. For Analytics, the current day MUST be excluded.
- **FR-023**: Comparisons MUST support "previous period" (same-length window immediately before) and "baseline" (average over the baseline window) and, for snapshot monitors, "previous snapshot".
- **FR-024**: Measurement history MUST be kept for at least 13 months to allow year-over-year views later.

**Backlink monitoring**

- **FR-030**: The first backlink run MUST store a baseline snapshot of the project domain's link profile. The snapshot MUST include every referring domain and, per domain, up to N links (default 20), chosen with dofollow links and links to money pages first. For domains marked watched or important it MUST include all their links. Each stored link records its source URL, target URL, anchor, follow type, first-seen and last-seen dates, and the referring domain.
- **FR-030a**: Lost-link, changed-link and per-page link rules apply only to links inside the snapshot. Lost-domain and referring-domain count rules apply to the whole profile. A link that drops out of the per-domain cap while still live MUST NOT be reported as lost.
- **FR-031**: Each later run MUST diff against the previous snapshot and classify every difference as: new link, lost link, new referring domain, lost referring domain, anchor changed, target page changed, follow type changed, link broken (target returns an error), or spam spike.
- **FR-032**: Every diff entry MUST be stored and viewable in the backlink change history, with filters by type, domain, target page and date.
- **FR-033**: Links from excluded domains MUST be shown in the diff but MUST NOT create incidents or count toward rule totals.
- **FR-034**: Backlink rules MUST support: loss of a watched or important domain; number of referring domains lost within a window; share of referring domains lost within a window; number of dofollow links lost to a given page; percentage drop of links to a given page; new links from spam-flagged domains above a threshold.

**Rules and thresholds**

- **FR-040**: Each rule MUST define the metric, the scope, the comparison type, the window, the operator (absolute above/below, decrease or increase by percent, decrease or increase by points or positions, crossed out of a TOP N band, state changed to a value), the threshold, the minimum sample, the severity (critical or warning), the cooldown, and whether it is enabled.
- **FR-041**: System MUST ship five editable presets (small business, e-commerce, B2B, local business, agency) that create a project's rules; the defaults MUST include at least the thresholds in the table below. Presets differ only in thresholds and minimum samples, not in the rules available.
- **FR-042**: Users MUST be able to edit, disable and re-enable each preset rule per project, and reset a rule to its preset value. Custom rule kinds beyond the shipped set are out of scope for this version.
- **FR-043**: A rule MUST NOT fire when its minimum sample is not met, when the measurement is not complete, during the grace period, or before one full observation after the baseline exists.

| Area | Critical | Warning |
|------|----------|---------|
| Indexation | Priority URL gets `noindex`; indexable pages drop 5% | Indexable pages drop 3% |
| Server | Any 5xx on the home page or a money page | 5xx on more than 1% of checked pages |
| Rankings | TOP 10 keyword drops ≥5 positions; TOP 3 keyword leaves TOP 10 | TOP 10 keyword drops ≥3 positions; TOP 10 keyword leaves TOP 20 |
| Search Console | Clicks drop 30% with ≥100 clicks in the comparison window | Clicks drop 15% with the same minimum |
| Analytics | Organic conversions drop 25% with sufficient sample | Drop 15% |
| Backlinks | Loss of a watched domain, or 3 important domains in 7 days; >10% of referring domains lost in 30 days | Loss of one quality domain; >5% of referring domains lost in 30 days |
| Performance | LCP >4 s, INP >500 ms or CLS >0.25 | LCP >2.5 s, INP >200 ms or CLS >0.1 |
| AI Visibility | Visibility down 10 percentage points across two runs | Down 5 percentage points |
| SSL | Certificate expires in <14 days | <30 days |

**Incidents**

- **FR-050**: When a rule fires, System MUST create an incident or, if an open incident exists for the same rule and scope, update it (current value, delta, last seen, evidence) instead of creating a new one.
- **FR-051**: An incident MUST have a life cycle: detected → acknowledged → in progress → resolved. At any of these statuses it can also be muted until a chosen date, which keeps its status. Every status, severity, assignee and mute change MUST be recorded in the incident history with who made it and when.
- **FR-052**: Each incident MUST show: what changed, when it was first and last seen, the current value, the comparison value and delta, what it was compared against (previous period, baseline or snapshot, and its dates), the affected URLs or keywords, the evidence (for example the observed HTTP response, directive, diff entries or ranking URL), the data source, a suggested fix, and the assignee.
- **FR-053**: System MUST automatically resolve an incident when the next complete evaluation finds the condition no longer met, and record the resolving value. Evaluations with incomplete data MUST NOT resolve an incident.
- **FR-054**: When a resolved incident's condition returns within the rule's cooldown, System MUST reopen that incident rather than create a new one.
- **FR-055**: When an open incident's condition crosses into a higher severity, System MUST raise its severity and send one escalation notification.
- **FR-056**: Users MUST be able to assign an incident to any member of the project's organization and unassign it.
- **FR-057**: Users MUST be able to create an Action from an incident in one step; the Action MUST be prefilled from the incident (title, affected items, evidence, suggested fix, assignee), linked both ways, and the incident MUST move to in progress. Completing the Action MUST NOT by itself resolve the incident; resolution follows the data (FR-053).
- **FR-058**: Users MUST be able to mute an incident or a whole rule until a chosen date (for example during a deployment); while muted, incidents keep updating but send no notifications.

**Notifications**

- **FR-059**: Each monitored project MUST have one or more responsible members, chosen during setup (default: the member who enables monitoring). New incidents MUST be assigned to the first responsible member unless reassigned. If a responsible member leaves the organization, they are removed from the list and their open incidents become unassigned; if the list becomes empty, an in-app warning asks the organization to pick a new one.
- **FR-060**: System MUST notify in the app, for every new incident, escalation, assignment and recovery, the project's responsible members, the incident's assignee and members who opted into that project, subject to each person's severity filter. Other members see incidents in the alert center but are not notified.
- **FR-061**: System MUST send email notifications to the recipients defined in FR-060 who enabled email, filtered by severity, for new incidents, escalations, assignments to them and recoveries.
- **FR-062**: Notifications from one run for one project MUST be grouped into a single message per recipient and channel.
- **FR-063**: An open incident MUST NOT generate another notification on re-detection unless its severity rises, it is reassigned, or it reopens after the cooldown.
- **FR-064**: Recovery MUST generate its own notification, separate from the original alert.
- **FR-065**: Members MUST be able to opt into a weekly digest per organization (P3).

**Dashboards and alert center**

- **FR-070**: The project dashboard MUST show the health score with its per-area breakdown, each enabled area's key metrics with the previous-period comparison and freshness, active incidents, the change history and recommended next steps (the suggested fixes of open incidents and open linked Actions).
- **FR-071**: The agency dashboard MUST show, across the organization's monitored projects: critical incident counts, projects with the largest drops, projects without a fresh measurement, health scores, lost backlinks, ranking drops, recently resolved incidents, and projected and used credits.
- **FR-072**: The alert center MUST list incidents across the organization's projects with filters by project, severity, area, status, date range and assignee, including "assigned to me".

**SEO Health Score**

- **FR-080**: System MUST compute a 0–100 health score per project from area scores weighted: indexation and technical 25%, rankings and visibility 20%, traffic and conversions 20%, backlinks 15%, performance 10%, AI Visibility and local 10%.
- **FR-081**: Areas with no enabled or connected monitor MUST be left out and their weight redistributed proportionally; the score MUST say which areas it covers.
- **FR-082**: While a critical incident on the home page or a money page is open (not resolved; muted still counts), the score MUST be at most 59, whatever the weighted average, and the dashboard MUST name the capping incident. The cap lifts on the first score calculation after the incident resolves. Score bands: 0–49 poor, 50–59 needs attention, 60–79 good, 80–100 very good.

**Cost and limits**

- **FR-090**: Before enabling or changing paid monitors (rankings, backlinks, performance (Lighthouse), AI Visibility), System MUST show the projected monthly credit use per monitor and in total, derived from the current asset counts and frequencies, and the confirm step MUST require it to be seen.
- **FR-091**: Users MUST be able to set a monthly credit limit per project. System MUST block enabling a configuration whose projection exceeds it, and pause paid monitors when actual use reaches it (see Edge Cases).
- **FR-092**: Monitoring runs MUST be charged through the existing credit metering, at the same price as the equivalent manual check.

**Agent access**

- **FR-095**: Agents connected over MCP MUST be able to: list incidents for a project with the alert center filters (FR-072), read one incident with its evidence, comparison basis and history (FR-052), read the project's monitoring summary (enabled monitors, freshness, health score with breakdown), read the backlink change history, change an incident's status, mute date or assignee, and create an Action from an incident (FR-057). These changes follow the same rules and history as in the app.
- **FR-096**: Agents MUST NOT be able to enable or disable monitoring or edit monitors, priority assets, rules or credit limits in this version; those actions require the app, where the cost preview is shown.

**Isolation and access**

- **FR-100**: All monitoring data (profiles, assets, measurements, diffs, rules, incidents, notifications) MUST be scoped to a project and readable or writable only by members of that project's organization, on every screen, export and agent tool.
- **FR-101**: Email notifications and digests MUST include only projects the recipient can access, and links in them MUST require sign-in.

### Key Entities

- **Monitoring Profile**: one per project. Whether monitoring is on, time zone, baseline window, monthly credit limit, applied preset, and per monitor: enabled, frequency, last successful run, next run.
- **Monitored Asset**: something a project watches: a page (with a priority and a money-page flag), a keyword or keyword group (linked to the Rank Tracker's keywords), an AI Visibility prompt group, or a competitor. Belongs to one project. Referring-domain marks (watched, important, excluded) belong to the backlink domain records below.
- **Monitor Run**: one execution of one monitor for one project: start and end time, outcome (complete, partial, failed), failure reason, credits used.
- **Metric Snapshot**: one measurement from a run: metric, scope (project or a monitored asset), collection time, value, previous value, sample size, source, data quality.
- **Backlink Snapshot and Backlink Change**: the stored link profile at a run (all referring domains with their user mark, plus capped links per domain as in FR-030), and each classified difference between two consecutive snapshots with old and new values.
- **Threshold Rule**: metric, scope, comparison, window, operator, threshold, minimum sample, severity, cooldown, enabled, and whether it was edited from its preset. Belongs to one project.
- **Alert Incident**: created by a rule for one scope. Status, severity, title, description, metric, current value, comparison value, delta, first detected, last seen, resolved at, muted until, assignee, evidence, suggested fix, data source, link to an Action. Has a history of status, severity, assignee and mute changes.
- **Project Responsible Member**: links a project to the members responsible for it, in order; the first is the default assignee.
- **Notification Preference**: per member and organization: which channels (in-app, email) and which severities they receive, which projects they opted into beyond those they are responsible for, and whether they get the weekly digest. Slack, Teams and webhooks are later channel types.
- **Health Score**: computed per project per day from area scores, with the areas covered and any cap reason.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A lost link from a domain marked important appears as a correctly classified diff entry and an incident within one backlink run after it disappears from the source data, in 100% of test cases.
- **SC-002**: A priority page that starts returning `noindex` or a 5xx produces a critical incident no later than the next daily indexation run.
- **SC-003**: A tracked keyword dropping by the configured number of positions produces an incident on the first successful reading that shows the drop; failed readings produce zero incidents.
- **SC-004**: Re-detecting the same open problem on 7 consecutive daily runs produces exactly one incident and one notification per recipient and channel.
- **SC-005**: When data returns to normal, the incident is resolved and a recovery notification sent on the first complete evaluation, in 100% of test cases.
- **SC-006**: Incomplete recent Search Console days produce zero incidents across a test set of drops confined to non-final days.
- **SC-007**: 100% of incidents show their evidence, data source and comparison basis.
- **SC-008**: A member can assign an incident and create a linked Action from it in under 30 seconds.
- **SC-009**: Access tests across two organizations find zero cases where one organization can read or change another's monitoring data.
- **SC-010**: The projected monthly cost is visible before every enable or change of a paid monitor, and actual monthly use stays within 15% of the projection when assets and frequency are unchanged.
- **SC-011**: An agency member can set up monitoring for a new client project with a preset in under 5 minutes.
- **SC-012**: In the first month of use, at least 80% of incidents are rated by users as real issues (not dismissed as false alarms).

## Assumptions

- **Delivery scope**: this spec covers stage 1 (foundation) and the operational monitors first, as the user requested: P1 = profile, schedule, measurements, completeness checks, 28-day baseline, deduplicated incidents, and the backlink, indexation, ranking and Search Console monitors, plus the incident flow (assignment, Action from incident, mute) and in-app notifications, since these are acceptance criteria. P2 = Analytics, email, project and agency dashboards, health score. P3 = performance, AI Visibility, SSL, weekly digest. Each priority can ship on its own.
- An agency is an OpenSEO organization and a client is a project; there is no separate client entity. Every organization member can see and work every incident in the organization's projects, matching today's role model where invitees are admins; only who gets notified is limited (FR-059, FR-060).
- Assignees are organization members. External client contacts do not get accounts or notifications in this version.
- Search Console data for roughly the last 2–3 days is treated as not final; the exact cutoff follows what the source reports as final.
- Backlink data comes from the same provider as the existing backlinks tool, so "first seen", "last seen" and spam flags follow that provider's definitions. A link counts as lost when the provider no longer reports it as live.
- "Quality domain" for the backlink warning rule means a domain whose authority score is above a configurable threshold or that the user marked important.
- Indexation checks fetch the priority pages, robots.txt and the sitemap directly and do not cost credits; a full crawl stays a monthly or manual site audit.
- Health score area formulas (how each area becomes 0–100) are decided in planning; the weights and cap in FR-080–FR-082 are fixed.
- Self-hosted instances run the same monitors with their own provider keys; where credits do not apply, the cost preview shows the estimated provider usage instead.
- Email is sent through the app's existing transactional email sender.
- Suggested fixes are fixed texts per rule type in this version, not model-generated.

## Out of Scope

- Competitor monitoring, including "a competitor gained a link from a domain we don't have" (phase 2).
- Google Maps, Local SEO and review monitoring (phase 2); the local share of the health score weight is redistributed until then.
- Automatic content change monitoring and cannibalization alerts (phase 2).
- Slack, Teams and webhook channels (phase 2).
- White-label reports and monthly management reports (phase 2).
- Model-generated remediation recommendations and automatic anomaly detection beyond fixed thresholds (phase 2).
- Monthly full crawl scheduling, competitor comparison, trend analysis and threshold review (phase 2).
- Changing monitoring configuration through agent tools (FR-096).
