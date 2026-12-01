import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import { expect, it } from "vitest";
import { rehypeUnverifiedMarks, stripUnverifiedMarks } from "./unverifiedMarks";

// Only a complete marker pair becomes a highlight; a stray open marker (an
// article edited by hand) must not turn the rest of the text into HTML.
it("highlights paired unverified markers and leaves an unpaired one as text", () => {
  const html = renderToStaticMarkup(
    createElement(
      ReactMarkdown,
      { rehypePlugins: [rehypeUnverifiedMarks] },
      "<mark data-unverified>Unsourced claim.</mark>\n\n<mark data-unverified>Stray",
    ),
  );
  expect(html).toContain(
    '<p><mark data-unverified="true">Unsourced claim.</mark></p>',
  );
  expect(html).toContain("<p>&lt;mark data-unverified&gt;Stray</p>");
});

it("strips markers but keeps their text, including a stray open marker", () => {
  expect(
    stripUnverifiedMarks(
      "<mark data-unverified>A</mark>\n\n- <mark data-unverified>B</mark>\n\n<mark data-unverified>Stray",
    ),
  ).toBe("A\n\n- B\n\nStray");
});
