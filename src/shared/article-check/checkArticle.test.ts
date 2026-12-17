import { describe, expect, it } from "vitest";
import {
  checkArticle,
  RULE_IDS,
  type ArticleCheckInput,
  type RuleId,
} from "@/shared/article-check";
import { articleCheckSchema } from "@/types/schemas/articleCheck";
import { EN_FIXTURES } from "./fixtures/en";
import { baseInput, filler } from "./fixtures/fixture";
import { PL_FIXTURES } from "./fixtures/pl";

function colorOf(input: Partial<ArticleCheckInput>, rule: RuleId) {
  const check = checkArticle({ ...baseInput, ...input });
  return [...check.seo.rules, ...check.readability.rules].find(
    (result) => result.id === rule,
  )?.color;
}

// 3,000+ words: twelve sections of four filler paragraphs, each with the
// keyphrase, an internal and an outbound link, and an image.
const longArticle: ArticleCheckInput = {
  ...baseInput,
  keyphrase: "garden pond",
  title: "Garden Pond Ideas for Small Yards",
  markdown: Array.from(
    { length: 12 },
    (_, i) =>
      `## Garden pond tip ${i + 1}\n\nA garden pond needs [regular care](/care) and [fresh water](https://water.example.org/).\n\n![A garden pond](pond-${i}.jpg)\n\n${filler("en", 250)}`,
  ).join("\n\n"),
};

describe("checkArticle", () => {
  it("flags each planted problem and passes its fix (SC-002)", () => {
    const all = [...PL_FIXTURES, ...EN_FIXTURES];
    const failures = all
      .filter((fixture) => {
        const bad = colorOf(fixture.bad, fixture.rule);
        const good = colorOf(fixture.good, fixture.rule);
        return !((bad === "orange" || bad === "red") && good === "green");
      })
      .map((fixture) => fixture.name);

    expect(all).toHaveLength(40);
    expect(new Set(all.map((fixture) => fixture.rule)).size).toBe(
      RULE_IDS.length,
    );
    expect(
      (all.length - failures.length) / all.length,
      failures.join(", "),
    ).toBeGreaterThanOrEqual(0.95);
  });

  it("returns a result that matches the shared schema", () => {
    expect(
      articleCheckSchema.safeParse(checkArticle(longArticle)).success,
    ).toBe(true);
  });

  it("words a hint for one location in the singular and capitalizes it", () => {
    const longParagraph = filler("en", 260).replaceAll("\n\n", " ");
    const check = checkArticle({
      ...baseInput,
      markdown: `${filler("en", 120)}\n\n![](pond.jpg)\n\n${longParagraph}`,
    });
    const hint = (rule: RuleId) =>
      [...check.seo.rules, ...check.readability.rules].find(
        (result) => result.id === rule,
      )?.hint;

    expect(hint("image_alt")).toBe(
      "1 image has no alt text (image 1). Describe it.",
    );
    expect(hint("paragraph_length")).toMatch(
      /^Paragraph \d+ has \d+ words\. Split it\.$/,
    );
  });

  it("asks cornerstone content for 900 words and an outbound link", () => {
    const markdown = filler("en", 500);
    expect(colorOf({ markdown }, "text_length")).toBe("green");
    expect(colorOf({ markdown, cornerstone: true }, "text_length")).toBe(
      "orange",
    );
    expect(colorOf({ markdown }, "outbound_links")).toBe("orange");
    expect(colorOf({ markdown, cornerstone: true }, "outbound_links")).toBe(
      "red",
    );
  });

  it("does not check an unsaved keyphrase against other articles", () => {
    expect(
      colorOf(
        { ...longArticle, usedKeyphrases: null },
        "previously_used_keyphrase",
      ),
    ).toBe("na");
  });

  it("checks a 3,000-word article in under 50 ms", () => {
    checkArticle(longArticle); // warm-up: JIT and Intl.Segmenter setup
    const start = performance.now();
    const check = checkArticle(longArticle);
    const elapsed = performance.now() - start;

    expect(check.stats.words).toBeGreaterThanOrEqual(3000);
    expect(elapsed).toBeLessThan(50);
  });
});
