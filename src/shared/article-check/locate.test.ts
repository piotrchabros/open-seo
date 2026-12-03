import { describe, expect, it } from "vitest";
import { checkArticle, paragraphRange } from ".";

describe("paragraphRange", () => {
  it("numbers paragraphs like the checker: blockquotes count, lists do not", () => {
    const md = "- item\n\n> quoted\n\nTop level text.\n";

    const first = paragraphRange(md, 1);
    const second = paragraphRange(md, 2);

    expect(md.slice(first?.start, first?.end)).toBe("> quoted");
    expect(md.slice(second?.start, second?.end)).toBe("Top level text.");
    expect(paragraphRange(md, 3)).toBeNull();
    expect(
      checkArticle({
        markdown: md,
        title: "Title",
        metaDescription: null,
        slug: null,
        keyphrase: null,
        synonyms: [],
        language: "en",
        projectDomain: null,
        usedKeyphrases: [],
      }).stats.paragraphs,
    ).toBe(2);
  });
});
