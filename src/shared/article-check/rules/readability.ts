import type {
  LanguageModule,
  RuleLocation,
  RuleOutcome,
  Section,
  TextModel,
} from "../types";

const MIN_WORDS = 100;

const TOO_SHORT: Omit<RuleOutcome, "id"> = {
  color: "orange",
  value: "too short",
  target: `at least ${MIN_WORDS} words`,
  locations: [],
};

function percent(part: number, total: number): number {
  return total ? Math.round((part / total) * 100) : 0;
}

function sectionLocation(section: Section): RuleLocation[] {
  if (section.heading !== null) return [{ heading: section.heading }];
  if (section.firstParagraph !== null) {
    return [{ paragraph: section.firstParagraph }];
  }
  return [];
}

function sentenceLength(model: TextModel): RuleOutcome {
  const long = model.sentences.filter((s) => s.words.length > 20).length;
  const share = percent(long, model.sentences.length);
  let color: RuleOutcome["color"] = "red";
  if (share <= 25) color = "green";
  else if (share <= 30) color = "orange";
  return {
    id: "sentence_length",
    color,
    value: share,
    target: "at most 25% of sentences over 20 words",
    locations: [],
  };
}

function paragraphLength(model: TextModel): RuleOutcome {
  const target = "no paragraph over 150 words";
  const longest = model.paragraphs.reduce(
    (best, p) => (p.words > best.words ? p : best),
    { index: 0, words: 0 },
  );
  if (longest.words <= 150) {
    return {
      id: "paragraph_length",
      color: "green",
      value: longest.words,
      target,
      locations: [],
    };
  }
  if (longest.words <= 200) {
    return {
      id: "paragraph_length",
      color: "orange",
      value: longest.words,
      target,
      locations: [{ paragraph: longest.index }],
    };
  }
  return {
    id: "paragraph_length",
    color: "red",
    value: longest.words,
    target,
    locations: model.paragraphs
      .filter((p) => p.words > 200)
      .map((p) => ({ paragraph: p.index })),
  };
}

function subheadingDistribution(model: TextModel): RuleOutcome {
  const target = "no more than 300 words without a subheading";
  const longest = model.sections.reduce((max, s) => Math.max(max, s.words), 0);
  if (longest <= 300) {
    return {
      id: "subheading_distribution",
      color: "green",
      value: longest,
      target,
      locations: [],
    };
  }
  const named = model.sections.filter((s) => s.words > 300);
  return {
    id: "subheading_distribution",
    color: longest <= 350 ? "orange" : "red",
    value: longest,
    target,
    locations: named.flatMap(sectionLocation),
  };
}

function shareRule(
  id: "passive_voice" | "transition_words",
  share: number | null,
  target: string,
  color: RuleOutcome["color"],
): RuleOutcome {
  return { id, color, value: share, target, locations: [] };
}

function passiveVoice(model: TextModel, language: LanguageModule): RuleOutcome {
  const isPassive = language.isPassive;
  const target = "at most 10% of sentences";
  if (!isPassive) {
    return shareRule("passive_voice", null, target, "na");
  }
  const passive = model.sentences.filter((s) => isPassive(s.words)).length;
  const share = percent(passive, model.sentences.length);
  let color: RuleOutcome["color"] = "red";
  if (share <= 10) color = "green";
  else if (share <= 15) color = "orange";
  return shareRule("passive_voice", share, target, color);
}

function transitionWords(
  model: TextModel,
  language: LanguageModule,
): RuleOutcome {
  const transitions = language.transitions;
  const target = "at least 30% of sentences";
  if (!transitions) {
    return shareRule("transition_words", null, target, "na");
  }
  const padded = transitions.map((t) => ` ${t} `);
  const withTransition = model.sentences.filter((s) => {
    const text = ` ${s.words.join(" ")} `;
    return padded.some((t) => text.includes(t));
  }).length;
  const share = percent(withTransition, model.sentences.length);
  let color: RuleOutcome["color"] = "red";
  if (share >= 30) color = "green";
  else if (share >= 20) color = "orange";
  return shareRule("transition_words", share, target, color);
}

/** The 5 readability outcomes, in RULE_IDS order. */
export function readabilityRules(
  model: TextModel,
  language: LanguageModule,
): RuleOutcome[] {
  const tooShort = model.words < MIN_WORDS;
  const short = (id: RuleOutcome["id"]): RuleOutcome => ({ id, ...TOO_SHORT });

  // na (unsupported language) wins over the too-short guard
  let passive = passiveVoice(model, language);
  if (language.isPassive && tooShort) passive = short("passive_voice");
  let transitions = transitionWords(model, language);
  if (language.transitions && tooShort) {
    transitions = short("transition_words");
  }

  let distribution = short("subheading_distribution");
  if (!tooShort) {
    distribution =
      model.words < 300
        ? {
            id: "subheading_distribution",
            color: "na",
            value: null,
            target: null,
            locations: [],
          }
        : subheadingDistribution(model);
  }

  return [
    tooShort ? short("sentence_length") : sentenceLength(model),
    paragraphLength(model),
    distribution,
    passive,
    transitions,
  ];
}
