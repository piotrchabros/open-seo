import { hintFor } from "./hints";
import { countMatches, findMatch, parseKeyphrase } from "./keyphrase";
import { languageFor } from "./language";
import { readabilityRules } from "./rules/readability";
import { seoRules } from "./rules/seo";
import { scoreGroup } from "./score";
import { buildTextModel } from "./text";
import type {
  ArticleCheck,
  ArticleCheckInput,
  HintContext,
  Keyphrase,
  RuleGroup,
  RuleOutcome,
} from "./types";

export { RULE_COLORS, RULE_IDS, SCORE_COLORS } from "./types";
export type {
  ArticleCheck,
  ArticleCheckInput,
  RuleId,
  RuleResult,
} from "./types";
export { paragraphRange } from "./locate";

/** Runs every SEO and readability rule over the article. Pure and deterministic. */
export function checkArticle(input: ArticleCheckInput): ArticleCheck {
  const language = languageFor(input.language);
  const model = buildTextModel(input.markdown, language, input.projectDomain);
  const keyphrase = parseKeyphrase(input.keyphrase, language);
  const synonyms = input.synonyms
    .map((s) => parseKeyphrase(s, language))
    .filter((k): k is Keyphrase => k !== null);
  const keyphraseCount = keyphrase
    ? countMatches(model.sentences, keyphrase)
    : 0;
  const density = model.words ? (keyphraseCount / model.words) * 100 : 0;

  const hintContext: HintContext = {
    hasKeyphrase: !!keyphrase,
    oneWordKeyphrase: keyphrase?.stems.length === 1,
    usedTitles: (input.usedKeyphrases ?? []).map((u) => u.title),
  };
  const group = (outcomes: RuleOutcome[]): RuleGroup => {
    const rules = outcomes.map((o) => ({
      ...o,
      hint: hintFor(o, hintContext),
    }));
    return { score: scoreGroup(rules), rules };
  };

  return {
    seo: group(
      seoRules({
        input,
        model,
        language,
        keyphrase,
        synonyms,
        keyphraseCount,
        density,
      }),
    ),
    readability: group(readabilityRules(model, language)),
    stats: {
      words: model.words,
      sentences: model.sentences.length,
      paragraphs: model.paragraphs.length,
      images: model.images.length,
      internalLinks: model.links.filter((l) => l.kind === "internal").length,
      outboundLinks: model.links.filter((l) => l.kind === "outbound").length,
      keyphraseCount,
      density: Math.round(density * 100) / 100,
    },
  };
}

/** Candidates (in input order) that match at least once in the text, up to `limit`. */
export function keyphrasesInText(
  markdown: string,
  candidates: readonly string[],
  language: string,
  limit: number,
): string[] {
  const lang = languageFor(language);
  const model = buildTextModel(markdown, lang, null);
  const found: string[] = [];
  for (const candidate of candidates) {
    if (found.length >= limit) break;
    const keyphrase = parseKeyphrase(candidate, lang);
    if (
      keyphrase &&
      model.sentences.some((s) => findMatch(s.stems, keyphrase) !== -1)
    ) {
      found.push(candidate);
    }
  }
  return found;
}

const HEADING_SEPARATOR = /\s[|\-–—·•]\s|:/;
const EDGE_PUNCTUATION = /^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu;
const HEADING_KEYPHRASE_WORDS = 4;

/** A short focus keyphrase from a heading or title: the part before the first separator, up to its 4th content word. Null when nothing is left. */
export function headingKeyphrase(
  text: string,
  language: string,
): string | null {
  const { stopWords } = languageFor(language);
  const kept: string[] = [];
  let contentWords = 0;
  for (const word of text.split(HEADING_SEPARATOR)[0].split(/\s+/)) {
    if (contentWords >= HEADING_KEYPHRASE_WORDS) break;
    kept.push(word);
    const bare = word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
    if (bare && !stopWords.has(bare)) contentWords++;
  }
  const phrase = kept.join(" ").replace(EDGE_PUNCTUATION, "");
  return phrase || null;
}
