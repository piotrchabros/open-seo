import { filler, type Fixture } from "./fixture";

const base = { language: "en", keyphrase: "garden pond" };
const text = (words: number) => filler("en", words);

const longSentence =
  "On a long trail you should carry water, a good map, a torch, a warm jacket, a medical kit, a phone, a knife and some snacks.";
const splitSentence =
  "On a long trail you should carry water, a good map, a torch and a warm jacket. Pack a medical kit, a phone, a knife and some snacks.";

const passive = [
  "The trail was marked by volunteers.",
  "The bridge was repaired last spring.",
  "The hut was opened in May.",
  "The route was planned by the club.",
];
const active = [
  "Volunteers marked the trail.",
  "The council repaired the bridge last spring.",
  "The owner opened the hut in May.",
  "The club planned the route.",
];

const withTransitions = [
  "However, frogs need shade.",
  "Therefore, plant reeds near the edge.",
  "For example, try yellow iris.",
  "Moreover, fish eat mosquito larvae.",
  "However, birds may visit.",
  "Therefore, add a shallow shelf.",
  "For example, use flat stones.",
  "Moreover, check the pump weekly.",
  "However, algae can spread fast.",
  "Therefore, avoid full sun.",
];
const withoutTransitions = [
  "Frogs need shade.",
  "Plant reeds near the edge.",
  "Try yellow iris.",
  "Fish eat mosquito larvae.",
  "Birds may visit.",
  "Add a shallow shelf.",
  "Use flat stones.",
  "Check the pump weekly.",
  "Algae can spread fast.",
  "Avoid full sun.",
];

const densityParagraph = (subject: string) =>
  `A garden pond needs care. A garden pond attracts frogs. A garden pond cools the air. ${subject} adds calm. ${subject} hosts dragonflies. ${text(40)}\n\n${text(40)}`;

const links = (last: string) =>
  `${text(60)}\n\nWe like [maps](/maps), [tools](/tools), [plants](/plants) and ${last}.`;

export const EN_FIXTURES: Fixture[] = [
  {
    name: "en keyphrase in title",
    rule: "keyphrase_title",
    bad: {
      ...base,
      title: "Water Feature Ideas for Small Yards",
      markdown: text(60),
    },
    good: {
      ...base,
      title: "Garden Pond Ideas for Small Yards",
      markdown: text(60),
    },
  },
  {
    name: "en keyphrase in introduction",
    rule: "keyphrase_introduction",
    bad: {
      ...base,
      markdown: `A water feature brings calm to any yard. ${text(120)}`,
    },
    good: {
      ...base,
      markdown: `A garden pond brings calm to any yard. ${text(120)}`,
    },
  },
  {
    name: "en keyphrase in subheadings",
    rule: "keyphrase_subheadings",
    bad: {
      ...base,
      markdown: `## Choosing plants\n\n${text(60)}\n\n## Building the basin\n\n${text(60)}`,
    },
    good: {
      ...base,
      markdown: `## Choosing plants\n\n${text(60)}\n\n## Building a garden pond\n\n${text(60)}`,
    },
  },
  {
    name: "en keyphrase density",
    rule: "keyphrase_density",
    bad: {
      ...base,
      markdown: `A water feature brings calm to any yard.\n\n${text(130)}`,
    },
    good: {
      ...base,
      markdown: `A garden pond brings calm to any yard.\n\n${text(130)}`,
    },
  },
  {
    name: "en keyphrase density in one paragraph",
    rule: "keyphrase_density_paragraph",
    bad: { ...base, markdown: densityParagraph("A garden pond") },
    good: { ...base, markdown: densityParagraph("This feature") },
  },
  {
    name: "en keyphrase in slug",
    rule: "keyphrase_slug",
    bad: { ...base, slug: "water-feature-ideas", markdown: text(60) },
    good: { ...base, slug: "garden-pond-ideas", markdown: text(60) },
  },
  {
    name: "en keyphrase in meta description",
    rule: "keyphrase_meta_description",
    bad: {
      ...base,
      metaDescription:
        "How to plan a water feature for a small yard in one weekend.",
      markdown: text(60),
    },
    good: {
      ...base,
      metaDescription:
        "How to plan a garden pond for a small yard in one weekend.",
      markdown: text(60),
    },
  },
  {
    name: "en meta description length",
    rule: "meta_description_length",
    bad: { ...base, metaDescription: "A short summary.", markdown: text(60) },
    good: {
      ...base,
      metaDescription:
        "A short summary of how to plan, dig and plant a small water feature in one weekend, with tips on liners, pumps, fish and frogs.",
      markdown: text(60),
    },
  },
  {
    name: "en SEO title length",
    rule: "seo_title_length",
    bad: { ...base, title: "Ponds", markdown: text(60) },
    good: {
      ...base,
      title: "Garden Pond Ideas for Small Yards",
      markdown: text(60),
    },
  },
  {
    name: "en text length",
    rule: "text_length",
    bad: { ...base, markdown: text(120) },
    good: { ...base, markdown: text(300) },
  },
  {
    name: "en image alt text",
    rule: "image_alt",
    bad: { ...base, markdown: `${text(60)}\n\n![](lilies.jpg)` },
    good: {
      ...base,
      markdown: `${text(60)}\n\n![Lilies on still water](lilies.jpg)`,
    },
  },
  {
    name: "en keyphrase in image alt",
    rule: "image_alt_keyphrase",
    bad: {
      ...base,
      markdown: `${text(60)}\n\n![Lilies on still water](lilies.jpg)`,
    },
    good: {
      ...base,
      markdown: `${text(60)}\n\n![A garden pond with lilies](lilies.jpg)`,
    },
  },
  {
    name: "en outbound link",
    rule: "outbound_links",
    bad: { ...base, markdown: `${text(60)}\n\nRead the official trail map.` },
    good: {
      ...base,
      markdown: `${text(60)}\n\nRead the [official trail map](https://maps.example.org/trail).`,
    },
  },
  {
    name: "en links per paragraph",
    rule: "links_per_paragraph",
    bad: { ...base, markdown: links("[pumps](/pumps)") },
    good: { ...base, markdown: links("pumps") },
  },
  {
    name: "en previously used keyphrase",
    rule: "previously_used_keyphrase",
    bad: {
      ...base,
      markdown: text(60),
      usedKeyphrases: [
        { itemId: "item-2", title: "Garden pond care in winter" },
      ],
    },
    good: { ...base, markdown: text(60), usedKeyphrases: [] },
  },
  {
    name: "en sentence length",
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
    name: "en paragraph length",
    rule: "paragraph_length",
    bad: { ...base, markdown: text(210).replaceAll("\n\n", " ") },
    good: { ...base, markdown: text(210) },
  },
  {
    name: "en subheading distribution",
    rule: "subheading_distribution",
    bad: { ...base, markdown: `${text(150)}\n\n${text(200)}` },
    good: {
      ...base,
      markdown: `${text(150)}\n\n## On the trail\n\n${text(200)}`,
    },
  },
  {
    name: "en passive voice",
    rule: "passive_voice",
    bad: { ...base, markdown: `${passive.join(" ")}\n\n${text(100)}` },
    good: { ...base, markdown: `${active.join(" ")}\n\n${text(100)}` },
  },
  {
    name: "en transition words",
    rule: "transition_words",
    bad: {
      ...base,
      markdown: `${withoutTransitions.join(" ")}\n\n${text(100)}`,
    },
    good: { ...base, markdown: `${withTransitions.join(" ")}\n\n${text(100)}` },
  },
];
