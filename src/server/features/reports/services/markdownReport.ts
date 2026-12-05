import { marked } from "marked";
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
const FRONT_MATTER = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;

const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export function renderMarkdownReport(params: {
  title: string;
  markdown: string;
}): string {
  const body = marked
    .parse(params.markdown.replace(FRONT_MATTER, ""), { async: false })
    // The template's `.tw` wrapper scrolls a wide table inside the column
    // instead of widening the page on a phone.
    .replaceAll("<table>", '<div class="tw"><table>')
    .replaceAll("</table>", "</table></div>");
  return `<!doctype html>
<html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(params.title)}</title>
${STARTER_STYLE}</head>
<body><div class="shell"><article>
${body}</article></div></body></html>`;
}
