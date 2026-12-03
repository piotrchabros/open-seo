import type { LanguageModule } from "../types";

const words = (list: string) => list.split(" ");

const MIN_STEM = 3;
const VOWEL = /[aeiouy]/;

function undouble(stem: string): string {
  const last = stem[stem.length - 1];
  if (stem.length > MIN_STEM && last === stem[stem.length - 2]) {
    return "lsz".includes(last) ? stem : stem.slice(0, -1);
  }
  return stem;
}

/** Strips a verb suffix when a vowel-bearing stem of 3+ letters remains. */
function stripVerb(word: string, suffix: string): string | null {
  if (!word.endsWith(suffix)) return null;
  const base = word.slice(0, -suffix.length);
  if (base.length < MIN_STEM || !VOWEL.test(base)) return null;
  return undouble(base);
}

function stripPlural(word: string): string {
  if (word.endsWith("ies") && word.length > 4) return `${word.slice(0, -3)}y`;
  if (/(?:s|x|z|ch|sh)es$/.test(word) && word.length - 2 >= MIN_STEM) {
    return word.slice(0, -2);
  }
  if (word.endsWith("s") && !/(?:ss|us|is)$/.test(word)) {
    return word.slice(0, -1);
  }
  return word;
}

function stemWord(word: string): string {
  if (word.length <= MIN_STEM) return word;
  let result = stripPlural(word);
  if (word.endsWith("ied") && word.length > 4) {
    result = `${word.slice(0, -3)}y`;
  } else {
    result = stripVerb(result, "ing") ?? stripVerb(result, "ed") ?? result;
  }
  if (result.length > MIN_STEM && result.endsWith("e")) {
    result = result.slice(0, -1);
  }
  return result;
}

const STOP_WORDS = new Set(
  words(
    "a an the and or but nor so yet of in on at by for with from to into onto over under about as " +
      "is am are was were be been being do does did have has had will would can could should may might " +
      "this that these those it its he she they we you i me him her them us my your his their our " +
      "not no than then there here which who whom what when where how also just very",
  ),
);

const ABBREVIATIONS = new Set(
  words("e.g i.e etc vs mr mrs ms dr prof inc ltd jr sr no approx fig st"),
);

const PHRASES =
  "for example|for instance|such as|in other words|that is|to illustrate|in particular|above all|first of all|to begin with|in the first place|next|after that|in conclusion|to conclude|to sum up|in summary|in short|in brief|all in all|as a result|as a consequence|for this reason|for that reason|because of this|due to this|on the other hand|on the contrary|in contrast|by contrast|even though|in spite of|despite this|at the same time|in addition|in addition to|what is more|on top of that|along with|as well as|in fact|as a matter of fact|in reality|in the meantime|in the end|at last|in any case|in any event|after all|by the way|in the same way|in a similar way|as long as|so that|for the most part|generally speaking|to be honest|of course";

const TRANSITIONS = [
  ...words(
    "however therefore moreover furthermore nevertheless nonetheless consequently accordingly thus hence meanwhile " +
      "similarly likewise otherwise instead afterward afterwards finally lastly firstly secondly thirdly eventually " +
      "obviously clearly certainly indeed specifically especially notably importantly undoubtedly admittedly " +
      "besides additionally subsequently previously initially ultimately overall",
  ),
  ...PHRASES.split("|"),
];

const BE_FORMS = new Set(words("am is are was were be been being"));
const GET_FORMS = new Set(words("get gets got gotten getting"));
// Past participles that do not end in -ed.
const IRREGULAR = new Set(
  words(
    "been begun bent bought brought broken built caught chosen cut dealt done drawn driven eaten fallen felt " +
      "found flown forgotten frozen given grown heard held hidden hung kept known laid led left lent lost made " +
      "met paid ridden risen sent shown shot sold spent spoken stolen struck sung taken taught thrown told torn " +
      "understood won woken worn written",
  ),
);
const MIN_REGULAR = 4;

function isParticiple(word: string): boolean {
  return (
    (word.length >= MIN_REGULAR && word.endsWith("ed")) || IRREGULAR.has(word)
  );
}

function isPassive(sentence: readonly string[]): boolean {
  return sentence.some(
    (word, i) =>
      (BE_FORMS.has(word) || GET_FORMS.has(word)) &&
      sentence.slice(i + 1, i + 3).some(isParticiple),
  );
}

export const en: LanguageModule = {
  code: "en",
  stem: stemWord,
  stopWords: STOP_WORDS,
  abbreviations: ABBREVIATIONS,
  transitions: TRANSITIONS,
  isPassive,
};
