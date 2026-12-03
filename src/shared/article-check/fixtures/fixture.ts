import type { ArticleCheckInput, RuleId } from "@/shared/article-check";

/** One planted problem: `bad` triggers `rule`, `good` is the same article with the fix. */
export interface Fixture {
  name: string;
  rule: RuleId;
  bad: Partial<ArticleCheckInput>;
  good: Partial<ArticleCheckInput>;
}

export const baseInput: ArticleCheckInput = {
  markdown: "",
  title: "",
  metaDescription: null,
  slug: null,
  keyphrase: null,
  synonyms: [],
  language: "en",
  projectDomain: "example.com",
  usedKeyphrases: [],
};

// Short, neutral sentences: no keyphrase words, no transition words, no passive voice.
const FILLER = {
  en: [
    "The kitchen has a wide oak table near the window.",
    "Our neighbours grow tomatoes along the sunny fence.",
    "Fresh bread smells good early in the morning.",
    "A small dog sleeps under the wooden bench.",
    "Children draw colourful birds on thick paper.",
    "The river runs past the old stone mill.",
    "Many people enjoy a quiet walk in the park.",
    "Our cat likes the warm spot by the stove.",
  ],
  pl: [
    "Kuchnia ma szeroki dębowy stół przy oknie.",
    "Sąsiedzi hodują pomidory wzdłuż słonecznego płotu.",
    "Świeży chleb pachnie rano bardzo przyjemnie.",
    "Mały pies śpi pod drewnianą ławką.",
    "Dzieci rysują kolorowe ptaki na grubym papierze.",
    "Rzeka płynie obok starego kamiennego młyna.",
    "Wiele osób lubi spokojny spacer w parku.",
    "Nasz kot lubi ciepłe miejsce przy piecu.",
  ],
};

/**
 * Neutral body text of at least `words` words: whole passes over the eight
 * filler sentences, one paragraph per pass, separated by blank lines.
 */
export function filler(lang: "pl" | "en", words: number): string {
  const sentences = FILLER[lang];
  const perPass = sentences.join(" ").split(" ").length;
  const passes = Math.max(1, Math.ceil(words / perPass));
  return Array.from({ length: passes }, () => sentences.join(" ")).join("\n\n");
}
