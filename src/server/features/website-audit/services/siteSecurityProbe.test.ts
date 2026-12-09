import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/server/lib/errors";
import { probeSiteSecurity } from "./siteSecurityProbe";

const { publicFetch } = vi.hoisted(() => ({
  publicFetch: vi.fn<typeof fetch>(),
}));
vi.mock("@/server/lib/public-fetch", () => ({ publicFetch }));
vi.mock("@/server/lib/audit/web-bot-auth", () => ({
  auditRequestHeaders: async () => ({}),
}));
// The real guard resolves DNS; this stand-in blocks the metadata address only.
vi.mock("@/server/lib/audit/url-policy", () => ({
  normalizeAndValidateStartUrl: async (url: string) => {
    if (new URL(url).hostname === "169.254.169.254") {
      throw new AppError("CRAWL_TARGET_BLOCKED");
    }
    return url;
  },
}));

const fetchMock = vi.fn<typeof fetch>();
const DAY_MS = 24 * 60 * 60 * 1000;

const urlOf = (input: Parameters<typeof fetch>[0]) =>
  input instanceof Request ? input.url : input.toString();

// Site URLs answer by exact match, fixed provider hosts by prefix; 404 otherwise.
function route(
  fn: typeof fetchMock,
  routes: Record<string, () => Response>,
  prefix = false,
) {
  fn.mockImplementation(async (input) => {
    const url = urlOf(input);
    const key = Object.keys(routes).find((known) =>
      prefix ? url.startsWith(known) : url === known,
    );
    return key ? routes[key]() : new Response("Not found", { status: 404 });
  });
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

const toMetadata = () =>
  new Response(null, {
    status: 302,
    headers: { location: "http://169.254.169.254/latest/meta-data/" },
  });

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
});

describe("probeSiteSecurity", () => {
  // Plugins often load only where they are used, so a plugin on a product
  // page alone is still found.
  it("reports WordPress version, plugin status from every given page, exposures and the certificate", async () => {
    const notAfter = new Date(Date.now() + 30.5 * DAY_MS).toISOString();
    route(publicFetch, {
      "https://shop.example/wp-content/plugins/akismet/readme.txt": () =>
        new Response("=== Akismet ===\nStable tag: 5.0\n"),
      "https://shop.example/xmlrpc.php": () =>
        new Response("XML-RPC server accepts POST requests only.", {
          status: 405,
        }),
      "https://shop.example/": () =>
        new Response(
          `<meta name="generator" content="WordPress 6.5">
           <script src="/wp-content/plugins/akismet/a.js?ver=4.0"></script>`,
        ),
      "https://shop.example/product/": () =>
        new Response(
          `<link href="/wp-content/plugins/old-plugin/s.css?ver=1.0">`,
        ),
      "http://shop.example/": () =>
        new Response(null, {
          status: 301,
          headers: { location: "https://shop.example/" },
        }),
    });
    route(
      fetchMock,
      {
        "https://api.wordpress.org/core/": () =>
          json({ offers: [{ current: "6.6.1" }] }),
        "https://api.wordpress.org/plugins/info/1.2/?action=plugin_information&request%5Bslug%5D=akismet":
          () => json({ version: "5.3" }),
        "https://api.wordpress.org/plugins/info/1.2/": () =>
          json({ error: "closed", closed: true }, 404),
        "https://api.certspotter.com/": () =>
          json([
            {
              dns_names: ["*.shop.example", "shop.example"],
              not_before: new Date(Date.now() - 60 * DAY_MS).toISOString(),
              not_after: notAfter,
            },
          ]),
      },
      true,
    );

    expect(
      await probeSiteSecurity("https://shop.example/", [
        "https://shop.example/product/",
      ]),
    ).toEqual({
      host: "shop.example",
      https: { served: true, httpRedirectsToHttps: true },
      certificate: { notAfter, daysLeft: 30 },
      certificateError: null,
      wordpress: {
        versionOnSite: "6.5",
        versionExposed: true,
        latestVersion: "6.6.1",
        plugins: [
          {
            slug: "akismet",
            version: "5.0",
            latestVersion: "5.3",
            status: "outdated",
          },
          {
            slug: "old-plugin",
            version: "1.0",
            latestVersion: null,
            status: "closed",
          },
        ],
        outdatedPlugins: 1,
        closedPlugins: 1,
        xmlrpcEnabled: true,
        debugLogExposed: false,
      },
    });
  });

  it("refuses a home-page redirect to a blocked host without fetching it", async () => {
    route(publicFetch, {
      "https://shop.example/": toMetadata,
      "http://shop.example/": toMetadata,
    });

    await expect(probeSiteSecurity("https://shop.example/")).rejects.toThrow(
      "CRAWL_TARGET_BLOCKED",
    );
    const fetched = [...publicFetch.mock.calls, ...fetchMock.mock.calls].map(
      ([input]) => new URL(urlOf(input)).hostname,
    );
    expect(fetched).not.toContain("169.254.169.254");
  });
});
