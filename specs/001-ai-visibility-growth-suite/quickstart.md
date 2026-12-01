# Quickstart: validating the AI Visibility Growth Suite

This guide holds the end-to-end checks for each story. Each story's PR must pass its own section, plus the shared gates.

## Prerequisites

- `pnpm install` and `pnpm db:migrate:local`. The migrations for both dialects come from `pnpm db:generate`.
- An `OPENROUTER_API_KEY` in `.dev.vars`, needed for US1 assessment and for US4, US5, US6 and US7.
- `DATAFORSEO_*` credentials, needed for AI visibility runs (US1, US4, US5 and US9 data).
- A seeded project with a website, an AI tracker, at least 5 prompts in 2 or more topics, and 2 or more completed runs at least 7 days apart. For the movers check, backdate `ai_runs.created_at` in local data.
- A local test site with Organization markup on `/` and none on `/no-schema`. Run any static server and expose it through a tunnel, because private addresses are blocked by design.

Run the app with `pnpm dev`, or with `pnpm dev:everyapp` to test Every App mode (the US8 public route and the gateway LLM).

## Shared gates (every PR)

```bash
pnpm types:check && pnpm lint && pnpm knip && pnpm format:check && pnpm test
pnpm ci:check          # includes the plugin skill sync check
```

Every PR must also meet these conditions:

- The schema-parity test passes, and there is one migration for each dialect.
- Every new MCP tool appears in `tools/list`. Use the `verify-local-mcp` skill.
- All three `plugin.json` files carry the same bumped version.

## US1: Visibility metrics

1. Open AI Visibility → Overview, then choose the last 30 days. Visibility, reach index, average position and the sentiment split appear overall, per engine and per topic.
2. Cross-check one prompt: count the answers that mention the brand in the Answers tab. The number must equal the visibility × answers shown.
3. Set two 7-day windows. "Biggest changes" lists prompts by |Δ|. Then switch to a 3-day window: the panel shows the minimum-period message.
4. Answers tab: filter on brand = own and sentiment = negative. Only matching rows remain.
5. Sources tab: switch periods (7d … all). The per-engine counts change accordingly.

## US2: AI-readiness audit

1. Add `https://<tunnel>/`. The row shows an outcome for each of the 8 checks, the reading age, the Q/A ratio and the score (passed / applicable). Clicking the row shows the fix text.
2. Add `https://<tunnel>/does-not-exist-host`. The row shows "could not be checked", and usage does not go up.
3. In hosted mode, with the plan limit set to 1, try to add a second URL. Expect `ALLOWANCE_EXHAUSTED`, with the reset date in the message.
4. Export CSV. The file has one row per URL and one column per check.

## US3: Schema loop

1. Check `/no-schema` in page mode. A recommendation appears ("generate Organization…") with a priority and a reason.
2. Click Generate. The JSON-LD is valid (paste it into a schema validator) and is pre-filled from the project profile.
3. Add the markup to the page, then click Mark deployed. The stage becomes `recheck`. After the re-check completes, the recommendation is `resolved`.
4. Run a site-mode check. The discovered pages are grouped under the domain in history.

## US4: Prompt Intelligence

1. Add 3 prompts. Within a minute, "awaiting rating" drops to 0 and each prompt shows a priority, health, fit and funnel stage.
2. The funnel matrix total equals the monitored prompt count, and the header names the least covered stage.
3. Override one prompt's priority. Edit that prompt's text. The new prompt keeps the override, shown as user-set.
4. Bulk-archive 2 prompts. They disappear from Monitored, appear in Archive, and the next run skips them.

## US5: Brand analysis

1. Click Run analysis. The estimate is shown first. When the run completes, a point is added to the history timeline.
2. The gap table lists topics, each with a leader, a gap %, both explanations and linked answers.
3. Add a deliberately wrong fact to an answer fixture, for example the wrong city. The consistency audit lists it.
4. In hosted mode with depleted credits, the run is refused with the plan-limit banner.

## US6: Knowledge base

1. Click "Create catalogs from groups". One catalog is created per topic.
2. Upload a PDF and a DOCX, and add one URL. Each shows its character count and coverage tags once processing finishes.
3. Move a catalog to the shared base, then switch to another project in the same organization: the catalog is visible there. Users in another organization can't see it.
4. Delete a document. It appears in Trash, and restoring it puts it back.

## US7: Content studio

1. Recommendations show one "write" item per uncovered prompt, ordered by priority.
2. Click New article → "Write for a monitored prompt". Pick 1 document (coverage shows n/5), choose a style, edit the brief and generate. The article contains markers on any unverified claims.
3. Edit the article and save it. The version history shows both the generated and the edited versions.
4. Mark it published with a tunnel URL, then click Request indexing. IndexNow submits it, and the GSC index state shows if Search Console is connected.
5. Seed an `ai_sources` row with that URL. The library's citation count becomes 1 and the status moves to `tracked`.

## US8: AI and crawler traffic

1. Connect the site with the snippet method. Copy the token, which is shown only once.
2. Send hits to the ingest endpoint:
   ```bash
   curl -X POST "$APP/api/bot-hits" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
     -d '{"events":[{"ts":"…","ua":"Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)","ip":"<an OpenAI range IP>","host":"<domain>","path":"/","status":200,"ms":50},
                    {"ts":"…","ua":"…ChatGPT-User/1.0…","ip":"<OpenAI range IP>","host":"<domain>","path":"/pricing","status":200,"ms":70},
                    {"ts":"…","ua":"…GPTBot…","ip":"198.51.100.1","host":"<domain>","path":"/x","status":404,"ms":20}]}'
   ```
   The response is `202`. The third event is stored as unverified and doesn't appear in the totals.
3. Check edge cases: a wrong token returns `401`, a body over 1 MB returns `413`, and a foreign host is ignored.
4. After the hits fall into a completed day (or a backdated `ts`), the AI tab shows the visits, the platform share, `/pricing` under ChatGPT fetches, and the crawl health.
5. Sync the sitemap. Coverage shows its totals, and `/` shows as recent.
6. With GA4 connected, the overview shows the AI referral sessions for chatgpt.com and perplexity.ai.

## US9: Ads in AI answers

1. Enable ad tracking, then run the tracker with Google AI Overview on a commercial query. Any paid items appear with their advertiser and prompt.
2. Select ChatGPT. The page shows "ads not collected for this engine", not 0.
3. With no ads in the window, the empty state and the "N of N prompts still free" insight appear, with a link to the free prompts.
