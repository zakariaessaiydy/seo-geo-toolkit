// Sitemaps and IndexNow. Pure: read <loc> entries, tell an index from a URL list, choose which
// URLs to send to IndexNow and build its request. No network, no clock.

/** IndexNow accepts at most 10,000 URLs per request. */
export const MAX_URLS_PER_REQUEST = 10_000;
export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";

/** Where sitemaps usually live, tried in order when robots.txt names none. */
export const SITEMAP_GUESSES = [
  "/sitemap.xml",
  "/sitemap-index.xml",
  "/sitemap_index.xml",
  "/wp-sitemap.xml",
];

/** A sitemap index lists other sitemaps; a URL set lists pages. */
export function isSitemapIndex(xml: string): boolean {
  return /<sitemapindex[\s>]/.test(xml);
}

/** Every <loc> in a sitemap or sitemap index, unescaped, in order. */
export function sitemapLocs(xml: string): string[] {
  return [...xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?([^<\]]*)(?:\]\]>)?\s*<\/loc>/g)].map((m) =>
    m[1]!.trim().replaceAll("&amp;", "&"),
  );
}

/** Same site: same host, ignoring a leading "www.". */
export function sameSite(url: string, siteUrl: string): boolean {
  if (!URL.canParse(url)) return false;
  const bare = (h: string) => h.replace(/^www\./, "");
  return bare(new URL(url).host) === bare(new URL(siteUrl).host);
}

/**
 * The page URLs of a sitemap (not an index), on the site's host. URLs of another host are returned
 * apart, so the caller can report them instead of dropping them silently.
 */
export function parseSitemapUrls(
  xml: string,
  siteUrl: string,
): { urls: string[]; offSite: string[] } {
  const urls: string[] = [];
  const offSite: string[] = [];
  for (const loc of sitemapLocs(xml)) (sameSite(loc, siteUrl) ? urls : offSite).push(loc);
  return { urls, offSite };
}

/** A URL's path without a trailing slash ("/" stays "/"). */
export function normalPath(urlOrPath: string): string {
  const path = URL.canParse(urlOrPath) ? new URL(urlOrPath).pathname : urlOrPath.split(/[?#]/)[0]!;
  return path.replace(/\/+$/, "") || "/";
}

export interface Selection {
  urls: string[];
  reason: "weekly" | "no-previous" | "new";
}

/**
 * Which URLs to send. Mondays (UTC): all of them, so changed pages get recrawled weekly.
 * No previous sitemap (first run or download failed): all of them. Otherwise only new URLs.
 */
export function selectUrls(current: string[], previous: string[] | null, date: Date): Selection {
  const all = [...new Set(current)];
  if (date.getUTCDay() === 1) return { urls: all, reason: "weekly" };
  if (previous === null) return { urls: all, reason: "no-previous" };
  const before = new Set(previous);
  return { urls: all.filter((u) => !before.has(u)), reason: "new" };
}

export interface IndexNowBody {
  host: string;
  key: string;
  keyLocation: string;
  urlList: string[];
}

/** Request bodies, split into chunks of at most MAX_URLS_PER_REQUEST URLs. */
export function buildBodies(urls: string[], siteUrl: string, key: string): IndexNowBody[] {
  const host = new URL(siteUrl).host;
  const keyLocation = new URL(`/${key}.txt`, siteUrl).href;
  const bodies: IndexNowBody[] = [];
  for (let i = 0; i < urls.length; i += MAX_URLS_PER_REQUEST)
    bodies.push({ host, key, keyLocation, urlList: urls.slice(i, i + MAX_URLS_PER_REQUEST) });
  return bodies;
}

/** What an IndexNow status code means (https://www.indexnow.org/documentation). */
export function describeStatus(status: number): { ok: boolean; message: string } {
  switch (status) {
    case 200:
      return { ok: true, message: "200 OK: URLs submitted" };
    case 202:
      return { ok: true, message: "202 Accepted: URLs received, key check pending" };
    case 400:
      return { ok: false, message: "400 Bad request: invalid format" };
    case 403:
      return { ok: false, message: "403 Forbidden: key not valid (is the key file live?)" };
    case 422:
      return { ok: false, message: "422 Unprocessable: URLs not on this host or key mismatch" };
    case 429:
      return { ok: false, message: "429 Too many requests: slow down" };
    default:
      return { ok: false, message: `${status}: unexpected response` };
  }
}

/** Up to `count` items spread evenly over a list, `first` always included and listed first. */
export function spread<T>(items: readonly T[], count: number, first: readonly T[] = []): T[] {
  const head = [...new Set(first)].filter((f) => items.includes(f));
  const rest = items.filter((i) => !head.includes(i));
  const n = Math.max(0, Math.min(count - head.length, rest.length));
  const step = n > 0 ? rest.length / n : 0;
  return [...head, ...Array.from({ length: n }, (_, i) => rest[Math.floor(i * step)]!)];
}
