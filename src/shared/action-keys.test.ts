import { describe, expect, it } from "vitest";
import { actionUrlKey } from "./action-keys";

describe("actionUrlKey", () => {
  it("collapses scheme, www, trailing slash, hash and tracking params", () => {
    const keys = [
      "https://example.com/blog/post",
      "http://www.example.com/blog/post/",
      "https://example.com/blog/post?utm_source=x&gclid=1#top",
    ].map(actionUrlKey);
    expect(new Set(keys)).toEqual(new Set(["example.com/blog/post"]));
  });

  it("keeps real query params and gives null for non-http or bad input", () => {
    expect(actionUrlKey("https://example.com/p?b=2&a=1")).toBe(
      "example.com/p?a=1&b=2",
    );
    expect(actionUrlKey("mailto:a@example.com")).toBeNull();
    expect(actionUrlKey("not a url")).toBeNull();
  });
});
