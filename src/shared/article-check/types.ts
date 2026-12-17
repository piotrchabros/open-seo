export const RULE_IDS = [
  // SEO (output order of the seo group)
  "keyphrase_title",
  "keyphrase_introduction",
  "keyphrase_subheadings",
  "keyphrase_density",
  "keyphrase_density_paragraph",
  "keyphrase_slug",
  "keyphrase_meta_description",
  "meta_description_length",
  "seo_title_length",
  "text_length",
  "image_alt",
  "image_alt_keyphrase",
  "internal_links",
  "outbound_links",
  "links_per_paragraph",
  "previously_used_keyphrase",
  // Readability (output order of the readability group)
  "sentence_length",
  "paragraph_length",
  "subheading_distribution",
  "passive_voice",
  "transition_words",
] as const;
export type RuleId = (typeof RULE_IDS)[number];

export const RULE_COLORS = ["green", "orange", "red", "na"] as const;
export type RuleColor = (typeof RULE_COLORS)[number];
export const SCORE_COLORS = ["green", "orange", "red"] as const;
export type ScoreColor = (typeof SCORE_COLORS)[number];

export interface RuleLocation {
  paragraph?: number; // 1-based paragraph index
  heading?: number; // 1-based subheading index
  image?: number; // 1-based image index
}

export interface RuleResult {
  id: RuleId;
  color: RuleColor;
  value: string | number | null;
  target: string | null;
  locations: RuleLocation[];
  hint: string;
}

/** What a rule function returns; hints.ts adds the hint. */
export type RuleOutcome = Omit<RuleResult, "hint">;

export interface RuleGroup {
  score: ScoreColor;
  rules: RuleResult[];
}

export interface ArticleCheckStats {
  words: number;
  sentences: number;
  paragraphs: number;
  images: number;
  internalLinks: number;
  outboundLinks: number;
  keyphraseCount: number;
  density: number; // percent, rounded to 2 decimals
}

export interface ArticleCheck {
  seo: RuleGroup;
  readability: RuleGroup;
  stats: ArticleCheckStats;
}

export interface ArticleCheckInput {
  markdown: string;
  title: string; // the SEO title if set, else the article title
  metaDescription: string | null;
  slug: string | null;
  keyphrase: string | null;
  synonyms: string[];
  language: string; // ISO 639-1, e.g. "pl"
  projectDomain: string | null;
  usedKeyphrases: { itemId: string; title: string }[] | null; // other items with the same normalized keyphrase; null = not known yet (unsaved keyphrase)
  cornerstone?: boolean; // stricter text length and outbound link rules
}

// ---- internal model (not re-exported from index.ts) ----

export interface LanguageModule {
  code: string; // "pl" | "en" | "other"
  /** word is already lower-cased; result is diacritic-folded (wrapper in language/index.ts) */
  stem: (word: string) => string;
  stopWords: ReadonlySet<string>; // lower-case
  abbreviations: ReadonlySet<string>; // lower-case, without the final dot: "np", "m.in", "e.g", "dr"
  transitions: readonly string[] | null; // lower-case words or space-joined phrases; null = not supported
  isPassive: ((words: readonly string[]) => boolean) | null; // one sentence's lower-cased words; null = not supported
}

export interface Sentence {
  words: string[]; // lower-cased word-like segments
  stems: string[]; // language.stem(word) for each word, same length
  paragraph: number | null; // 1-based paragraph index, null outside paragraphs
}

export type LinkKind = "internal" | "outbound" | "neither";

export interface Paragraph {
  index: number; // 1-based, document order
  words: number;
  sentences: Sentence[];
  links: number; // all links inside this paragraph
}

export interface Subheading {
  index: number; // 1-based among level-2/3 headings
  level: 2 | 3;
  text: string;
}

export interface Section {
  heading: number | null; // subheading index that opens it; null = text before the first subheading
  firstParagraph: number | null;
  words: number;
}

export interface TextModel {
  words: number; // all body words (paragraphs, lists, tables, blockquotes, HTML-block text)
  sentences: Sentence[]; // all body sentences, document order
  paragraphs: Paragraph[];
  subheadings: Subheading[];
  sections: Section[];
  images: { alt: string }[]; // document order; image location = position + 1
  links: { href: string; kind: LinkKind }[];
}

export interface Keyphrase {
  stems: string[]; // content-word stems in order (stop words removed; all words if every word is a stop word)
}

export interface SeoContext {
  input: ArticleCheckInput;
  model: TextModel;
  language: LanguageModule;
  keyphrase: Keyphrase | null;
  synonyms: Keyphrase[];
  keyphraseCount: number; // countMatches(model.sentences, keyphrase), 0 without keyphrase
  density: number; // unrounded percent
}

export interface HintContext {
  hasKeyphrase: boolean;
  oneWordKeyphrase: boolean;
  usedTitles: readonly string[];
}
