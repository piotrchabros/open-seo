import type {
  HintContext,
  RuleColor,
  RuleId,
  RuleLocation,
  RuleOutcome,
} from "./types";

// A pair is [one, many], picked by the number of locations, else by the value.
type Template = string | [one: string, many: string];
type Templates = Partial<Record<RuleColor, Template>>;

// {value}, {target} and {locations} are filled in by hintFor.
const HINTS: Record<RuleId, Templates> = {
  keyphrase_title: {
    green: "The keyphrase appears early in the title.",
    orange: "Move the keyphrase closer to the start of the title.",
    red: "Add the keyphrase to the title.",
  },
  keyphrase_introduction: {
    green: "The keyphrase appears in the opening paragraph.",
    orange:
      "The keyphrase only shows up after the opening paragraph. Mention it in the first paragraph.",
    red: "Mention the keyphrase in the opening paragraph.",
  },
  keyphrase_subheadings: {
    green: "{value}% of your subheadings include the keyphrase.",
    orange:
      "{value}% of your subheadings include the keyphrase. Aim for {target}.",
    red: "No subheading includes the keyphrase. Use it in a few of them.",
    na: "Add at least two subheadings to check this.",
  },
  keyphrase_density: {
    green: "The keyphrase is used {value}% of the time. That is a good level.",
    orange: "The keyphrase is used {value}% of the time. Aim for {target}.",
    red: "The keyphrase is used {value}% of the time, which is outside {target}. Bring it into range.",
  },
  keyphrase_density_paragraph: {
    green: "No long paragraph repeats the keyphrase too often.",
    red: "The keyphrase is overused in {locations}. Vary the wording there.",
  },
  keyphrase_slug: {
    green: "The URL slug contains the keyphrase.",
    red: "Include every keyphrase word in the URL slug.",
    na: "Set a URL slug to check this.",
  },
  keyphrase_meta_description: {
    green: "The meta description includes the keyphrase.",
    red: "Add the keyphrase to the meta description.",
    na: "Write a meta description to check this.",
  },
  meta_description_length: {
    green: "The meta description is {value} characters long. That fits.",
    orange:
      "The meta description is {value} characters long. Aim for {target}.",
    red: "Meta description: {value}. Write one of {target}.",
  },
  seo_title_length: {
    green: "The SEO title is {value} characters long. That fits.",
    orange: "The SEO title is {value} characters long. Aim for {target}.",
    red: "The SEO title is {value} characters long. Shorten it to {target}.",
  },
  text_length: {
    green: "The article has {value} words. That is enough.",
    orange: "The article has {value} words. Aim for {target}.",
    red: "The article has only {value} words. Aim for {target}.",
  },
  image_alt: {
    green: "Every image has alt text.",
    orange: "Add images with alt text to illustrate the article.",
    red: [
      "{value} image has no alt text ({locations}). Describe it.",
      "{value} images have no alt text ({locations}). Describe each one.",
    ],
  },
  image_alt_keyphrase: {
    green: "Image alt text includes the keyphrase.",
    orange: [
      "{value} image alt text includes the keyphrase. Aim for {target}.",
      "{value} image alt texts include the keyphrase. Aim for {target}.",
    ],
    red: "No image alt text includes the keyphrase. Add it to at least one.",
    na: "Add images to check this.",
  },
  internal_links: {
    green: "The article links to other pages on your site.",
    orange: "Set the project domain so internal links can be detected.",
    red: "Link to at least one other page on your site.",
  },
  outbound_links: {
    green: "The article links to other sites.",
    orange: "Link to at least one trusted external source.",
    red: "Cornerstone content needs at least one link to a trusted external source.",
  },
  links_per_paragraph: {
    green: "No paragraph has too many links.",
    orange: [
      "{locations} has too many links. Spread them out.",
      "{locations} have too many links. Spread them out.",
    ],
  },
  previously_used_keyphrase: {
    green: "No other article uses this keyphrase.",
    // hintFor replaces this with the titles of the other articles.
    orange:
      "This keyphrase is already used by another article. Pick a different one.",
    na: "Save the keyphrase to check it against your other articles.",
  },
  sentence_length: {
    green: "Sentence length is good.",
    orange: "{value}% of sentences are long. Aim for {target}.",
    red: "{value}% of sentences are long. Split some of them. Aim for {target}.",
  },
  paragraph_length: {
    green: "Paragraph length is good.",
    orange: "{locations} has {value} words. Shorten it.",
    red: [
      "{locations} has {value} words. Split it.",
      "{locations} run too long. The longest has {value} words. Split them.",
    ],
  },
  subheading_distribution: {
    green: "Subheadings are well spread through the text.",
    orange: [
      "{locations} runs {value} words. Add a subheading to break it up.",
      "{locations} run too long. The longest has {value} words. Add a subheading to each.",
    ],
    red: [
      "{locations} runs {value} words. Add subheadings to break it up.",
      "{locations} run too long. The longest has {value} words. Add subheadings to each.",
    ],
    na: "Short text needs no extra subheadings.",
  },
  passive_voice: {
    green: "Passive voice is kept low.",
    orange: "{value}% of sentences are passive. Aim for {target}.",
    red: "{value}% of sentences are passive. Rewrite some in active voice.",
    na: "Passive voice is not checked for this language.",
  },
  transition_words: {
    green: "Enough sentences use transition words.",
    orange: "{value}% of sentences use transition words. Aim for {target}.",
    red: "Only {value}% of sentences use transition words. Add more to connect ideas.",
    na: "Transition words are not checked for this language.",
  },
};

const FALLBACK: Record<RuleColor, string> = {
  green: "This check passes.",
  orange: "This check could be improved.",
  red: "This check needs attention.",
  na: "This check does not apply.",
};

function joinList(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function describeLocations(locations: RuleLocation[]): string {
  const groups: [string, number[]][] = [
    ["paragraph", locations.flatMap((l) => l.paragraph ?? [])],
    ["subheading", locations.flatMap((l) => l.heading ?? [])],
    ["image", locations.flatMap((l) => l.image ?? [])],
  ];
  const parts = groups
    .filter(([, nums]) => nums.length > 0)
    .map(([label, nums]) => {
      const many = nums.length > 1;
      const word = many ? `${label}s` : label;
      const prefix =
        label === "subheading"
          ? `the ${many ? "sections" : "section"} under `
          : "";
      return `${prefix}${word} ${joinList(nums.map(String))}`;
    });
  return joinList(parts);
}

function fill(template: string, outcome: RuleOutcome): string {
  return template
    .replaceAll("{value}", String(outcome.value ?? ""))
    .replaceAll("{target}", outcome.target ?? "")
    .replaceAll("{locations}", describeLocations(outcome.locations));
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** One fixed English hint for the outcome's rule and color. */
export function hintFor(outcome: RuleOutcome, context: HintContext): string {
  if (
    outcome.color === "na" &&
    !context.hasKeyphrase &&
    outcome.id.includes("keyphrase")
  ) {
    return "Set a focus keyphrase";
  }
  if (outcome.value === "too short") {
    return "Write at least 100 words to check this.";
  }

  const template = HINTS[outcome.id][outcome.color] ?? FALLBACK[outcome.color];
  const count = outcome.locations.length || Number(outcome.value);
  const text =
    typeof template === "string" ? template : template[count === 1 ? 0 : 1];
  let hint = capitalize(fill(text, outcome));

  if (
    outcome.id === "keyphrase_density" &&
    context.oneWordKeyphrase &&
    outcome.color !== "green"
  ) {
    hint += " Try a longer, more specific keyphrase.";
  }
  if (
    outcome.id === "previously_used_keyphrase" &&
    outcome.color === "orange"
  ) {
    hint = `This keyphrase is already used by: ${joinList([...context.usedTitles])}. Pick a different one.`;
  }
  return hint || FALLBACK[outcome.color];
}
