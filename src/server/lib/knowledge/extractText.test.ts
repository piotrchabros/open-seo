import { expect, it } from "vitest";
import { extractKnowledgeFile } from "./extractText";

it("keeps block-level line breaks from HTML uploads", async () => {
  const html =
    "<html><head><title>T</title></head><body><h1>Title</h1><p>first\n  para</p><p>second</p><ul><li>one</li><li>two</li></ul></body></html>";
  const { text } = await extractKnowledgeFile(new File([html], "page.html"));
  expect(text).toBe("Title\nfirst para\nsecond\none\ntwo");
});
