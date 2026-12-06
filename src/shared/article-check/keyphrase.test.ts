import { describe, expect, it } from "vitest";
import { checkArticle, headingKeyphrase } from "@/shared/article-check";
import { baseInput } from "./fixtures/fixture";

// Ten Polish keyphrases in their base form, each with five titles that use an
// inflected form (case, number or both).
const KEYPHRASES: [string, string[]][] = [
  [
    "pozycjonowanie stron",
    [
      "Koszty pozycjonowania stron",
      "Poradnik o pozycjonowaniu stron",
      "Zacznij przygodę z pozycjonowaniem stron",
      "Pozycjonowanie strony firmowej",
      "Błędy w pozycjonowaniu strony sklepu",
    ],
  ],
  [
    "sklep internetowy",
    [
      "Założenie sklepu internetowego",
      "Jak zarządzać sklepem internetowym",
      "Płatności w sklepie internetowym",
      "Najlepsze sklepy internetowe",
      "Ranking sklepów internetowych",
    ],
  ],
  [
    "dom drewniany",
    [
      "Budowa domu drewnianego",
      "Ogrzewanie w domu drewnianym",
      "Taras przed domem drewnianym",
      "Domy drewniane w Polsce",
      "Ceny domów drewnianych",
    ],
  ],
  [
    "ogród zimowy",
    [
      "Projekt ogrodu zimowego",
      "Dom z ogrodem zimowym",
      "Ogrody zimowe na wymiar",
      "Ceny ogrodów zimowych",
      "Rośliny w ogrodach zimowych",
    ],
  ],
  [
    "kawa ziarnista",
    [
      "Ranking kawy ziarnistej",
      "Jak parzyć kawę ziarnistą",
      "Co zrobić z kawą ziarnistą",
      "O kawie ziarnistej słów kilka",
      "Promocje na kawy ziarniste",
    ],
  ],
  [
    "buty do biegania",
    [
      "Ranking butów do biegania",
      "Trening w butach do biegania",
      "Co zrobić z butami do biegania",
      "Wkładka do buta do biegania",
      "Daj butom do biegania odpocząć",
    ],
  ],
  [
    "kredyt hipoteczny",
    [
      "Oprocentowanie kredytu hipotecznego",
      "Co z kredytem hipotecznym po rozwodzie",
      "Kredyty hipoteczne dla młodych",
      "Porównanie kredytów hipotecznych",
      "Nowe zasady w kredytach hipotecznych",
    ],
  ],
  [
    "aparat fotograficzny",
    [
      "Wybór aparatu fotograficznego",
      "Zdjęcia aparatem fotograficznym",
      "Ustawienia w aparacie fotograficznym",
      "Najlepsze aparaty fotograficzne",
      "Ranking aparatów fotograficznych",
    ],
  ],
  [
    "samochód elektryczny",
    [
      "Zasięg samochodu elektrycznego",
      "Podróż samochodem elektrycznym",
      "Ładowarka w samochodzie elektrycznym",
      "Dopłaty do samochodów elektrycznych",
      "Samochody elektryczne zimą",
    ],
  ],
  [
    "krem nawilżający",
    [
      "Skład kremu nawilżającego",
      "Makijaż z kremem nawilżającym",
      "Kremy nawilżające do twarzy",
      "Ranking kremów nawilżających",
      "Filtry w kremach nawilżających",
    ],
  ],
];

function titleColor(keyphrase: string, title: string) {
  const check = checkArticle({
    ...baseInput,
    language: "pl",
    keyphrase,
    title,
  });
  return check.seo.rules.find((rule) => rule.id === "keyphrase_title")?.color;
}

describe("Polish keyphrase matching", () => {
  it("finds the keyphrase in every inflected title (SC-003 asks 90%)", () => {
    const cases = KEYPHRASES.flatMap(([keyphrase, titles]) =>
      titles.map((title) => ({ keyphrase, title })),
    );
    const misses = cases
      .filter(({ keyphrase, title }) => titleColor(keyphrase, title) === "red")
      .map(({ keyphrase, title }) => `${keyphrase} → ${title}`);

    expect(cases).toHaveLength(50);
    expect(misses).toEqual([]);
  });

  it("does not match a title without the keyphrase", () => {
    expect(titleColor("ogród zimowy", "Przepis na sernik z rodzynkami")).toBe(
      "red",
    );
  });
});

describe("headingKeyphrase", () => {
  it("keeps the heading before its separator, up to the 4th content word", () => {
    expect(
      headingKeyphrase("Tworzenie aplikacji mobilnych | Bespokesoft", "pl"),
    ).toBe("Tworzenie aplikacji mobilnych");
    expect(
      headingKeyphrase(
        "Jak wybrać dobry hosting dla sklepu internetowego w 2026 roku?",
        "pl",
      ),
    ).toBe("Jak wybrać dobry hosting dla sklepu");
    expect(headingKeyphrase("", "pl")).toBeNull();
  });
});
