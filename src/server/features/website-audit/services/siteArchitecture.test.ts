import { describe, expect, it } from "vitest";
import {
  buildCannibalization,
  buildInternalLinking,
  type LinkedPage,
  type RankedRow,
} from "./siteArchitecture";

const page = (
  url: string,
  overrides: Partial<LinkedPage> = {},
): LinkedPage => ({
  url: `https://site.pl${url}`,
  title: null,
  h1Text: null,
  canonicalUrl: null,
  crawlDepth: 1,
  inboundLinkCount: 10,
  ...overrides,
});

const ranked = (
  keyword: string,
  url: string,
  overrides: Partial<RankedRow> = {},
): RankedRow => ({
  keyword,
  position: 5,
  searchVolume: 100,
  url: `https://site.pl${url}`,
  etv: 10,
  ...overrides,
});

describe("buildCannibalization", () => {
  it("groups inflected variants that rank with two different pages", () => {
    const result = buildCannibalization(
      [],
      [
        ranked("maszyna do lodów", "/maszyny/", { position: 8 }),
        ranked("maszyny do lodów", "/blog/jak-wybrac-maszyne", {
          position: 14,
          searchVolume: 50,
        }),
        ranked("lody włoskie", "/lody"),
      ],
    );

    expect(result?.groups).toEqual([
      {
        phrase: "maszyna do lodów",
        reason: "ranking",
        pages: [
          {
            url: "https://site.pl/maszyny/",
            position: 8,
            searchVolume: 100,
          },
          {
            url: "https://site.pl/blog/jak-wybrac-maszyne",
            position: 14,
            searchVolume: 50,
          },
        ],
      },
    ]);
  });

  it("flags another page titled with a ranking phrase, but not a product that adds a model name", () => {
    const result = buildCannibalization(
      [
        page("/maszyny", { h1Text: "Maszyny do lodów" }),
        page("/oferta", { title: "Maszyny do lodów | Gelmatic" }),
        page("/maszyna-x200", { h1Text: "Maszyna do lodów X200" }),
      ],
      [ranked("maszyny do lodów", "/maszyny")],
    );

    expect(
      result?.groups.map((group) => [
        group.reason,
        group.pages.map((p) => p.url),
      ]),
    ).toEqual([
      ["targeting", ["https://site.pl/maszyny", "https://site.pl/oferta"]],
    ]);
  });

  it("groups pages with one H1, leaving out pagination and pages canonicalized elsewhere", () => {
    const result = buildCannibalization(
      [
        page("/serwis", { h1Text: "Serwis maszyn" }),
        page("/serwis-maszyn", { h1Text: "Serwis maszyn" }),
        page("/serwis?utm=x", {
          h1Text: "Serwis maszyn",
          canonicalUrl: "https://site.pl/serwis",
        }),
        page("/blog", { h1Text: "Blog" }),
        page("/blog/page/2", { h1Text: "Blog" }),
      ],
      [],
    );

    expect(result).toMatchObject({
      count: 1,
      pages: 2,
      groups: [{ reason: "same_h1", phrase: "Serwis maszyn" }],
    });
  });

  it("counts the same pages found by ranking and by title once", () => {
    const result = buildCannibalization(
      [
        page("/a", { h1Text: "Lody włoskie" }),
        page("/b", { h1Text: "Lody włoskie" }),
      ],
      [ranked("lody włoskie", "/a"), ranked("włoskie lody", "/b")],
    );

    expect(result?.count).toBe(1);
    expect(result?.groups[0]?.reason).toBe("ranking");
  });
});

describe("buildInternalLinking", () => {
  it("separates weakly linked pages with Google traffic from the rest, leaving orphans to the crawl", () => {
    const result = buildInternalLinking(
      [
        page("/", { crawlDepth: 0, inboundLinkCount: 1 }),
        page("/oferta", { inboundLinkCount: 2 }),
        page("/regulamin", { crawlDepth: 5, inboundLinkCount: 1 }),
        page("/sierota", { crawlDepth: null, inboundLinkCount: 0 }),
        page("/kontakt", { inboundLinkCount: 40 }),
      ],
      [ranked("maszyny do lodów", "/oferta/", { etv: 30 })],
      "https://www.site.pl/",
    );

    expect(result).toMatchObject({
      counted: true,
      averageInbound: 8.8,
      weakImportantCount: 1,
      weakImportantPages: [
        { url: "https://site.pl/oferta", keyword: "maszyny do lodów" },
      ],
      fewLinksCount: 1,
      fewLinks: [{ url: "https://site.pl/regulamin", inbound: 1, clicks: 5 }],
      depth: [
        { clicks: 0, pages: 1 },
        { clicks: 1, pages: 2 },
        { clicks: 4, pages: 1 },
        { clicks: null, pages: 1 },
      ],
    });
  });

  it("says the links were not counted for an audit without the counts", () => {
    const result = buildInternalLinking(
      [page("/a", { inboundLinkCount: null })],
      [],
      "https://site.pl/",
    );

    expect(result).toMatchObject({
      counted: false,
      averageInbound: null,
      fewLinks: [],
    });
  });
});
