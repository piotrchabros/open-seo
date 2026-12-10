/**
 * Finding rows for internal linking, cannibalization and the backlink
 * profile. Fixed thresholds, so two reads of one audit give the same rows.
 */
import type { WebsiteAuditFindings } from "@/types/schemas/websiteAudit";
import type { WebsiteAuditArchitecture } from "@/types/schemas/websiteAuditArchitecture";
import type { WebsiteAuditVisibility } from "@/types/schemas/websiteAuditVisibility";
import { links, pages, plural, row } from "./websiteAuditFindingLabels";

type Row = WebsiteAuditFindings["rows"][number];

// A site with under half the competitors' average referring domains is behind.
const COMPETITOR_GAP = 0.5;
// DataForSEO's spam score from which linking sites look manipulative.
const SPAM_SCORE_HIGH = 30;

const domains = (n: number) => `${n} ${plural(n, "domena", "domeny", "domen")}`;

export function linkingRows(
  architecture: WebsiteAuditArchitecture | null,
): Row[] {
  const rows: Row[] = [];
  const linking = architecture?.internalLinking;
  if (linking?.counted) {
    if (linking.weakImportantCount > 0)
      rows.push(
        row(
          "medium",
          "Linkowanie",
          "Strony z ruchem z Google mają najwyżej 2 linki wewnętrzne",
          linking.weakImportantCount,
          pages(linking.weakImportantCount),
        ),
      );
    if (linking.fewLinksCount > 0)
      rows.push(
        row(
          "low",
          "Linkowanie",
          "Strony z najwyżej 2 linkami wewnętrznymi",
          linking.fewLinksCount,
          pages(linking.fewLinksCount),
        ),
      );
  }
  const cannibalization = architecture?.cannibalization;
  if (cannibalization && cannibalization.count > 0)
    rows.push(
      row(
        "medium",
        "Treść",
        "Kanibalizacja: kilka stron walczy o tę samą frazę",
        cannibalization.count,
        `${cannibalization.count} ${plural(cannibalization.count, "grupa", "grupy", "grup")} (${pages(cannibalization.pages)})`,
      ),
    );
  return rows;
}

export function backlinkRows(visibility: WebsiteAuditVisibility | null): Row[] {
  const organic = visibility?.organic;
  const profile = organic?.backlinks;
  if (!profile) return [];
  const rows: Row[] = [];
  const own = profile.referringDomains;
  if (own === 0)
    rows.push(
      row("high", "Profil linków", "Brak linków z innych stron", 1, "0 domen"),
    );
  const compared = (organic?.competitors ?? []).flatMap((competitor) =>
    competitor.backlinks?.referringDomains != null
      ? [competitor.backlinks.referringDomains]
      : [],
  );
  if (own !== null && own > 0 && compared.length > 0) {
    const average = Math.round(
      compared.reduce((sum, value) => sum + value, 0) / compared.length,
    );
    if (own < average * COMPETITOR_GAP) {
      const ahead = compared.filter((value) => value > own).length;
      rows.push(
        row(
          "medium",
          "Profil linków",
          "Mniej domen odsyłających niż u konkurencji",
          ahead,
          `${domains(own)} wobec średnio ${average} u ${compared.length} ${plural(compared.length, "konkurenta", "konkurentów", "konkurentów")}`,
        ),
      );
    }
  }
  const year = profile.year;
  if (
    year?.newReferringDomains != null &&
    year.lostReferringDomains != null &&
    year.lostReferringDomains > year.newReferringDomains
  ) {
    const net = year.lostReferringDomains - year.newReferringDomains;
    rows.push(
      row(
        "low",
        "Profil linków",
        "Ubywa domen odsyłających",
        net,
        `${domains(net)} mniej w ciągu roku`,
      ),
    );
  }
  if (profile.spamScore !== null && profile.spamScore >= SPAM_SCORE_HIGH)
    rows.push(
      row(
        "medium",
        "Profil linków",
        "Linki z witryn o podejrzanej jakości",
        1,
        `spam score ${profile.spamScore}/100`,
      ),
    );
  if (profile.brokenBacklinks !== null && profile.brokenBacklinks > 0)
    rows.push(
      row(
        "low",
        "Profil linków",
        "Linki z innych stron do nieistniejących adresów",
        profile.brokenBacklinks,
        links(profile.brokenBacklinks),
      ),
    );
  return rows;
}
