# Article SEO checker and demand-based titles

Before this feature the content studio wrote and stored articles but never said whether one was in shape for search. A person had to copy the text into another tool to learn that the keyphrase was missing from the introduction or that a paragraph ran to 200 words. Titles were typed by hand or copied from the topic name, even though the topic already held keywords with search volumes.

This feature adds four things on top of the content studio: one article checker that runs everywhere an article is shown or written, SEO fields stored on each article, titles built from a topic's keyword demand, and one revision round for generated articles against the checker's red rules. Agents get the same checker and fields over MCP.

## The checker

### One pure module

The checker is a single module shared by the browser editor, the server and the agent tools. It takes the Markdown, the SEO fields, the project's language and domain, and the other articles that use the same keyphrase. It returns every rule with a color, a hint, the measured value, the target and where the problem is, plus a score per group. It does no I/O and reads no clock, so the same input gives the same result in the editor, in the stored scores, over MCP and in the revision round.

Markdown is read with the Markdown lexer the app already ships, and words are counted with the platform's word segmenter, so the checker adds no dependency. HTML inside Markdown is read as text; images and links in inline HTML count like their Markdown forms. A link is internal when its host is the project domain or one of its subdomains, or when it is relative.

The editor runs the checker in the browser shortly after typing stops. A result has to appear within a second without saving, and a server round trip per edit would spend Worker time on every keystroke for no gain.

Extending the existing readiness checks was rejected. They run on the server, read pages as HTML and have no notion of paragraphs, sentences or a keyphrase.

### Rules

There are 16 SEO rules and 5 readability rules. The SEO rules cover the keyphrase in the title, introduction, subheadings, slug, meta description and image alt text, keyphrase density over the text and per paragraph, the lengths of the SEO title, meta description and text, image alt text, internal and outbound links, links per paragraph, and whether another article of the project already targets the same keyphrase. The readability rules cover sentence length, paragraph length, the distance between subheadings, passive voice and transition words.

Each rule is green, orange, red or not available. A rule is not available when it can't be measured honestly: keyphrase rules without a keyphrase, subheading rules with too few subheadings, slug and meta description rules when those fields are empty, and passive voice and transition words in a language without word lists. A text under 100 words marks the rules that need a sample as too short rather than guessing. A group's score is green when nothing is red and at most two rules are orange, red with three or more red rules, and orange otherwise. Unavailable rules don't count.

### Why the rules are OpenSEO's own

The best-known open checker of this kind is GPL-3, and so are its word lists. OpenSEO is MIT, so bundling, porting or copying any of it would force a license change. Every rule, word list and hint was written from scratch for OpenSEO. The thresholds are the widely published numbers that writers already know (density between half a percent and three percent, 300 words, 20-word sentences, 150-word paragraphs, 300 words per subheading, a meta description around 120 to 156 characters). Numbers are facts, not code.

Depending on that package was rejected for the license. Asking a model to judge passive voice or flow was rejected because it is paid and not repeatable.

### Matching by endings

Polish inflects nouns and adjectives, so exact matching fails at once: "butów do biegania" must count for the keyphrase "buty do biegania". Each supported language has a module that turns a word into a stem by removing the longest matching ending from a list written for OpenSEO. Polish strips noun, adjective and verb endings; English strips plural and simple verb endings. Short words are not stemmed, and a stem keeps at least three letters. Other languages fall back to the first five letters of each word, the rule topic grouping already uses.

A keyphrase matches when all its content-word stems appear in order inside one sentence, with at most two other words between them. Stop words in the keyphrase are ignored. Synonyms count where a reader would accept them (introduction, subheadings, meta description, image alt text) but not for density, the title or the slug, which measure the main keyphrase.

A dictionary lemmatizer would match more forms, but it weighs several megabytes and can't ship to the browser, and the common one has an incompatible license. Ending stripping matches the large majority of real inflected forms. The common Polish change of a final t to c before -ie (aparat, aparacie) is mapped explicitly, only after a vowel and only for longer stems so unrelated words don't merge. Rarer stem changes still miss.

### Hints in English

Each rule has one hint per color, with the value and location filled in. Hints are in English, like the rest of the app, whatever the article's language.

## Stored fields and scores

Each article holds a focus keyphrase, up to five synonyms, an SEO title, a meta description and a slug. Synonyms live in their own table, one row per synonym, rather than in a JSON column. The keyphrase is stored normalized, so "another article uses this keyphrase" is a plain indexed equality on both SQLite and Postgres.

The full rule result is not stored. It is cheap to recompute and would go stale whenever a rule changes. Only the two group scores are stored, with the version they were computed from, so the library can show colored dots and a "Needs work" filter without loading article bodies. Every write that changes the body or the SEO fields rescores the article: saving a version, pasting, importing, uploading, a finished generation and saving the fields. Changing a keyphrase also rescores the articles that share the old or the new one. Opening an article whose stored scores are missing or older than its latest version rescores it, which covers articles written before the feature.

A separate one-to-one table for the SEO fields was rejected: every article read would need an extra join for no benefit. Storing results per version was rejected because they go stale after a rule change.

An article imported from a URL takes the page's title as its SEO title, its meta description, and a slug from the last segment of the URL path. Pasted and uploaded text is stored as given. Without a slug, the editor suggests one from the SEO title or title, with diacritics folded. When an article has no keyphrase, the editor suggests up to five of the project's keywords that appear in the text, ordered by search volume.

The editor checks against the SEO fields as they are typed, before they are saved, and falls back to the saved values after a save.

## Titles by rules

A topic in the content plan suggests up to three article titles. Each comes from one of the topic's keywords with the most monthly search volume in the project's market, then the most Search Console impressions. A keyword whose stems equal those of a keyword already chosen is skipped. Only equal stem sets count as repeats: long-tail keywords usually contain the main keyword, so a containment rule would leave most topics with a single title.

Each chosen keyword goes into one of three templates per language, written for OpenSEO in Polish and English, and kept in its base form. A question keyword stays a question. Other languages use the keyword with a capital first letter. A title longer than 60 characters drops the template and keeps the keyword. The titles use keyword data the topic build already stored, so suggesting them buys nothing and needs no model.

Choosing a title creates an article with that title, the keyword as its focus keyphrase, a link to the topic and the topic's brief. An article started from a topic's action gets the same link and the topic's strongest keyword. The link is a nullable topic column on the article without a foreign key, because one would close a cycle through the topic's action and its article. Every write of the column first reads the topic scoped to the article's project. Always creating an action for a chosen title was rejected because it forces the Actions flow on a simple choice.

### Optional polish with a model

When a language model is set up, a person can ask a model to rewrite the three titles. The call is paid, so it shows its maximum cost first and runs only after confirmation. The input and output are capped and only providers at or below a fixed price are used, so the shown estimate is a hard bound. If the bound changes between the estimate and the confirmation, the request is refused and the new price is shown.

A rewritten title is kept only if it still matches its keyword (using the checker's matching), is at most 60 characters and adds no number that is not in the keyword or the topic. Otherwise the rule title stays. Nothing is saved until the person chooses a title. Always using a model was rejected because self-hosted installs without a key would get no titles at all.

## The revision round

A generated article used to reach the user exactly as the model wrote it, even when the checker already showed red rules. Now, after the model writes an article from its brief, the checker runs on the draft with the article's SEO fields. If anything is red, the model gets one revision round. It sees the article in the same structured form it wrote, and only the red rules with their hints.

The revision is used only if it changes the text, has no more red rules than the draft, keeps every source the draft cited, adds no number that is absent from the draft and its sources, and adds no unsupported paragraph. Otherwise the draft stays current. Both versions are kept: the draft as Generated and a used revision as Revised. The article records whether the round was used, not used or skipped, with the red rule counts before and after, and the editor shows it.

The round never fails a generation. When credits or the allowance run out before it, it is skipped and the draft is saved. When the revision call fails, the draft is saved and the round is marked not used. The pre-check for an article's credits covers both calls.

Only articles written from a brief get the round. An optimize item's text is the user's own, and it already gets its own revision with a list of changes; a second round would leave that list on a version that is no longer current.

A free-text revision of the Markdown was rejected: it would lose the source references and the marks on unsupported passages that the structured form carries. More than one round was rejected because each one is another full model call and the acceptance rules already stop a round that makes things worse.

## Agents

`check_article` runs the checker on an article by id, with its stored fields, or on Markdown passed in with an optional keyphrase, synonyms, title, meta description, slug and language. It is free and saves nothing; stored scores change only when the article is saved. With an id, the text-only fields are refused rather than ignored, so an agent can't believe it checked a keyphrase it never saved. In text mode, "previously used keyphrase" still compares against the project's articles.

`update_content_item` sets the five SEO fields, alone or with a new body or a status change, validating everything before it writes anything. It returns the fields with both scores. `generate_article` takes a suggested title with its `topicId` and `keyword`: the article is linked to the topic, gets its brief, and the keyword becomes its focus keyphrase. `suggest_article_titles` returns the rule titles for free; with polish it previews the cost and runs only with an explicit confirmation. The in-app AI Agent can check articles and suggest titles without approval, and asks for approval before a paid polish.

## Editor additions: preview, cornerstone, advanced fields

The editor's SEO panel also covers what writers expect from a WordPress SEO plugin's post box.

A Google preview shows the SEO title, the URL built from the project domain and slug, and the meta description as a result card, on desktop or mobile. It cuts the title near 600 px of Google's title font and the description near 156 characters on desktop and 120 on mobile. Without a meta description it shows the article's opening paragraph, as Google often does. Two bars under the card use the same bands as the length rules, so the bar and the rule never disagree.

An article can be marked as cornerstone content, one of the site's most important pages. The checker then asks for at least 900 words instead of 300 and turns a missing outbound link red instead of orange. The flag is stored on the article, so the stored scores follow it.

Two advanced fields, noindex and a canonical URL, are stored with the article. OpenSEO doesn't publish to a CMS, so they are not applied anywhere by OpenSEO itself: the editor and `get_content_item` hand them to whoever publishes the article. The preview warns when an article is set to noindex.

An insights block lists words, reading time at 200 words a minute, paragraphs, images, links and keyphrase uses from the checker's stats. A Flesch reading-ease score was left out: the formula is tuned for English and has no agreed Polish version.
