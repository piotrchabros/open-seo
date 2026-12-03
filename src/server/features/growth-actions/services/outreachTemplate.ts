type TemplateInput = {
  languageCode: string;
  brand: string;
  pageUrl: string | null;
  pageTitle: string | null;
  competitors: string[];
};

// Fill-in fields look like [your name]; the template states no facts about the
// brand beyond its name and no results of any kind.
const COPY = {
  en: {
    subject: (page: string) => `Subject: A suggestion for ${page}`,
    hello: "Hi [their name],",
    intro: (page: string) =>
      `I read ${page} and found it useful for people comparing options.`,
    competitors: (names: string) => `It currently mentions ${names}.`,
    pitch: (brand: string) =>
      `I work on ${brand}. [One sentence on what ${brand} does and who it is for.] Would you consider adding it? I can send details or a way to try it.`,
    thanks: "Thanks for your time,",
    sign: "[your name]",
    thisPage: "your page",
  },
  pl: {
    subject: (page: string) => `Temat: Propozycja do ${page}`,
    hello: "Cześć [imię],",
    intro: (page: string) =>
      `Przeczytałem(-am) ${page} i uważam, że pomaga osobom porównującym opcje.`,
    competitors: (names: string) => `Wymienia obecnie: ${names}.`,
    pitch: (brand: string) =>
      `Pracuję nad ${brand}. [Jedno zdanie o tym, czym zajmuje się ${brand} i dla kogo jest.] Czy rozważysz dodanie? Mogę wysłać szczegóły lub dostęp do wypróbowania.`,
    thanks: "Dziękuję za czas,",
    sign: "[twoje imię]",
    thisPage: "Twojej strony",
  },
};

/** A first message to the page's owner. Nothing here is sent or checked. */
export function outreachTemplate(input: TemplateInput): string {
  const copy = input.languageCode === "pl" ? COPY.pl : COPY.en;
  const page = input.pageTitle
    ? `"${input.pageTitle}"`
    : (input.pageUrl ?? copy.thisPage);
  const paragraphs = [
    copy.subject(page),
    copy.hello,
    [
      copy.intro(page),
      input.competitors.length > 0
        ? copy.competitors(input.competitors.join(", "))
        : null,
    ]
      .filter(Boolean)
      .join(" "),
    copy.pitch(input.brand),
    `${copy.thanks}\n${copy.sign}`,
  ];
  return paragraphs.join("\n\n");
}
