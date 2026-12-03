import type { LanguageModule } from "../types";
import { en } from "./en";
import { pl } from "./pl";

function fold(word: string): string {
  return word.normalize("NFKD").replace(/\p{M}/gu, "").replace(/ł/g, "l");
}

const OTHER: LanguageModule = {
  code: "other",
  stem: (word) => word.slice(0, 5),
  stopWords: new Set(),
  abbreviations: new Set(),
  transitions: null,
  isPassive: null,
};

const MODULES = new Map<string, LanguageModule>([
  ["pl", pl],
  ["en", en],
]);

/** Language module for an ISO 639-1 code ("pl", "en-US"); unknown codes get a prefix-stemming fallback. */
export function languageFor(code: string): LanguageModule {
  const mod = MODULES.get(code.split("-")[0].toLowerCase()) ?? OTHER;
  // Articles repeat words a lot; caching per call keeps stemming cheap.
  const stems = new Map<string, string>();
  const stem = (word: string) => {
    let result = stems.get(word);
    if (result === undefined) {
      result = fold(mod.stem(word));
      stems.set(word, result);
    }
    return result;
  };
  return { ...mod, stem };
}
