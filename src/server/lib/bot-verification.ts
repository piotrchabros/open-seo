import { env } from "cloudflare:workers";
import { reverse } from "remeda";
import { z } from "zod";
import { AI_BOTS, type matchBot } from "@/shared/ai-bots";

type CatalogBot = NonNullable<ReturnType<typeof matchBot>>;

const DOH_ENDPOINT = "https://cloudflare-dns.com/dns-query";
const KV_TTL_SECONDS = 8 * 86_400;
const MAX_RDNS_LOOKUPS = 40;

const rangesSchema = z.object({
  prefixes: z.array(
    z.object({
      ipv4Prefix: z.string().optional(),
      ipv6Prefix: z.string().optional(),
    }),
  ),
});

const cidrsSchema = z.array(z.string());

const kvKey = (botId: string) => `bot-ip-ranges:${botId}`;

async function fetchCidrs(url: string): Promise<string[]> {
  const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${url}`);
  const body = rangesSchema.parse(await response.json());
  return body.prefixes.flatMap((p) => [
    ...(p.ipv4Prefix ? [p.ipv4Prefix] : []),
    ...(p.ipv6Prefix ? [p.ipv6Prefix] : []),
  ]);
}

async function storeCidrs(botId: string, cidrs: string[]): Promise<void> {
  await env.KV.put(kvKey(botId), JSON.stringify(cidrs), {
    expirationTtl: KV_TTL_SECONDS,
  });
}

/** @public Called by the daily growth job. */
export async function refreshBotIpRanges(): Promise<void> {
  const botsByUrl = new Map<string, string[]>();
  for (const bot of AI_BOTS) {
    if (bot.verification.kind !== "ip_ranges") continue;
    const ids = botsByUrl.get(bot.verification.url) ?? [];
    ids.push(bot.id);
    botsByUrl.set(bot.verification.url, ids);
  }

  const results = await Promise.allSettled(
    [...botsByUrl].map(async ([url, botIds]) => {
      const cidrs = await fetchCidrs(url);
      await Promise.all(botIds.map((id) => storeCidrs(id, cidrs)));
    }),
  );
  for (const result of results) {
    if (result.status === "rejected") {
      console.error("Bot IP range refresh failed", result.reason);
    }
  }
}

type ParsedIp = { version: 4 | 6; value: bigint };

function parseIpv4(text: string): bigint | null {
  const parts = text.split(".");
  if (parts.length !== 4) return null;
  let value = 0n;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = (value << 8n) | BigInt(octet);
  }
  return value;
}

function parseIpv6(text: string): bigint | null {
  const halves = text.split("::");
  if (halves.length > 2) return null;

  const toGroups = (side: string): number[] | null => {
    if (side === "") return [];
    const groups: number[] = [];
    const parts = side.split(":");
    for (const [i, part] of parts.entries()) {
      if (i === parts.length - 1 && part.includes(".")) {
        const v4 = parseIpv4(part);
        if (v4 === null) return null;
        groups.push(Number(v4 >> 16n), Number(v4 & 0xffffn));
      } else if (/^[0-9a-f]{1,4}$/i.test(part)) {
        groups.push(parseInt(part, 16));
      } else {
        return null;
      }
    }
    return groups;
  };

  const head = toGroups(halves[0]);
  const tail = halves.length === 2 ? toGroups(halves[1]) : [];
  if (!head || !tail) return null;

  let groups: number[];
  if (halves.length === 2) {
    const missing = 8 - head.length - tail.length;
    if (missing < 1) return null;
    groups = [...head, ...Array<number>(missing).fill(0), ...tail];
  } else {
    groups = head;
  }
  if (groups.length !== 8) return null;
  return groups.reduce((acc, g) => (acc << 16n) | BigInt(g), 0n);
}

/** IPv4-mapped IPv6 (::ffff:a.b.c.d) is normalised to IPv4. */
function parseIp(text: string): ParsedIp | null {
  const v4 = parseIpv4(text);
  if (v4 !== null) return { version: 4, value: v4 };
  const v6 = parseIpv6(text);
  if (v6 === null) return null;
  if (v6 >> 32n === 0xffffn) return { version: 4, value: v6 & 0xffffffffn };
  return { version: 6, value: v6 };
}

function ipInCidr(ip: ParsedIp, cidr: string): boolean {
  const [addr, lengthText] = cidr.split("/");
  const range = parseIp(addr);
  if (!range || range.version !== ip.version) return false;
  const bits = ip.version === 4 ? 32 : 128;
  let length = lengthText === undefined ? bits : Number(lengthText);
  if (!Number.isInteger(length) || length < 0) return false;
  // A mapped IPv6 prefix (/96+) is a v4 prefix with the 96 mapped bits removed.
  if (ip.version === 4 && addr.includes(":")) length -= 96;
  if (length < 0 || length > bits) return false;
  const shift = BigInt(bits - length);
  return ip.value >> shift === range.value >> shift;
}

function reverseDnsName(ip: ParsedIp): string {
  if (ip.version === 4) {
    return `${[0n, 8n, 16n, 24n]
      .map((s) => (ip.value >> s) & 0xffn)
      .join(".")}.in-addr.arpa`;
  }
  const nibbles = ip.value.toString(16).padStart(32, "0");
  return `${reverse(nibbles.split("")).join(".")}.ip6.arpa`;
}

type DohResponse = {
  Status?: number;
  Answer?: { type?: number; data?: string }[];
};

async function dohAnswers(
  name: string,
  type: "PTR" | "A" | "AAAA",
): Promise<string[]> {
  const response = await fetch(
    `${DOH_ENDPOINT}?name=${encodeURIComponent(name)}&type=${type}`,
    {
      headers: { Accept: "application/dns-json" },
      signal: AbortSignal.timeout(2_500),
    },
  );
  if (!response.ok) return [];
  const body: DohResponse = await response.json();
  if (body.Status !== 0 || !Array.isArray(body.Answer)) return [];
  const expectedType = { PTR: 12, A: 1, AAAA: 28 }[type];
  return body.Answer.flatMap((answer) =>
    answer.type === expectedType && typeof answer.data === "string"
      ? [answer.data]
      : [],
  );
}

async function verifyRdns(
  suffixes: readonly string[],
  ip: ParsedIp,
): Promise<boolean> {
  const hostnames = (await dohAnswers(reverseDnsName(ip), "PTR")).map((h) =>
    h.toLowerCase().replace(/\.$/, ""),
  );
  for (const hostname of hostnames) {
    if (!suffixes.some((s) => hostname === s || hostname.endsWith(`.${s}`))) {
      continue;
    }
    // Forward-confirm: the PTR hostname must resolve back to the same IP.
    const [v4, v6] = await Promise.all([
      dohAnswers(hostname, "A"),
      dohAnswers(hostname, "AAAA"),
    ]);
    const matches = [...v4, ...v6].some((address) => {
      const parsed = parseIp(address);
      return parsed?.version === ip.version && parsed.value === ip.value;
    });
    if (matches) return true;
  }
  return false;
}

/**
 * Returns a verifier that memoises per bot and per (bot, ip), so one ingest
 * batch pays for each lookup once. Any failure verifies as false.
 *
 * @public Called by the traffic ingest.
 */
export function createBotVerifier(): (
  bot: CatalogBot,
  ip: string,
) => Promise<boolean> {
  const cidrsByBot = new Map<string, Promise<string[]>>();
  const verdicts = new Map<string, Promise<boolean>>();
  let rdnsLookups = 0;

  function loadCidrs(bot: CatalogBot, url: string): Promise<string[]> {
    let cidrs = cidrsByBot.get(bot.id);
    if (!cidrs) {
      cidrs = (async () => {
        const cached = cidrsSchema.safeParse(
          await env.KV.get(kvKey(bot.id), "json"),
        );
        if (cached.success) return cached.data;
        const fetched = await fetchCidrs(url);
        await storeCidrs(bot.id, fetched);
        return fetched;
      })();
      cidrsByBot.set(bot.id, cidrs);
    }
    return cidrs;
  }

  async function verify(bot: CatalogBot, ip: string): Promise<boolean> {
    const parsed = parseIp(ip);
    if (!parsed) return false;
    const { verification } = bot;
    if (verification.kind === "ip_ranges") {
      const cidrs = await loadCidrs(bot, verification.url);
      return cidrs.some((cidr) => ipInCidr(parsed, cidr));
    }
    if (verification.kind === "rdns") {
      if (rdnsLookups >= MAX_RDNS_LOOKUPS) return false;
      rdnsLookups += 1;
      return verifyRdns(verification.suffixes, parsed);
    }
    // web_bot_auth needs signature headers the ingest formats don't carry, and
    // "none" bots have nothing to verify against.
    return false;
  }

  return (bot, ip) => {
    const key = `${bot.id}|${ip}`;
    let verdict = verdicts.get(key);
    if (!verdict) {
      verdict = verify(bot, ip).catch(() => false);
      verdicts.set(key, verdict);
    }
    return verdict;
  };
}
