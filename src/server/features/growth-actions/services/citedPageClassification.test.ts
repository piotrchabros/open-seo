import { describe, expect, it } from "vitest";
import { classifyCitedPage, confirmCitedPage } from "./citedPageClassification";

const PAGE = "https://blog.example.com/post";

describe("classifyCitedPage", () => {
  it.each([
    // Hosts win over a list-like title
    ["https://www.acme.com/x", "Top 10 CRMs", "other", "own_domain"],
    ["https://blog.rival.com/x", "Top 10 CRMs", "other", "competitor_domain"],
    ["https://pl.wikipedia.org/x", "Top 10 CRMs", "other", "known_host"],
    ["https://www.g2.com/x", "Top 10 CRMs", "directory", "directory_host"],
    ["https://notg2.com/x", "About us", "unknown", null],
    // One list title per language, and the ranking forms
    [PAGE, "The 10 Best CRM Tools", "listicle", "title"],
    [PAGE, "Top 10 CRMs", "listicle", "title"],
    [PAGE, "12 najlepszych programów CRM", "listicle", "title"],
    [PAGE, "Die 7 besten CRM-Systeme", "listicle", "title"],
    [PAGE, "Los 5 mejores CRM", "listicle", "title"],
    [PAGE, "Les 8 meilleurs logiciels CRM", "listicle", "title"],
    [PAGE, "I migliori software CRM", "listicle", "title"],
    [PAGE, "Ranking programów CRM", "listicle", "title"],
    [PAGE, "CRM-Ranking 2026", "listicle", "title"],
    // Titles that only share a word with a list
    [PAGE, "SEO best practices", "unknown", null],
    [PAGE, "Najlepsze praktyki SEO", "unknown", null],
    [PAGE, "Wie man am besten Kunden gewinnt", "unknown", null],
    [PAGE, "Improve your Google ranking", "unknown", null],
    [PAGE, "Join the top 10% of sites", "unknown", null],
    // A path is only a hint
    ["https://example.com/best-crm-tools/", null, "unknown", "path_listicle"],
    ["https://example.com/companies/crm", null, "unknown", "path_directory"],
    ["https://example.com/seo-best-practices", null, "unknown", null],
    ["not a url", "Top 10 CRMs", "unknown", null],
  ])("%s with title %s is %s by %s", (url, title, pageClass, ruleKey) => {
    expect(
      classifyCitedPage({
        url,
        title,
        ownDomain: "acme.com",
        competitorDomains: ["rival.com"],
      }),
    ).toEqual({ class: pageClass, ruleKey });
  });
});

describe("confirmCitedPage", () => {
  const listicle = { class: "listicle", ruleKey: "page_listicle" };
  const directory = { class: "directory", ruleKey: "page_directory" };
  const four = ["a.com", "b.com", "c.com", "d.com"];

  it.each([
    [
      "5 headings of one level",
      "path_listicle",
      [1, 3, 3, 3, 3, 3],
      [],
      listicle,
    ],
    ["4 of a level, 5 in total", "path_listicle", [2, 3, 3, 3, 3], [], null],
    ["5 domains", "path_directory", [], [...four, "e.com"], directory],
    [
      "4 domains plus subdomains, its own site and social links",
      "path_directory",
      [],
      [...four, "www.a.com", "shop.example.com", "facebook.com"],
      null,
    ],
    ["a confirmed page again", "page_listicle", [2, 2, 2, 2, 2], [], listicle],
    ["no path hint", null, [2, 2, 2, 2, 2], [], null],
  ])("%s", (_name, ruleKey, headingOrder, externalHosts, expected) => {
    expect(
      confirmCitedPage(ruleKey, { url: PAGE, headingOrder, externalHosts }),
    ).toEqual(expected);
  });
});
