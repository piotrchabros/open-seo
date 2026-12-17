import { useState } from "react";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@/client/components/ui/toggle-group";

type Device = "desktop" | "mobile";

// Google cuts a desktop title near 600 px of 20 px Arial, and a description
// near 156 characters on desktop and 120 on mobile.
const TITLE_MAX_PX = 600;
const DESCRIPTION_MAX: Record<Device, number> = { desktop: 156, mobile: 120 };

let canvas: HTMLCanvasElement | null = null;
/** Width in px of `text` in Google's desktop title font; null outside the browser. */
function titleWidth(text: string): number | null {
  if (typeof document === "undefined") return null;
  canvas ??= document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.font = "20px Arial, sans-serif";
  return ctx.measureText(text).width;
}

function cutTitle(title: string): string {
  if ((titleWidth(title) ?? 0) <= TITLE_MAX_PX) return title;
  let cut = title;
  while (cut.length > 1 && (titleWidth(`${cut} ...`) ?? 0) > TITLE_MAX_PX)
    cut = cut.slice(0, -1);
  return `${cut.trimEnd()} ...`;
}

function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()} ...`;
}

/** The first paragraph of Markdown as plain text: what Google tends to show without a meta description. */
function firstParagraph(markdown: string): string {
  const block =
    markdown
      .split(/\n\s*\n/)
      .map((b) => b.trim())
      .find((b) => b && !/^(#|!\[|<|```|\||[-*+] |\d+\. |>)/.test(b)) ?? "";
  return block
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

type Band = "green" | "orange" | "red";
const BAR_CLASSES: Record<Band, string> = {
  green: "bg-green-600",
  orange: "bg-amber-500",
  red: "bg-red-600",
};

/** The same bands as the checker's length rules. */
function band(length: number, good: [number, number], redAbove: number): Band {
  if (length === 0 || length > redAbove) return "red";
  return length >= good[0] && length <= good[1] ? "green" : "orange";
}

function LengthBar({
  label,
  length,
  max,
  color,
}: {
  label: string;
  length: number;
  max: number;
  color: Band;
}) {
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-xs text-muted-foreground">
        <span>{label}</span>
        <span>{length} characters</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className={`h-full rounded-full ${BAR_CLASSES[color]}`}
          style={{ width: `${Math.min(100, (length / max) * 100)}%` }}
        />
      </div>
    </div>
  );
}

/** How the article may look in Google results, on desktop or mobile, as the SEO fields are typed. */
export function GooglePreview({
  title,
  metaDescription,
  slug,
  domain,
  markdown,
  noindex,
}: {
  title: string;
  metaDescription: string;
  slug: string;
  domain: string | null;
  markdown: string;
  noindex: boolean;
}) {
  const [device, setDevice] = useState<Device>("desktop");
  const host = domain ?? "example.com";
  const description = metaDescription || firstParagraph(markdown);
  const titleTooWide = (titleWidth(title) ?? 0) > TITLE_MAX_PX;

  return (
    <section className="space-y-3 rounded-lg border p-4 text-sm">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-medium">Google preview</h3>
        <ToggleGroup
          size="sm"
          spacing={0.5}
          value={[device]}
          onValueChange={(next) => {
            // A press on the active item empties the group. Keep one device on.
            if (next[0] === "desktop" || next[0] === "mobile")
              setDevice(next[0]);
          }}
          className="rounded-lg bg-muted p-0.5 ring-1 ring-border ring-inset"
        >
          {(["desktop", "mobile"] as const).map((d) => (
            <ToggleGroupItem
              key={d}
              value={d}
              className="h-6 text-muted-foreground capitalize aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm"
            >
              {d}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      <div
        className={`rounded-md border bg-white p-3 font-[Arial,sans-serif] text-[#202124] ${device === "mobile" ? "mx-auto max-w-[360px]" : ""}`}
      >
        <div className="flex items-center gap-2">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[#f1f3f4] text-xs font-bold text-[#5f6368] uppercase">
            {host.charAt(0)}
          </span>
          <div className="min-w-0 leading-tight">
            <div className="truncate text-[14px]">{host}</div>
            <div className="truncate text-[12px] text-[#4d5156]">
              https://{host}
              {slug && ` › ${slug}`}
            </div>
          </div>
        </div>
        <div
          className={`mt-1.5 text-[#1a0dab] ${device === "mobile" ? "text-[18px] leading-snug" : "text-[20px] leading-[1.3]"}`}
        >
          {device === "desktop" ? cutTitle(title) : title}
        </div>
        <div
          className={`mt-1 text-[14px] leading-[1.58] ${metaDescription ? "text-[#4d5156]" : "text-[#70757a] italic"}`}
        >
          {cutText(description, DESCRIPTION_MAX[device]) ||
            "Add a meta description or an opening paragraph."}
        </div>
      </div>

      {noindex && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          This article is set to noindex: Google won't show it in results.
        </p>
      )}
      {!metaDescription && description && (
        <p className="text-xs text-muted-foreground">
          No meta description, so Google will likely show text from the article
          instead.
        </p>
      )}
      <LengthBar
        label="SEO title"
        length={title.length}
        max={60}
        color={band(title.length, [30, 60], 70)}
      />
      {titleTooWide && (
        <p className="text-xs text-muted-foreground">
          Google cuts titles wider than about 600 px on desktop.
        </p>
      )}
      <LengthBar
        label="Meta description"
        length={metaDescription.length}
        max={156}
        color={band(metaDescription.length, [120, 156], 200)}
      />
    </section>
  );
}
