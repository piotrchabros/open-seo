import { describe, expect, it } from "vitest";
import { htmlToMarkdown } from "@/server/lib/htmlToMarkdown";

describe("htmlToMarkdown", () => {
  it("keeps headings, lists and tables and drops page chrome", () => {
    const html = `
      <nav>Menu</nav><script>var x = 1;</script>
      <h1>Title</h1><p>Intro text.</p>
      <h2>Steps</h2><ul><li>One</li><li>Two</li></ul>
      <table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>`;

    expect(htmlToMarkdown(html)).toBe(
      [
        "# Title",
        "",
        "Intro text.",
        "",
        "## Steps",
        "",
        "- One",
        "- Two",
        "",
        "| A | B |",
        "| --- | --- |",
        "| 1 | 2 |",
      ].join("\n"),
    );
  });
});
