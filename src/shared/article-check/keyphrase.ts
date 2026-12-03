import type { Keyphrase, LanguageModule, Sentence } from "./types";
import { splitSentences } from "./text";

/** At most 2 other words may sit between two consecutive keyphrase stems. */
const MAX_GAP = 3;

export function parseKeyphrase(
  phrase: string | null,
  language: LanguageModule,
): Keyphrase | null {
  if (!phrase) return null;
  const words = splitSentences(phrase, language, null).flatMap((s) => s.words);
  const content = words.filter((w) => !language.stopWords.has(w));
  const kept = content.length > 0 ? content : words;
  if (kept.length === 0) return null;
  return { stems: kept.map(language.stem) };
}

/** First match at or after `from`: [start, end) of the stems it spans, or null. */
function matchFrom(
  stems: readonly string[],
  keyphrase: Keyphrase,
  from: number,
): [number, number] | null {
  for (let start = from; start < stems.length; start++) {
    if (stems[start] !== keyphrase.stems[0]) continue;
    let last = start;
    for (const target of keyphrase.stems.slice(1)) {
      const next = stems.findIndex(
        (stem, i) => i > last && i <= last + MAX_GAP && stem === target,
      );
      if (next === -1) {
        last = -1;
        break;
      }
      last = next;
    }
    if (last !== -1) return [start, last + 1];
  }
  return null;
}

/** Start index of the first match in one sentence's stems, or -1. */
export function findMatch(
  stems: readonly string[],
  keyphrase: Keyphrase,
): number {
  return matchFrom(stems, keyphrase, 0)?.[0] ?? -1;
}

/** Non-overlapping matches; a match never crosses a sentence. */
export function countMatches(
  sentences: readonly Sentence[],
  keyphrase: Keyphrase,
): number {
  let count = 0;
  for (const { stems } of sentences) {
    let cursor = 0;
    for (
      let m = matchFrom(stems, keyphrase, cursor);
      m;
      m = matchFrom(stems, keyphrase, cursor)
    ) {
      count++;
      cursor = m[1];
    }
  }
  return count;
}

/** True when any keyphrase matches inside any sentence of `text`. */
export function matches(
  text: string,
  keyphrases: readonly Keyphrase[],
  language: LanguageModule,
): boolean {
  return splitSentences(text, language, null).some((s) =>
    keyphrases.some((k) => findMatch(s.stems, k) !== -1),
  );
}
