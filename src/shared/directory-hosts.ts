/** Sites whose pages list or review companies and products. */
const DIRECTORY_HOSTS = [
  // Software and product reviews
  "g2.com",
  "capterra.com",
  "capterra.pl",
  "getapp.com",
  "softwareadvice.com",
  "trustradius.com",
  "sourceforge.net",
  "saasworthy.com",
  "producthunt.com",
  "alternativeto.net",
  "slant.co",
  "omr.com",
  "appvizer.com",
  "appvizer.fr",
  // Agencies and service providers
  "clutch.co",
  "goodfirms.co",
  "sortlist.com",
  "designrush.com",
  "themanifest.com",
  "wlw.de",
  "europages.com",
  // Companies, local businesses and customer reviews
  "trustpilot.com",
  "crunchbase.com",
  "yelp.com",
  "yellowpages.com",
  "bbb.org",
  "tripadvisor.com",
  "tripadvisor.pl",
  "gelbeseiten.de",
  "pagesjaunes.fr",
  "paginasamarillas.es",
  "paginegialle.it",
  // Polish
  "panoramafirm.pl",
  "pkt.pl",
  "oferteo.pl",
  "gowork.pl",
  "firmy.net",
  "aleo.com",
  "fixly.pl",
  "znanylekarz.pl",
  "ceneo.pl",
  "opineo.pl",
];

/** Social, video, encyclopedia and forum sites, and Google itself. */
const NON_LISTING_HOSTS = [
  "facebook.com",
  "instagram.com",
  "threads.net",
  "threads.com",
  "linkedin.com",
  "x.com",
  "twitter.com",
  "bsky.app",
  "tiktok.com",
  "pinterest.com",
  "youtube.com",
  "youtu.be",
  "vimeo.com",
  "dailymotion.com",
  "twitch.tv",
  "wikipedia.org",
  "wikidata.org",
  "wikimedia.org",
  "britannica.com",
  "reddit.com",
  "quora.com",
  "stackoverflow.com",
  "stackexchange.com",
  "news.ycombinator.com",
  "wykop.pl",
  "google.com",
];

function matchesHost(host: string, hosts: string[]): boolean {
  const normalized = host.toLowerCase().replace(/^www\./, "");
  return hosts.some(
    (known) => normalized === known || normalized.endsWith(`.${known}`),
  );
}

export function isDirectoryHost(host: string): boolean {
  return matchesHost(host, DIRECTORY_HOSTS);
}

export function isNonListingHost(host: string): boolean {
  return matchesHost(host, NON_LISTING_HOSTS);
}
