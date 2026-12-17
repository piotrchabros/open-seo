import { countMatches, findMatch, matches } from "../keyphrase";
import { splitSentences } from "../text";
import type {
  Keyphrase,
  RuleColor,
  RuleId,
  RuleLocation,
  RuleOutcome,
  SeoContext,
} from "../types";

const MIN_WORDS = 100;

/** Rules that need at least MIN_WORDS words to give a meaningful answer. */
const TOO_SHORT_IDS: ReadonlySet<RuleId> = new Set([
  "keyphrase_subheadings",
  "keyphrase_density",
  "keyphrase_density_paragraph",
]);

function outcome(
  id: RuleId,
  color: RuleColor,
  value: RuleOutcome["value"],
  target: string | null,
  locations: RuleLocation[] = [],
): RuleOutcome {
  return { id, color, value, target, locations };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Keyphrase plus synonyms, for the placement rules where synonyms count. */
function withSynonyms(ctx: SeoContext, keyphrase: Keyphrase): Keyphrase[] {
  return [keyphrase, ...ctx.synonyms];
}

function keyphraseTitle(ctx: SeoContext, keyphrase: Keyphrase): RuleOutcome {
  const target = "keyphrase in the first half of the title";
  const stems = splitSentences(ctx.input.title, ctx.language, null).flatMap(
    (s) => s.stems,
  );
  const pos = findMatch(stems, keyphrase);
  if (pos < 0) return outcome("keyphrase_title", "red", "not found", target);
  const color = pos < stems.length / 2 ? "green" : "orange";
  return outcome("keyphrase_title", color, pos + 1, target);
}

function keyphraseIntroduction(
  ctx: SeoContext,
  keyphrase: Keyphrase,
): RuleOutcome {
  const target = "keyphrase in the first paragraph";
  const all = withSynonyms(ctx, keyphrase);
  const inSentences = (sentences: { stems: string[] }[]) =>
    sentences.some((s) => all.some((k) => findMatch(s.stems, k) >= 0));
  const intro = ctx.model.paragraphs[0];
  if (!intro)
    return outcome("keyphrase_introduction", "red", "not found", target);
  if (inSentences(intro.sentences)) {
    return outcome("keyphrase_introduction", "green", "found", target);
  }
  const { sentences } = ctx.model;
  const last = sentences.map((s) => s.paragraph).lastIndexOf(intro.index);
  const next = sentences.slice(last + 1, last + 3);
  const color = inSentences(next) ? "orange" : "red";
  return outcome("keyphrase_introduction", color, "not found", target);
}

function keyphraseSubheadings(
  ctx: SeoContext,
  keyphrase: Keyphrase,
): RuleOutcome {
  const target = "30–75% of subheadings";
  const { subheadings } = ctx.model;
  if (subheadings.length < 2) {
    return outcome("keyphrase_subheadings", "na", null, target);
  }
  const all = withSynonyms(ctx, keyphrase);
  const hits = subheadings.filter((h) => matches(h.text, all, ctx.language));
  const share = hits.length / subheadings.length;
  const value = Math.round(share * 100);
  if (hits.length === 0) {
    return outcome("keyphrase_subheadings", "red", value, target);
  }
  const color = share >= 0.3 && share <= 0.75 ? "green" : "orange";
  const locations = hits.map((h) => ({ heading: h.index }));
  return outcome("keyphrase_subheadings", color, value, target, locations);
}

function keyphraseDensity(ctx: SeoContext): RuleOutcome {
  const target = "0.5–3%";
  const d = ctx.density;
  const value = round2(d);
  if (ctx.keyphraseCount === 0 || d > 4) {
    return outcome("keyphrase_density", "red", value, target);
  }
  const color = d >= 0.5 && d <= 3 ? "green" : "orange";
  return outcome("keyphrase_density", color, value, target);
}

function keyphraseDensityParagraph(
  ctx: SeoContext,
  keyphrase: Keyphrase,
): RuleOutcome {
  const target = "at most 4% in any paragraph of 50 or more words";
  const over = ctx.model.paragraphs.filter(
    (p) =>
      p.words >= 50 &&
      (countMatches(p.sentences, keyphrase) / p.words) * 100 > 4,
  );
  if (over.length === 0) {
    return outcome("keyphrase_density_paragraph", "green", 0, target);
  }
  const locations = over.map((p) => ({ paragraph: p.index }));
  return outcome(
    "keyphrase_density_paragraph",
    "red",
    over.length,
    target,
    locations,
  );
}

function keyphraseSlug(ctx: SeoContext, keyphrase: Keyphrase): RuleOutcome {
  const target = "every keyphrase word in the slug";
  const slug = ctx.input.slug?.trim() ?? "";
  if (!slug) return outcome("keyphrase_slug", "na", null, target);
  const slugStems = new Set(
    slug
      .toLowerCase()
      .split(/[-_/\s.]+/)
      .filter(Boolean)
      .map((w) => ctx.language.stem(w)),
  );
  const found = keyphrase.stems.every((s) => slugStems.has(s));
  return outcome("keyphrase_slug", found ? "green" : "red", slug, target);
}

function keyphraseMetaDescription(
  ctx: SeoContext,
  keyphrase: Keyphrase,
): RuleOutcome {
  const target = "keyphrase in the meta description";
  const meta = ctx.input.metaDescription?.trim() ?? "";
  if (!meta) return outcome("keyphrase_meta_description", "na", null, target);
  const found = matches(meta, withSynonyms(ctx, keyphrase), ctx.language);
  return outcome(
    "keyphrase_meta_description",
    found ? "green" : "red",
    found ? "found" : "not found",
    target,
  );
}

function metaDescriptionLength(ctx: SeoContext): RuleOutcome {
  const target = "120–156 characters";
  const length = (ctx.input.metaDescription?.trim() ?? "").length;
  if (length === 0) {
    return outcome("meta_description_length", "red", "missing", target);
  }
  if (length > 200)
    return outcome("meta_description_length", "red", length, target);
  const color = length >= 120 && length <= 156 ? "green" : "orange";
  return outcome("meta_description_length", color, length, target);
}

function seoTitleLength(ctx: SeoContext): RuleOutcome {
  const target = "30–60 characters";
  const length = ctx.input.title.trim().length;
  if (length === 0 || length > 70) {
    return outcome("seo_title_length", "red", length, target);
  }
  const color = length >= 30 && length <= 60 ? "green" : "orange";
  return outcome("seo_title_length", color, length, target);
}

// Cornerstone articles are the site's most important pages, so they need more text.
function textLength(ctx: SeoContext): RuleOutcome {
  const words = ctx.model.words;
  if (ctx.input.cornerstone) {
    const color = words >= 900 ? "green" : words >= 300 ? "orange" : "red";
    return outcome("text_length", color, words, "at least 900 words");
  }
  const color = words >= 300 ? "green" : words >= 200 ? "orange" : "red";
  return outcome("text_length", color, words, "at least 300 words");
}

function imageAlt(ctx: SeoContext): RuleOutcome {
  const target = "alt text on every image";
  const { images } = ctx.model;
  if (images.length === 0) return outcome("image_alt", "orange", 0, target);
  const locations = images.flatMap((img, i) =>
    img.alt.trim() === "" ? [{ image: i + 1 }] : [],
  );
  if (locations.length === 0) {
    return outcome("image_alt", "green", images.length, target);
  }
  return outcome("image_alt", "red", locations.length, target, locations);
}

function imageAltKeyphrase(ctx: SeoContext, keyphrase: Keyphrase): RuleOutcome {
  const { images } = ctx.model;
  const n = images.length;
  const target = n >= 5 ? "30–70% of image alts" : "at least one image alt";
  if (n === 0) return outcome("image_alt_keyphrase", "na", null, target);
  const all = withSynonyms(ctx, keyphrase);
  const m = images.filter((img) => matches(img.alt, all, ctx.language)).length;
  if (m === 0) return outcome("image_alt_keyphrase", "red", 0, target);
  const share = m / n;
  const ok = n <= 4 || (share >= 0.3 && share <= 0.7);
  return outcome("image_alt_keyphrase", ok ? "green" : "orange", m, target);
}

function internalLinks(ctx: SeoContext): RuleOutcome {
  const target = "at least 1 internal link";
  const count = ctx.model.links.filter((l) => l.kind === "internal").length;
  if (count > 0) return outcome("internal_links", "green", count, target);
  const color = ctx.input.projectDomain ? "red" : "orange";
  return outcome("internal_links", color, 0, target);
}

function outboundLinks(ctx: SeoContext): RuleOutcome {
  const target = "at least 1 outbound link";
  const count = ctx.model.links.filter((l) => l.kind === "outbound").length;
  const missing = ctx.input.cornerstone ? "red" : "orange";
  return outcome(
    "outbound_links",
    count > 0 ? "green" : missing,
    count,
    target,
  );
}

function linksPerParagraph(ctx: SeoContext): RuleOutcome {
  const target = "at most 3 links per paragraph";
  const over = ctx.model.paragraphs.filter((p) => p.links > 3);
  const locations = over.map((p) => ({ paragraph: p.index }));
  const max = Math.max(0, ...ctx.model.paragraphs.map((p) => p.links));
  return outcome(
    "links_per_paragraph",
    over.length > 0 ? "orange" : "green",
    max,
    target,
    locations,
  );
}

function previouslyUsedKeyphrase(ctx: SeoContext): RuleOutcome {
  const target = "a keyphrase no other item uses";
  if (ctx.input.usedKeyphrases === null) {
    return outcome("previously_used_keyphrase", "na", null, null);
  }
  const count = ctx.input.usedKeyphrases.length;
  return outcome(
    "previously_used_keyphrase",
    count > 0 ? "orange" : "green",
    count,
    target,
  );
}

type KeyphraseRule = (ctx: SeoContext, keyphrase: Keyphrase) => RuleOutcome;

/** Rules that are `na` without a focus keyphrase, in RULE_IDS order. */
const KEYPHRASE_RULES = {
  keyphrase_title: keyphraseTitle,
  keyphrase_introduction: keyphraseIntroduction,
  keyphrase_subheadings: keyphraseSubheadings,
  keyphrase_density: keyphraseDensity,
  keyphrase_density_paragraph: keyphraseDensityParagraph,
  keyphrase_slug: keyphraseSlug,
  keyphrase_meta_description: keyphraseMetaDescription,
  image_alt_keyphrase: imageAltKeyphrase,
  previously_used_keyphrase: previouslyUsedKeyphrase,
} satisfies Partial<Record<RuleId, KeyphraseRule>>;

type KeyphraseRuleId = keyof typeof KEYPHRASE_RULES;

function keyphraseRule(id: KeyphraseRuleId, ctx: SeoContext): RuleOutcome {
  const { keyphrase } = ctx;
  if (!keyphrase) return outcome(id, "na", null, null);
  if (TOO_SHORT_IDS.has(id) && ctx.model.words < MIN_WORDS) {
    return outcome(id, "orange", "too short", "at least 100 words");
  }
  return KEYPHRASE_RULES[id](ctx, keyphrase);
}

export function seoRules(ctx: SeoContext): RuleOutcome[] {
  return [
    keyphraseRule("keyphrase_title", ctx),
    keyphraseRule("keyphrase_introduction", ctx),
    keyphraseRule("keyphrase_subheadings", ctx),
    keyphraseRule("keyphrase_density", ctx),
    keyphraseRule("keyphrase_density_paragraph", ctx),
    keyphraseRule("keyphrase_slug", ctx),
    keyphraseRule("keyphrase_meta_description", ctx),
    metaDescriptionLength(ctx),
    seoTitleLength(ctx),
    textLength(ctx),
    imageAlt(ctx),
    keyphraseRule("image_alt_keyphrase", ctx),
    internalLinks(ctx),
    outboundLinks(ctx),
    linksPerParagraph(ctx),
    keyphraseRule("previously_used_keyphrase", ctx),
  ];
}
