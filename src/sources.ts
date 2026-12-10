// Where the audit's input comes from: a build folder on disk (static sites: Astro, Next.js export,
// Hugo, Eleventy...) or the live site over HTTP (any site: WordPress, Shopify, Webflow...).
// Both return the same SiteInput, so every check works the same way. fetch is passed in for tests.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { analyzePage, buildExists, pagePath, parseRedirects, parseRobots } from "./audit.ts";
import type { PageFacts, SiteInput } from "./audit.ts";
import { paced, sleep, type Sleep } from "./http.ts";
import { parseDataFile, siteConfigSchema, type SiteConfig } from "./schemas.ts";
import {
  isSitemapIndex,
  normalPath,
  parseSitemapUrls,
  sameSite,
  SITEMAP_GUESSES,
  sitemapLocs,
  spread,
} from "./sitemap.ts";

export const USER_AGENT =
  "seo-geo-toolkit/1.0 (+https://github.com/zakariaessaiydy/seo-geo-toolkit)";

/** The site's settings, validated. Errors name the file and the field. */
export function loadConfig(file: string): SiteConfig {
  if (!existsSync(file))
    throw new Error(`${file} not found: copy seo-geo.config.example.json and fill it in.`);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    throw new Error(`${file}: not valid JSON - ${(err as Error).message}`);
  }
  return parseDataFile(siteConfigSchema, raw, file);
}

type SiteBase = Omit<SiteInput, "pageSpeed" | "searchConsole">;

/** What reading the site found besides the pages, for the report's header. */
export interface SourceNotes {
  mode: "build" | "live";
  notes: string[];
}

// ---------- Build folder ----------

function listFiles(dir: string, root = dir): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    return e.isDirectory() ? listFiles(full, root) : [relative(root, full).replaceAll("\\", "/")];
  });
}

const readOptional = (file: string) => (existsSync(file) ? readFileSync(file, "utf8") : null);

/** The sitemap URLs of a build folder: every sitemap*.xml at its root that lists pages. */
export function buildSitemapUrls(dir: string, config: SiteConfig, notes: string[] = []) {
  const files = readdirSync(dir).filter((f) => /^sitemap.*\.xml$/i.test(f));
  if (files.length === 0) return null;
  const urls: string[] = [];
  for (const f of files) {
    const xml = readFileSync(join(dir, f), "utf8");
    if (isSitemapIndex(xml)) continue;
    const found = parseSitemapUrls(xml, config.siteUrl);
    urls.push(...found.urls);
    if (found.offSite.length)
      notes.push(`${f}: ${found.offSite.length} URLs on another host, e.g. ${found.offSite[0]}`);
  }
  return urls;
}

/** Reads a build folder: every HTML page, robots.txt, llms.txt, the sitemaps and _redirects. */
export function readBuild(dir: string, config: SiteConfig): { input: SiteBase } & SourceNotes {
  if (!existsSync(join(dir, "index.html")))
    throw new Error(
      `${dir}/index.html not found: build the site first, or audit it live with --url.`,
    );
  const notes: string[] = [];
  const files = listFiles(dir);
  const assets = new Set(config.assetFolders);
  const pages: PageFacts[] = files
    .filter((f) => f.endsWith(".html") && !assets.has(f.split("/")[0]!))
    .map((f) => analyzePage(pagePath(f), readFileSync(join(dir, f), "utf8"), config.siteUrl));
  return {
    mode: "build",
    notes,
    input: {
      siteUrl: config.siteUrl,
      pages,
      exists: buildExists(
        new Set(files),
        parseRedirects(readOptional(join(dir, "_redirects")) ?? ""),
      ),
      robotsTxt: readOptional(join(dir, "robots.txt")),
      llmsTxt: readOptional(join(dir, "llms.txt")),
      sitemapUrls: buildSitemapUrls(dir, config, notes),
      config,
    },
  };
}

// ---------- Live site ----------

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

interface Got {
  status: number;
  /** The URL after redirects. */
  url: string;
  contentType: string;
  robotsHeader: string;
  text: string;
}

async function get(doFetch: Fetch, url: string, method = "GET"): Promise<Got | null> {
  try {
    const res = await doFetch(url, {
      method,
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xml,text/plain,*/*" },
      redirect: "follow",
      signal: AbortSignal.timeout(20_000),
    });
    return {
      status: res.status,
      url: res.url || url,
      contentType: res.headers.get("content-type") ?? "",
      robotsHeader: res.headers.get("x-robots-tag") ?? "",
      text: method === "HEAD" ? "" : await res.text(),
    };
  } catch {
    return null;
  }
}

const looksLikeHtml = (text: string) => /^\s*(<!doctype html|<html)/i.test(text);

/** A text file such as robots.txt or llms.txt: null when missing (or an HTML fallback page). */
async function textFile(doFetch: Fetch, url: string): Promise<string | null | undefined> {
  const got = await get(doFetch, url);
  if (!got) return undefined;
  if (got.status === 404 || got.status === 410) return null;
  if (got.status !== 200 || looksLikeHtml(got.text)) return null;
  return got.text;
}

/** Every page URL of the live sitemaps, following sitemap indexes (at most 500 sitemap files). */
export async function liveSitemapUrls(
  config: SiteConfig,
  robotsTxt: string | null | undefined,
  doFetch: Fetch = fetch,
  notes: string[] = [],
): Promise<string[] | null> {
  const declared = robotsTxt ? parseRobots(robotsTxt).sitemaps : [];
  let queue = declared.length ? declared : [];
  if (queue.length === 0) {
    for (const guess of SITEMAP_GUESSES) {
      const url = new URL(guess, config.siteUrl).href;
      const got = await get(doFetch, url);
      if (got?.status === 200 && /<(urlset|sitemapindex)[\s>]/.test(got.text)) {
        queue = [url];
        notes.push(`Sitemap found at ${guess} (robots.txt names none: add a Sitemap: line).`);
        break;
      }
    }
  }
  if (queue.length === 0) return null;
  const urls: string[] = [];
  const seen = new Set<string>();
  while (queue.length && seen.size < 500) {
    const url = queue.shift()!;
    if (seen.has(url)) continue;
    seen.add(url);
    if (url.endsWith(".gz")) {
      notes.push(`${url}: compressed sitemaps are not read.`);
      continue;
    }
    const got = await get(doFetch, url);
    if (!got || got.status !== 200) {
      notes.push(`${url}: ${got ? `HTTP ${got.status}` : "could not be fetched"}.`);
      continue;
    }
    if (isSitemapIndex(got.text)) queue.push(...sitemapLocs(got.text));
    else {
      const found = parseSitemapUrls(got.text, config.siteUrl);
      urls.push(...found.urls);
      if (found.offSite.length)
        notes.push(
          `${url}: ${found.offSite.length} URLs on another host, e.g. ${found.offSite[0]}`,
        );
    }
  }
  return urls;
}

export interface CrawlOptions {
  fetch?: Fetch;
  sleep?: Sleep;
  /** Requests started per second; keep it low on shared hosting. */
  perSecond?: number;
  log?: (line: string) => void;
}

/**
 * Reads the live site: robots.txt, llms.txt, the sitemaps, a sample of pages spread over the
 * sitemap (the hubs always), then checks the internal links those pages make. Polite: a few
 * requests a second, one User-Agent that names the tool.
 */
export async function crawlLive(
  config: SiteConfig,
  opts: CrawlOptions = {},
): Promise<{ input: SiteBase } & SourceNotes> {
  const doFetch = opts.fetch ?? fetch;
  const wait = opts.sleep ?? sleep;
  const log = opts.log ?? (() => {});
  const pace = { perSecond: opts.perSecond ?? 4, concurrency: 2 };
  const notes: string[] = [];
  const at = (path: string) => new URL(path, config.siteUrl).href;

  const robotsTxt = await textFile(doFetch, at("/robots.txt"));
  if (robotsTxt === undefined) notes.push("robots.txt could not be fetched.");
  const llmsTxt = (await textFile(doFetch, at("/llms.txt"))) ?? null;
  const sitemapUrls = await liveSitemapUrls(config, robotsTxt, doFetch, notes);

  // Fetch each page at the URL the sitemap gives (with or without its trailing slash).
  const original = new Map<string, string>();
  for (const u of sitemapUrls ?? [])
    if (!original.has(normalPath(u))) original.set(normalPath(u), u);
  const sitemapPaths = [...original.keys()].sort();
  const candidates = [...new Set(["/", ...config.hubs.map(normalPath), ...sitemapPaths])];
  const sample = spread(candidates, config.maxPages, ["/", ...config.hubs.map(normalPath)]);
  log(`Live: ${sitemapPaths.length} URLs in the sitemap, fetching ${sample.length} pages.`);

  /** path -> answers (true), missing (false); absent: not checked. */
  const known = new Map<string, boolean>();
  const pages: PageFacts[] = [];
  await paced(
    sample,
    async (path) => {
      const got = await get(doFetch, original.get(path) ?? at(path));
      if (!got) {
        notes.push(`${path}: could not be fetched.`);
        return;
      }
      known.set(path, got.status < 400);
      if (got.status >= 400 || !/html/i.test(got.contentType)) return;
      // A URL that redirects elsewhere is not a page of its own: the target is audited instead.
      if (sameSite(got.url, config.siteUrl) && normalPath(got.url) !== path) {
        known.set(normalPath(got.url), true);
        return;
      }
      const facts = analyzePage(path, got.text, config.siteUrl);
      if (/noindex/i.test(got.robotsHeader)) facts.noindex = true;
      pages.push(facts);
    },
    pace,
    wait,
  );

  // Internal links the sample makes to pages it did not fetch, most linked first, plus the About
  // and privacy pages.
  const counts = new Map<string, number>();
  for (const p of pages)
    for (const l of new Set(p.internalLinks.map(normalPath)))
      if (!known.has(l)) counts.set(l, (counts.get(l) ?? 0) + 1);
  const toProbe = [
    ...new Set([
      ...[config.aboutPath, config.privacyPath].map(normalPath).filter((p) => !known.has(p)),
      ...[...counts.entries()].sort((a, b) => b[1] - a[1]).map(([l]) => l),
    ]),
  ].slice(0, config.maxLinkChecks + 2);
  if (counts.size > config.maxLinkChecks)
    notes.push(
      `${counts.size} linked pages were not fetched; the ${config.maxLinkChecks} most linked were checked (maxLinkChecks).`,
    );
  log(`Live: checking ${toProbe.length} linked pages.`);
  await paced(
    toProbe,
    async (path) => {
      let got = await get(doFetch, at(path), "HEAD");
      if (got && (got.status === 405 || got.status === 501)) got = await get(doFetch, at(path));
      if (got) known.set(path, got.status < 400);
    },
    pace,
    wait,
  );

  return {
    mode: "live",
    notes,
    input: {
      siteUrl: config.siteUrl,
      pages,
      exists: (path) => known.get(normalPath(path)),
      robotsTxt: robotsTxt ?? null,
      llmsTxt,
      sitemapUrls,
      config,
    },
  };
}

/** The sitemap's URLs as written, from a build folder when given, else from the live site. */
export async function sitemapUrls(config: SiteConfig, dist?: string): Promise<string[]> {
  const urls = dist
    ? buildSitemapUrls(dist, config)
    : await liveSitemapUrls(
        config,
        await textFile(fetch, new URL("/robots.txt", config.siteUrl).href),
      );
  return [...new Set(urls ?? [])];
}

/** The sitemap's paths without trailing slashes, sorted. */
export async function sitemapPaths(config: SiteConfig, dist?: string): Promise<string[]> {
  return [...new Set((await sitemapUrls(config, dist)).map(normalPath))].sort();
}
