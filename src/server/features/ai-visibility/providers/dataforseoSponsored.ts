import { z } from "zod";
import { getDomain, parse } from "tldts";
import { safeHttpUrl } from "@/shared/safe-url";
import { AI_AD_ENGINES, type AiEngine } from "@/shared/ai-visibility";

const MAX_PLACEMENTS = 50;

const text = z.string().max(10_000).nullish();
const resultSchema = z.object({
  items: z.array(z.unknown()).max(500).nullish(),
});
const typeSchema = z.object({ type: z.string() });
const paidSchema = z.object({ title: text, url: text, domain: text });
const shoppingSchema = z.object({
  items: z
    .array(z.object({ title: text, url: text, source: text }))
    .max(500)
    .nullish(),
});
const overviewSchema = z.object({
  items: z
    .array(
      z.object({
        type: z.string().nullish(),
        items: z
          .array(z.object({ title: text, seller: text, url: text }))
          .max(500)
          .nullish(),
      }),
    )
    .max(500)
    .nullish(),
});

/** `sponsored_answer` is for engines that label sponsored text in an answer; none emits it yet. */
export interface SponsoredPlacement {
  advertiserDomain: string;
  advertiserName: string | null;
  title: string | null;
  url: string | null;
  kind: "text_ad" | "shopping" | "sponsored_answer";
  position: number;
}

type Candidate = Omit<SponsoredPlacement, "position">;

// Postgres rejects NUL in text.
const clean = (value: string | null | undefined) =>
  value ? value.replaceAll("\0", "") : null;

/**
 * Pull the ads out of one Google result: organic `paid` items and shopping
 * items (also inside an AI Overview or AI Mode answer). Null means the engine
 * has no ad data ("not collected") or the result was unreadable; an empty
 * list means Google was checked and showed no ads.
 */
export function parseSponsored(
  raw: unknown,
  engine: AiEngine,
): { placements: SponsoredPlacement[] } | null {
  if (!(AI_AD_ENGINES as readonly AiEngine[]).includes(engine)) return null;
  if (raw === null) return { placements: [] };
  const parsed = resultSchema.safeParse(raw);
  if (!parsed.success) return null;

  const placements: SponsoredPlacement[] = [];
  const add = (
    kind: Candidate["kind"],
    advertiserName: string | null | undefined,
    title: string | null | undefined,
    url: string | null | undefined,
    fallbackDomain?: string | null,
  ) => {
    if (placements.length >= MAX_PLACEMENTS) return;
    const safeUrl = safeHttpUrl(url);
    const host = safeUrl ? new URL(safeUrl).hostname : null;
    const advertiserDomain =
      (host && getDomain(host)) ||
      (fallbackDomain ? getDomain(fallbackDomain) : null);
    // Google Shopping redirect pages are not advertisers.
    if (
      !advertiserDomain ||
      parse(advertiserDomain).domainWithoutSuffix === "google"
    )
      return;
    placements.push({
      advertiserDomain,
      advertiserName: clean(advertiserName),
      title: clean(title),
      url: safeUrl ? clean(safeUrl) : null,
      kind,
      position: placements.length + 1,
    });
  };

  for (const item of parsed.data.items ?? []) {
    const type = typeSchema.safeParse(item);
    if (!type.success) continue;
    if (type.data.type === "paid") {
      const paid = paidSchema.safeParse(item);
      if (paid.success) {
        const { title, url, domain } = paid.data;
        add("text_ad", null, title, url, domain);
      }
    } else if (type.data.type === "shopping") {
      const shopping = shoppingSchema.safeParse(item);
      for (const card of shopping.data?.items ?? [])
        add("shopping", card.source, card.title, card.url);
    } else if (type.data.type === "ai_overview") {
      const overview = overviewSchema.safeParse(item);
      for (const element of overview.data?.items ?? []) {
        if (element.type !== "ai_overview_shopping") continue;
        for (const card of element.items ?? [])
          add("shopping", card.seller, card.title, card.url);
      }
    }
  }
  return { placements };
}
