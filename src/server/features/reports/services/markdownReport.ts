import { marked } from "marked";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import seoReportSkill from "../../../../../.agents/skills/seo-report/SKILL.md?raw";

// A Markdown save becomes an ordinary stored report: the server renders it into
// one self-contained document, styled with the seo-report skill's starter CSS,
// so it reads, prints and shares exactly like a report an agent wrote as HTML.

// The CSS is taken from the skill rather than copied, so a report saved as
// Markdown and one written from the template never drift apart. Thrown at load,
// not at save: a skill edit that drops the block must fail every test and
// build, not a user's save.
const STARTER_STYLE =
  /## Starter template[\s\S]*?(<style>[\s\S]*?<\/style>)/.exec(
    seoReportSkill,
  )?.[1];
if (!STARTER_STYLE) {
  throw new Error(
    "seo-report SKILL.md has no <style> block under its Starter template.",
  );
}

// Machine-readable YAML front matter is for the downloaded source; rendered, it
// would print as a run-on paragraph at the top of the report.
const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

const frontMatterSchema = z.record(z.string(), z.unknown());

/** The leading YAML front matter as a plain object; null when absent, invalid or not a mapping. */
export function parseReportFrontMatter(
  markdown: string,
): Record<string, unknown> | null {
  const block = FRONT_MATTER.exec(markdown)?.[1];
  if (block === undefined) return null;
  let parsed: unknown;
  try {
    parsed = parseYaml(block);
  } catch {
    return null;
  }
  const result = frontMatterSchema.safeParse(parsed);
  return result.success ? result.data : null;
}

// The starter CSS is sized for the template's layout: a padded header holding
// a display title above a narrow column. A Markdown report has no header, so
// its first heading sat on the panel's top edge at display size. These rules
// give it the template's top spacing and a document-sized type scale.
const MARKDOWN_STYLE = `<style>
body{font-size:16px;line-height:1.6}
.shell{max-width:860px;padding-top:40px}
article h1{font-size:clamp(28px,4vw,36px);line-height:1.15;letter-spacing:-.025em;margin:0 0 24px}
article h2{font-size:24px;margin:48px 0 16px}
article h3{font-size:18px;margin:32px 0 12px}
article p{margin:0 0 18px}
ul,ol{margin:0 0 18px}li{margin:0 0 8px}
table{font-size:14px}
td img{display:block;max-width:220px;max-height:140px;height:auto;border:1px solid var(--rule-2);border-radius:6px}
blockquote{margin:0 0 24px;padding:4px 0 4px 20px;border-left:3px solid var(--accent);color:var(--fg)}
blockquote p:last-child{margin-bottom:0}
hr{border:0;border-top:1px solid var(--rule-2);margin:40px 0}
</style>`;

const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/**
 * Pictures shown as `images/<name>` become data URIs, so the stored document
 * stays self-contained: it opens, prints and shares without another request.
 * A reference with no picture is left as written.
 */
function embedImages(
  html: string,
  images: { name: string; contentType: string; bytes: Uint8Array }[],
) {
  if (images.length === 0) return html;
  const byPath = new Map(
    images.map((image) => [
      `images/${image.name}`,
      `data:${image.contentType};base64,${Buffer.from(image.bytes).toString("base64")}`,
    ]),
  );
  return html.replace(/<img src="(images\/[^"]+)"/g, (tag, path: string) => {
    const uri = byPath.get(path);
    return uri ? `<img loading="lazy" src="${uri}"` : tag;
  });
}

export function renderMarkdownReport(params: {
  title: string;
  markdown: string;
  images?: { name: string; contentType: string; bytes: Uint8Array }[];
}): string {
  const html = marked.parse(params.markdown.replace(FRONT_MATTER, ""), {
    async: false,
  });
  const body = embedImages(html, params.images ?? [])
    // The template's `.tw` wrapper scrolls a wide table inside the column
    // instead of widening the page on a phone.
    .replaceAll("<table>", '<div class="tw"><table>')
    .replaceAll("</table>", "</table></div>");
  return `<!doctype html>
<html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(params.title)}</title>
${STARTER_STYLE}
${MARKDOWN_STYLE}</head>
<body><div class="shell"><article>
${body}</article></div></body></html>`;
}
