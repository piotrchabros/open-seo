# Quickstart: Validating Article Titles and the Article SEO Checker

Run locally with `pnpm dev` (or `pnpm dev:everyapp`). Free steps need no keys. Steps marked **[PAID]** need an OpenRouter key and the user's approval.

## Checker (US1)

1. Create a Polish project (location Poland, language `pl`) with a domain.
2. Paste an article (New article → Optimize → paste) with: no keyphrase in the first paragraph, one image without alt text, one paragraph of 180 words, no links.
3. Set the focus keyphrase "buty do biegania" and write "butów do biegania" in the second paragraph.
4. Expected: `keyphrase_introduction` red; `image_alt` red with count 1; `paragraph_length` orange; `internal_links` red; `outbound_links` orange; the inflected form counts toward density.
5. Add the keyphrase to the first paragraph in the editor. Expected: the rule turns green within 1 second, without saving.
6. Save. Expected: the library shows the article's two score dots, and the "Needs work" filter includes it while any score is not green.

## Own article (US2)

1. New article → Optimize → URL of a public page with a title and meta description.
2. Expected: SEO title and meta description are prefilled from the page; the slug comes from the URL path; the check result is shown.
3. Upload a `.docx` or `.md` file. Expected: the same rules run; the focus keyphrase is empty with up to 5 suggestions from the project's keywords found in the text.

## Titles (US3)

1. In a project with a built content plan, open a topic.
2. Expected: up to 3 Polish titles, each naming its keyword and monthly volume; no new keyword data is bought (the content keyword fetch log does not grow).
3. Choose a title. Expected: a new article with that title, its keyword as focus keyphrase, and a link to the topic.
4. **[PAID, about $0.014 at most]** Polish the titles after confirming the estimate. Expected: each title keeps its keyword; a title that lost it shows the rule title.

## Generation revision (US4)

1. **[PAID]** Generate an article with a key. Expected: the estimate includes the revision round.
2. Expected: the version history has `generated` and, when used, `revised`; the item says whether the revision was used, not used or skipped, with red rule counts before and after.

## MCP (US5)

1. Call `check_article` with `itemId`. Expected: every rule with color, value, target and hint; no write.
2. Call `check_article` with `text` and `keyphrase` only. Expected: the same shape, nothing saved.
3. Call `update_content_item` with `focusKeyphrase` and a fixed text through the existing version path, then `check_article` again. Expected: the fixed rule is green.
4. Call `suggest_article_titles` without `polish`. Expected: rule titles, free.

## Automated checks

- `pnpm test` covers the checker on fixture articles in Polish and English (SC-002), the 50 Polish inflected forms (SC-003), title selection, the revision acceptance rules and the new tools' output schemas.
- `pnpm ci:check` and the production build pass.
