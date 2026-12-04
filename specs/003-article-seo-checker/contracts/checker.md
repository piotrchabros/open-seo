# Contract: Article Checker Rules

Module: `src/shared/article-check/`. Entry point:

```ts
checkArticle(input: {
  markdown: string;
  title: string;              // the SEO title if set, else the article title
  metaDescription: string | null;
  slug: string | null;
  keyphrase: string | null;
  synonyms: string[];
  language: string;           // ISO 639-1, e.g. "pl"
  projectDomain: string | null;
  usedKeyphrases: { itemId: string; title: string }[] | null; // other items with the same normalized keyphrase; null = not known yet (unsaved keyphrase)
}): ArticleCheck
```

Pure and synchronous: no I/O, no clock, no randomness. The same input always gives the same output in the browser and on the server.

## Text model

- Paragraph: a Markdown paragraph token. List items and table cells are not paragraphs for paragraph rules, but their words count toward text length and density.
- Introduction: the first paragraph.
- Subheading: a level 2 or level 3 heading.
- Sentence: split on `.`, `!`, `?`, `…` followed by whitespace or the end, and on line breaks. Common abbreviations in the language module do not end a sentence.
- Word: an `Intl.Segmenter` word segment that is word-like.
- Images: Markdown images and `<img>` in inline HTML. Links: Markdown links and `<a href>`. Internal means the host equals the project domain or one of its subdomains. Outbound means another host. Relative links count as internal. `#anchor` and empty links count as neither.
- Keyphrase match: research.md R3. Synonyms count for placement rules only.
- Text under 100 words: density, subheading, sentence, passive and transition rules are `orange` with value "too short".

## SEO rules

| Rule | Green | Orange | Red |
|---|---|---|---|
| `keyphrase_title` | match within the first half of the title | match later in the title | no match |
| `keyphrase_introduction` | match in the first paragraph | match only in the first two sentences after it | no match |
| `keyphrase_subheadings` | 30–75% of subheadings match (needs at least 2 subheadings) | 1 match below 30%, or above 75% | none match; `na` with fewer than 2 subheadings |
| `keyphrase_density` | 0.5–3% | below 0.5%, or 3–4% | 0 matches, or above 4% |
| `keyphrase_density_paragraph` | no paragraph of at least 50 words above 4% | — | any such paragraph above 4% (each named) |
| `keyphrase_slug` | slug contains every content word stem | — | slug set and missing a stem; `na` without a slug |
| `keyphrase_meta_description` | match | — | no match; `na` without a meta description |
| `meta_description_length` | 120–156 characters | 1–119 or 157–200 | missing, or over 200 |
| `seo_title_length` | 30–60 characters | 1–29 or 61–70 | over 70 |
| `text_length` | at least 300 words | 200–299 | under 200 |
| `image_alt` | every image has alt text | no images | any image without alt text (count named) |
| `image_alt_keyphrase` | at least one alt matches (with 1–4 images); 30–70% of alts match (5 or more) | other shares | no alt matches; `na` without images |
| `internal_links` | at least 1 | — | none (orange when no project domain is known) |
| `outbound_links` | at least 1 | none | — |
| `links_per_paragraph` | no paragraph with more than 3 links | any paragraph with more than 3 (each named) | — |
| `previously_used_keyphrase` | not used by another item | used by 1 or more other items (each linked) | — (`na` while the typed keyphrase is not saved yet) |

Keyphrase rules are `na` with the hint "Set a focus keyphrase" when no keyphrase is set.

## Readability rules

| Rule | Green | Orange | Red |
|---|---|---|---|
| `sentence_length` | at most 25% of sentences over 20 words | 25–30% | over 30% |
| `paragraph_length` | no paragraph over 150 words | longest is 151–200 words | any over 200 (each named) |
| `subheading_distribution` | no text block over 300 words without a subheading | 301–350 | over 350 (each named); `na` under 300 words |
| `passive_voice` | at most 10% of sentences | 10–15% | over 15%; `na` without a language module |
| `transition_words` | at least 30% of sentences | 20–30% | under 20%; `na` without a language module |

## Scores

Per group: `green` when no rule is red and at most 2 are orange; `red` when 3 or more are red; `orange` otherwise. `na` rules are ignored.

## Hints

Each rule has one fixed English hint per color in `src/shared/article-check/hints.ts`, with the value and location filled in. No hint text comes from Yoast.
