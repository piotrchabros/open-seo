import type { LanguageModule } from "../types";

const words = (list: string) => list.split(" ");

// Inflection endings, longest first at lookup time. Written for OpenSEO.
const ENDINGS = new Set(
  words(
    "a u y i e ę ą o em om ie ach ami ów owi owie " +
      "ego emu ej ych ym ymi ich im imi iego iemu iej " +
      "ać eć ić yć ał ała ało ali ały uje ują esz emy ecie " +
      "anie enie ania enia aniu eniu aniem eniem aniach eniach aniami eniami",
  ),
);
const MAX_ENDING = 6;
const MIN_STEM = 3;
const VOWELS = "aeiouyąęó";

/** Evens out stem-final alternations (rowerze/rower, ogrodzie/ogród, książce/książka). */
function normalizeFinal(stem: string): string {
  if (stem.length < 5) return stem;
  if (stem.endsWith("rz")) return `${stem.slice(0, -2)}r`;
  if (stem.endsWith("dz")) return `${stem.slice(0, -2)}d`;
  const before = stem[stem.length - 2];
  if (stem.endsWith("c") && !VOWELS.includes(before)) {
    return `${stem.slice(0, -1)}k`;
  }
  return stem;
}

function stemWord(word: string): string {
  if (word.length <= MIN_STEM) return word;
  let result = word;
  for (let len = MAX_ENDING; len >= 1; len--) {
    if (word.length - len < MIN_STEM) continue;
    if (ENDINGS.has(word.slice(-len))) {
      result = word.slice(0, -len);
      break;
    }
  }
  // Locative t→c before -ie (aparacie/aparat), only after a vowel.
  if (
    result.length >= 5 &&
    word.endsWith("cie") &&
    result.endsWith("c") &&
    VOWELS.includes(result[result.length - 2])
  ) {
    return `${result.slice(0, -1)}t`;
  }
  return normalizeFinal(result);
}

const STOP_WORDS = new Set(
  words(
    "i a o u w z na do od po za ze we ku nad pod przed przez przy bez dla " +
      "oraz albo lub ale lecz że który która które którzy których którym " +
      "jest są był była było byli były być będzie będą się nie tak to ten ta te " +
      "tego tej tych tym jak co czy gdy kiedy też już jeszcze tylko bardzo " +
      "mi mu go ją je ich im on ona ono oni one my wy ja ty",
  ),
);

const ABBREVIATIONS = new Set(
  words(
    "np m.in itd itp tzn tj ok godz ul dr prof mgr inż r w zł nr str tys mln mld wg por ds ang im",
  ),
);

const TRANSITIONS = (
  "po pierwsze|po drugie|po trzecie|po czwarte|na początek|najpierw|następnie|potem|na koniec|wreszcie|w końcu|ostatecznie|" +
  "na przykład|przykładowo|między innymi|w szczególności|przede wszystkim|zwłaszcza|mianowicie|innymi słowy|to znaczy|" +
  "dlatego|zatem|więc|tak więc|a zatem|w rezultacie|w efekcie|w konsekwencji|w związku z tym|z tego powodu|dzięki temu|wobec tego|stąd|" +
  "jednak|jednakże|natomiast|lecz|z drugiej strony|z jednej strony|mimo to|pomimo tego|niemniej jednak|tym niemniej|wręcz przeciwnie|przeciwnie|w przeciwieństwie do|zamiast tego|" +
  "ponadto|poza tym|co więcej|dodatkowo|oprócz tego|także|również|podobnie|tak samo|analogicznie|jednocześnie|równocześnie|w tym samym czasie|w międzyczasie|z kolei|" +
  "oczywiście|rzecz jasna|niewątpliwie|bez wątpienia|w rzeczywistości|faktycznie|w istocie|na szczęście|niestety|prawdę mówiąc|szczerze mówiąc|" +
  "podsumowując|w podsumowaniu|reasumując|w skrócie|krótko mówiąc|w sumie|ogólnie rzecz biorąc|jednym słowem|tym samym|w każdym razie|tak czy inaczej|w razie potrzeby|w takim razie|w takim przypadku|dopóki|zanim|tymczasem|odtąd|od tej pory"
).split("|");

const PL_BE = new Set(
  words("jest są był była było byli były będzie będą bywa bywają"),
);
const PL_ZOSTAC = new Set(
  words(
    "został została zostało zostali zostały zostanie zostaną zostaje zostają zostać",
  ),
);
const ZOSTAC_ENDINGS = words("ny na ne ni ty ta te ci ony ona one eni");
const BE_ENDINGS = words("ony ona one ane ana any ani eni ty ta te ci");
const MIN_PARTICIPLE = 5;

function isParticiple(word: string, endings: string[]): boolean {
  return word.length >= MIN_PARTICIPLE && endings.some((e) => word.endsWith(e));
}

function isPassive(sentence: readonly string[]): boolean {
  return sentence.some((word, i) => {
    const endings = PL_ZOSTAC.has(word)
      ? ZOSTAC_ENDINGS
      : PL_BE.has(word)
        ? BE_ENDINGS
        : null;
    if (!endings) return false;
    return sentence
      .slice(i + 1, i + 3)
      .some((next) => isParticiple(next, endings));
  });
}

export const pl: LanguageModule = {
  code: "pl",
  stem: stemWord,
  stopWords: STOP_WORDS,
  abbreviations: ABBREVIATIONS,
  transitions: TRANSITIONS,
  isPassive,
};
