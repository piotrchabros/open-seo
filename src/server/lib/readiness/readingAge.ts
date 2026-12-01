export const RECOMMENDED_READING_AGE = { min: 15, max: 18 } as const;
export const READING_AGE_LANGUAGES = ["en", "pl"] as const;

const MIN_WORDS = 50;

function countSyllables(word: string, language: "en" | "pl"): number {
  const lower = word.toLowerCase();
  if (language === "pl") {
    return Math.max(1, lower.match(/[aąeęioóuy]+/gu)?.length ?? 0);
  }
  // Drop a silent trailing "e" (but not "-le", as in "table").
  const trimmed =
    lower.endsWith("e") && !lower.endsWith("le") ? lower.slice(0, -1) : lower;
  return Math.max(1, trimmed.match(/[aeiouy]+/gu)?.length ?? 0);
}

/**
 * Estimated reading age in years (1 decimal, min 5), or null when the language
 * is unsupported or the text has fewer than 50 words.
 * EN: Flesch-Kincaid grade + 5. PL: Gunning FOG grade + 6.
 */
export function readingAge(text: string, languageCode: string): number | null {
  const language = languageCode.split(/[-_]/)[0]?.toLowerCase();
  if (language !== "en" && language !== "pl") return null;

  const words = text.split(/\s+/).filter((token) => /\p{L}/u.test(token));
  if (words.length < MIN_WORDS) return null;

  const sentences = Math.max(
    1,
    text.split(/(?:[.!?…]+(?:\s+|$))|\n+/u).filter((s) => /\p{L}/u.test(s))
      .length,
  );
  const syllables = words.map((word) => countSyllables(word, language));
  const wordsPerSentence = words.length / sentences;

  let age: number;
  if (language === "en") {
    const total = syllables.reduce((sum, n) => sum + n, 0);
    age = 0.39 * wordsPerSentence + 11.8 * (total / words.length) - 15.59 + 5;
  } else {
    const hard = syllables.filter((n) => n >= 4).length;
    age = 0.4 * (wordsPerSentence + (100 * hard) / words.length) + 6;
  }
  return Math.max(5, Math.round(age * 10) / 10);
}
