---
title: "Monitoring"
description: "Watch a site's indexation, rankings, traffic, backlinks, performance and AI visibility, and get an alert with evidence and a suggested fix when something breaks."
---

Monitoring checks a project on a schedule and tells you when something goes wrong: a key page set to noindex, a keyword falling out of the TOP 10, a drop in Search Console clicks, a lost referring domain, a slow page, or a certificate about to expire. Each problem becomes one incident with the numbers behind it, a suggested fix and a history of everything that happened to it.

Open **Monitoring** in a project's sidebar. It has four tabs: **Overview**, **Alerts**, **Backlink changes** and **Settings**.

## Set it up

Monitoring is off until you turn it on in **Settings**. The setup asks for:

1. **A preset**: Small business, E-commerce, B2B, Local business or Agency. Presets set the alert thresholds; you can edit any of them later.
2. **The monitors** to run, and how often where there's a choice.
3. **The people responsible.** They get the project's alerts, and the first one is the default assignee of new incidents.
4. **Priority pages and keywords.** The home page and money pages matter most: a critical incident on one of them caps the health score.

Before you save, the setup shows what the paid monitors add to your monthly credits. Nothing is charged until the first scheduled run.

## The monitors

| Monitor | How often | Watches | Cost |
|---|---|---|---|
| Indexation | Daily | noindex, canonical, HTTP status and robots.txt on priority pages, plus up to 100 sitemap URLs | No credits |
| Search Console | Daily | Clicks, impressions, CTR and average position from final data | No credits |
| Google Analytics | Daily | Organic sessions, key events, transactions and revenue | No credits |
| SSL certificate | Daily | Days until the certificate expires | No credits |
| Rankings | Weekly or daily | Every keyword in the project's rank trackers | Credits |
| Priority keywords | Daily | Priority keywords the tracker wouldn't check that day | Credits |
| Backlinks | Weekly | New and lost links and referring domains | Credits |
| Performance | Weekly | Mobile LCP, INP and CLS on up to 10 priority pages | Credits |
| AI Visibility | Weekly | Brand visibility from the AI Visibility tracker | Credits |

Search Console and Google Analytics need the property connected under Settings > Integrations. If the connection breaks, you get a "data source disconnected" warning and the area shows **Not connected** until you reconnect.

The Rankings and AI Visibility monitors read your existing trackers. While they're on, a tracker that checks less often than the monitor is raised to match it. Turning the monitor off puts the tracker's old schedule back.

## The first runs

Each monitor's first complete run is its baseline and opens no incidents. Alerts start from the second run, so a site that already has problems doesn't flood you on day one.

## Thresholds

Each rule has a critical and a warning level. A few examples from the Small business preset:

- A priority page set to noindex, blocked by robots.txt, or redirecting the home page to another host: critical.
- A TOP 3 keyword falling below position 10: critical. A TOP 10 keyword falling below 20: warning.
- Search Console clicks down 30% week over week: critical. Down 15%: warning.
- Organic key events down 25%: critical.
- Four or more referring domains lost in a week, or any domain you marked important: critical.
- LCP above 4 seconds: critical. Above 2.5 seconds: warning.
- Brand visibility down 10 points across two runs in a row: critical.
- A certificate expiring within 14 days: critical. Within 30: warning.

Traffic rules have a minimum sample. With fewer clicks or key events than that in the previous week, a drop doesn't alert, and the Overview shows "Volume too low to alert" next to the number. The presets differ mainly here: E-commerce and Agency need 100 clicks before a click drop counts, Local business needs 30.

Change any rule under **Settings**. Each one shows the preset's value next to yours.

## Incidents

One problem is one incident, however many runs see it. An incident moves through:

1. **Detected**: a run found it.
2. **Acknowledged**: someone has seen it.
3. **In progress**: someone is working on it. Creating an action from the incident moves it here.
4. **Resolved**: the next complete measurement no longer shows the problem. A partial or failed run never resolves anything.

If the same problem comes back within the rule's cooldown, the old incident reopens instead of a new one starting. You can also close an incident by hand; if the data still shows the problem, monitoring opens it again.

Open an incident to see the current and compared values, the period they cover, the data source, evidence links, the suggested fix and its history. From there you can assign it, mute its notifications until a date, or **Create action** to add it to [Actions](/docs/actions) with the fix and evidence filled in. Finishing the action doesn't close the incident; the next measurement does.

The **Alerts** tab lists a project's incidents. The organization-wide list, with every monitored project, is under **Monitoring** in the account menu, next to **Settings**.

## Notifications

The bell in the sidebar shows new, escalated and recovered incidents for the projects you're responsible for or subscribed to, plus anything assigned to you. Under **Monitoring notifications** in your account **Settings** you choose:

- Which severities reach you in the app (all by default).
- Which severities reach you by email (critical by default). You get one email per run, listing every incident it found.
- A weekly digest every Monday: opened and resolved incidents, referring domains gained and lost, and credits used per project.
- Which other projects to follow.

Email needs the hosted app, or a self-hosted install with Loops configured.

## Health score

The Overview starts with an SEO Health Score from 0 to 100. Each monitored area starts at 100 and loses 35 points per open critical incident and 10 per warning, muted ones included. The total weighs the areas: technical 25, rankings 20, traffic 20, backlinks 15, performance 10, AI visibility 10. Areas you don't monitor are left out rather than counted as perfect.

A critical incident on the home page or a money page caps the score at 59, and the card names that incident. Scores of 80 and up are very good, 60 to 79 good, 50 to 59 needs attention, and below 50 poor.

Below the score, each area shows its key numbers with the previous value, when they were measured, and a **No fresh measurement** badge when a monitor has missed two of its intervals.

## Backlink changes

The **Backlink changes** tab lists what the weekly backlink run found:

- New link, lost link
- New domain, lost domain
- Anchor changed, target changed, follow changed
- Broken
- Spam spike

Mark a referring domain **Watched** or **Important** to fetch all of its links every run and alert as soon as you lose it. Mark it **Excluded** to ignore it. For other domains the run samples up to 20 links each, and a link that only drops out of the sample isn't reported as lost.

## Credits and limits

The paid monitors use credits like the tools they run on. Only extra checks count: if your rank tracker already runs weekly, a weekly Rankings monitor adds nothing.

Set a monthly credit limit for a project in **Settings**. When a paid run would go over it, or your balance runs out, the run is skipped and you get a "paid monitoring paused" warning. Free monitors keep running.

## SSL certificates

The SSL monitor reads public Certificate Transparency logs, which list every certificate issued for your domain. It assumes the newest certificate that's valid today is the one your server uses. If your server still serves an older certificate after a renewal, the monitor won't notice. Check the certificate in your browser when in doubt.

## Use it from an AI assistant

Over [MCP](/docs/mcp-tools), an assistant can read the monitoring summary, list and open incidents, read backlink changes, update an incident and create an action from it. It can't turn monitoring on or change monitors, pages, thresholds or limits.
