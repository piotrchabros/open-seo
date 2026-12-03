import { filler, type Fixture } from "./fixture";

const base = { language: "pl", keyphrase: "rower górski" };
const text = (words: number) => filler("pl", words);

const longSentence =
  "Na długim szlaku warto mieć zapas wody, dobrą mapę, latarkę, ciepłą kurtkę, apteczkę, telefon, nóż, batony energetyczne, zapasową dętkę oraz małą pompkę.";
const splitSentence =
  "Na długim szlaku warto mieć zapas wody, dobrą mapę, latarkę i ciepłą kurtkę. Do plecaka włóż apteczkę, telefon, nóż, batony energetyczne, zapasową dętkę oraz małą pompkę.";

const passive = [
  "Szlak został oznaczony przez leśników.",
  "Most został naprawiony w zeszłym roku.",
  "Schronisko zostało otwarte latem.",
  "Trasa została wytyczona przez klub.",
];
const active = [
  "Leśnicy oznaczyli szlak.",
  "Gmina naprawiła most w zeszłym roku.",
  "Właściciel otworzył schronisko latem.",
  "Klub wytyczył trasę.",
];

const withTransitions = [
  "Dlatego warto planować trasę.",
  "Ponadto przyda się mapa.",
  "Na przykład szlak nad jeziorem.",
  "Pogoda jednak często się zmienia.",
  "Dlatego zabierz ciepłą kurtkę.",
  "Ponadto sprawdź hamulce.",
  "Na przykład uważaj przed zjazdem.",
  "Warto jednak odpocząć.",
  "Dlatego zaplanuj przerwy.",
  "Ponadto pij dużo wody.",
];
const withoutTransitions = [
  "Warto planować trasę.",
  "Przyda się mapa.",
  "Polecamy szlak nad jeziorem.",
  "Pogoda często się zmienia.",
  "Zabierz ciepłą kurtkę.",
  "Sprawdź hamulce.",
  "Uważaj przed zjazdem.",
  "Warto odpocząć.",
  "Zaplanuj przerwy.",
  "Pij dużo wody.",
];

const densityParagraph = (subject: string) =>
  `Rower górski daje radość. Rower górski lubi błoto. ${subject} potrzebuje smaru. ${subject} stoi w garażu. ${text(40)}\n\n${text(40)}`;

const links = (last: string) =>
  `${text(60)}\n\nPolecamy [mapy](/mapy), [serwis](/serwis), [sklep](/sklep) oraz ${last}.`;

export const PL_FIXTURES: Fixture[] = [
  {
    name: "pl keyphrase in title",
    rule: "keyphrase_title",
    bad: {
      ...base,
      title: "Wycieczka po lesie dla początkujących",
      markdown: text(60),
    },
    good: {
      ...base,
      title: "Rower górski dla początkujących",
      markdown: text(60),
    },
  },
  {
    name: "pl keyphrase in introduction",
    rule: "keyphrase_introduction",
    bad: { ...base, markdown: `Ten sprzęt daje dużo radości. ${text(120)}` },
    good: { ...base, markdown: `Rower górski daje dużo radości. ${text(120)}` },
  },
  {
    name: "pl keyphrase in subheadings",
    rule: "keyphrase_subheadings",
    bad: {
      ...base,
      markdown: `## Wybór sprzętu\n\n${text(60)}\n\n## Pierwsza wycieczka\n\n${text(60)}`,
    },
    good: {
      ...base,
      markdown: `## Wybór sprzętu\n\n${text(60)}\n\n## Rower górski na pierwszą wycieczkę\n\n${text(60)}`,
    },
  },
  {
    name: "pl keyphrase density",
    rule: "keyphrase_density",
    bad: { ...base, markdown: `Ten sprzęt daje dużo radości.\n\n${text(130)}` },
    good: {
      ...base,
      markdown: `Rower górski daje dużo radości.\n\n${text(130)}`,
    },
  },
  {
    name: "pl keyphrase density in one paragraph",
    rule: "keyphrase_density_paragraph",
    bad: { ...base, markdown: densityParagraph("Rower górski") },
    good: { ...base, markdown: densityParagraph("Ten sprzęt") },
  },
  {
    name: "pl keyphrase in slug",
    rule: "keyphrase_slug",
    bad: { ...base, slug: "jak-wybrac-sprzet", markdown: text(60) },
    good: { ...base, slug: "rower-gorski-poradnik", markdown: text(60) },
  },
  {
    name: "pl keyphrase in meta description",
    rule: "keyphrase_meta_description",
    bad: {
      ...base,
      metaDescription:
        "Jak wybrać sprzęt na pierwsze wycieczki po lesie i w góry.",
      markdown: text(60),
    },
    good: {
      ...base,
      metaDescription:
        "Rower górski: jak go wybrać na pierwsze wycieczki po lesie i w góry.",
      markdown: text(60),
    },
  },
  {
    name: "pl meta description length",
    rule: "meta_description_length",
    bad: {
      ...base,
      metaDescription: "Krótki opis artykułu.",
      markdown: text(60),
    },
    good: {
      ...base,
      metaDescription:
        "Krótki opis artykułu o wyborze sprzętu na pierwsze wycieczki, o przygotowaniu trasy, o pogodzie i o tym, co zabrać w góry.",
      markdown: text(60),
    },
  },
  {
    name: "pl SEO title length",
    rule: "seo_title_length",
    bad: { ...base, title: "Rower", markdown: text(60) },
    good: {
      ...base,
      title: "Rower górski dla początkujących w górach",
      markdown: text(60),
    },
  },
  {
    name: "pl text length",
    rule: "text_length",
    bad: { ...base, markdown: text(150) },
    good: { ...base, markdown: text(300) },
  },
  {
    name: "pl image alt text",
    rule: "image_alt",
    bad: { ...base, markdown: `${text(60)}\n\n![](szlak.jpg)` },
    good: { ...base, markdown: `${text(60)}\n\n![Szlak w lesie](szlak.jpg)` },
  },
  {
    name: "pl keyphrase in image alt",
    rule: "image_alt_keyphrase",
    bad: { ...base, markdown: `${text(60)}\n\n![Szlak w lesie](szlak.jpg)` },
    good: {
      ...base,
      markdown: `${text(60)}\n\n![Rower górski na szlaku](szlak.jpg)`,
    },
  },
  {
    name: "pl internal link",
    rule: "internal_links",
    bad: {
      ...base,
      markdown: `${text(60)}\n\nZobacz nasz poradnik o serwisie.`,
    },
    good: {
      ...base,
      markdown: `${text(60)}\n\nZobacz [nasz poradnik](/poradnik) o serwisie.`,
    },
  },
  {
    name: "pl links per paragraph",
    rule: "links_per_paragraph",
    bad: { ...base, markdown: links("[forum](/forum)") },
    good: { ...base, markdown: links("forum") },
  },
  {
    name: "pl previously used keyphrase",
    rule: "previously_used_keyphrase",
    bad: {
      ...base,
      markdown: text(60),
      usedKeyphrases: [{ itemId: "item-2", title: "Rower górski na zimę" }],
    },
    good: { ...base, markdown: text(60), usedKeyphrases: [] },
  },
  {
    name: "pl sentence length",
    rule: "sentence_length",
    bad: {
      ...base,
      markdown: `${Array(4).fill(longSentence).join(" ")}\n\n${text(40)}`,
    },
    good: {
      ...base,
      markdown: `${Array(4).fill(splitSentence).join(" ")}\n\n${text(40)}`,
    },
  },
  {
    name: "pl paragraph length",
    rule: "paragraph_length",
    bad: { ...base, markdown: text(210).replaceAll("\n\n", " ") },
    good: { ...base, markdown: text(210) },
  },
  {
    name: "pl subheading distribution",
    rule: "subheading_distribution",
    bad: { ...base, markdown: `${text(150)}\n\n${text(200)}` },
    good: { ...base, markdown: `${text(150)}\n\n## Na szlaku\n\n${text(200)}` },
  },
  {
    name: "pl passive voice",
    rule: "passive_voice",
    bad: { ...base, markdown: `${passive.join(" ")}\n\n${text(100)}` },
    good: { ...base, markdown: `${active.join(" ")}\n\n${text(100)}` },
  },
  {
    name: "pl transition words",
    rule: "transition_words",
    bad: {
      ...base,
      markdown: `${withoutTransitions.join(" ")}\n\n${text(100)}`,
    },
    good: { ...base, markdown: `${withTransitions.join(" ")}\n\n${text(100)}` },
  },
];
