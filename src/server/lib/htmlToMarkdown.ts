/**
 * Converts page HTML to Markdown so headings, lists and tables survive for the
 * readiness checks (which read that structure); links and images keep only
 * their text. Chrome elements (nav, footer, scripts, ...) are dropped.
 */
import { Parser } from "htmlparser2";

const SKIPPED_TAGS = new Set([
  "script",
  "style",
  "noscript",
  "svg",
  "template",
  "head",
  "nav",
  "footer",
  "aside",
  "form",
]);
const BLOCK_TAGS = new Set([
  "p",
  "div",
  "section",
  "article",
  "main",
  "header",
]);

export function htmlToMarkdown(html: string): string {
  let out = "";
  let skipDepth = 0;
  const lists: { ordered: boolean; n: number }[] = [];
  const quoteStarts: number[] = [];
  let rows: string[][] = [];
  let cell: string | null = null;

  const write = (text: string) => {
    if (cell !== null) cell += text;
    else out += text;
  };

  const parser = new Parser(
    {
      onopentag(name) {
        if (SKIPPED_TAGS.has(name)) skipDepth++;
        if (skipDepth > 0) return;
        if (/^h[1-6]$/.test(name)) write(`\n\n${"#".repeat(Number(name[1]))} `);
        else if (BLOCK_TAGS.has(name)) write("\n\n");
        else if (name === "ul" || name === "ol") {
          lists.push({ ordered: name === "ol", n: 0 });
          write("\n");
        } else if (name === "li") {
          const list = lists[lists.length - 1];
          const indent = "  ".repeat(Math.max(lists.length - 1, 0));
          const marker = list?.ordered ? `${++list.n}. ` : "- ";
          write(`\n${indent}${marker}`);
        } else if (name === "table") {
          rows = [];
          write("\n\n");
        } else if (name === "tr") rows.push([]);
        else if (name === "td" || name === "th") cell = "";
        else if (name === "br") write("\n");
        else if (name === "blockquote") {
          write("\n\n");
          quoteStarts.push(out.length);
        }
      },
      ontext(text) {
        if (skipDepth > 0) return;
        write(text.replace(/\s+/g, " "));
      },
      onclosetag(name) {
        if (SKIPPED_TAGS.has(name)) {
          skipDepth--;
          return;
        }
        if (skipDepth > 0) return;
        if (/^h[1-6]$/.test(name) || BLOCK_TAGS.has(name)) write("\n\n");
        else if (name === "ul" || name === "ol") {
          lists.pop();
          write("\n");
        } else if (name === "td" || name === "th") {
          rows[rows.length - 1]?.push(
            (cell ?? "").trim().replace(/\|/g, "\\|"),
          );
          cell = null;
        } else if (name === "table") {
          out += tableToMarkdown(rows);
          rows = [];
        } else if (name === "blockquote") {
          const start = quoteStarts.pop() ?? out.length;
          const quoted = out
            .slice(start)
            .split("\n")
            .map((line) => (line.trim() ? `> ${line.trim()}` : line))
            .join("\n");
          out = `${out.slice(0, start)}${quoted}\n\n`;
        }
      },
    },
    { decodeEntities: true },
  );
  parser.write(html);
  parser.end();

  return out
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function tableToMarkdown(rows: string[][]): string {
  const filled = rows.filter((row) => row.length > 0);
  if (filled.length === 0) return "";
  const width = Math.max(...filled.map((row) => row.length));
  const line = (cells: string[]) =>
    `| ${Array.from({ length: width }, (_, i) => cells[i] ?? "").join(" | ")} |`;
  const separator = line(Array.from({ length: width }, () => "---"));
  return `\n\n${[line(filled[0]), separator, ...filled.slice(1).map(line)].join("\n")}\n\n`;
}
