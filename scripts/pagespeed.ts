// Tests a sample of live pages with PageSpeed Insights (mobile) into .seo-geo/pagespeed.json,
// which the audit reads (npm run audit -- --pagespeed .seo-geo/pagespeed.json). It tests the live
// site: the hubs and one page per template (seo-geo.config.json), chosen from the sitemap. Usage:
//   npx tsx scripts/pagespeed.ts [--config seo-geo.config.json] [--dist DIR] [--out FILE]
// --dist reads the sitemap from a build folder instead of the live site.
// Needs PAGESPEED_API_KEY (free, Google Cloud): without a key the API's shared daily quota is
// used up by others, so the script skips (exit 0) and the audit's PageSpeed checks stay unknown.
// A page that fails is kept with its error; the file is written if any page passed.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import type { PageSpeedFile, PageSpeedPage } from "../src/schemas.ts";
import { pageSpeedFileSchema } from "../src/schemas.ts";
import { getJson, paced } from "../src/http.ts";
import { pageSpeedRequestUrl, parsePageSpeed, pickPageSpeedPaths } from "../src/pagespeed-api.ts";
import { loadConfig, sitemapPaths } from "../src/sources.ts";

const { values } = parseArgs({
  options: {
    config: { type: "string", default: "seo-geo.config.json" },
    dist: { type: "string" },
    out: { type: "string", default: ".seo-geo/pagespeed.json" },
  },
});
const OUT = values.out!;
const config = loadConfig(values.config!);
const SITE_URL = config.siteUrl;
const key = process.env.PAGESPEED_API_KEY?.trim() || undefined;
/** Never print the key, even inside an error message. */
const redact = (s: string) => (key ? s.replaceAll(key, "***") : s);

if (!key) {
  console.log("PageSpeed: PAGESPEED_API_KEY is not set, skipped.");
  process.exit(0);
}
if (values.dist && !existsSync(values.dist)) throw new Error(`${values.dist}/ not found.`);
const paths = pickPageSpeedPaths(
  await sitemapPaths(config, values.dist),
  config.hubs,
  config.templates,
);
if (paths.length === 0) throw new Error("No pages to test: the sitemap is missing or empty.");
console.log(`PageSpeed: testing ${paths.length} pages on mobile.`);

// A Lighthouse run takes 10 to 40 seconds on Google's side: three at a time.
const pages: PageSpeedPage[] = await paced(
  paths,
  async (path) => {
    const url = new URL(path, SITE_URL).href;
    try {
      const raw = await getJson(pageSpeedRequestUrl(url, key), {
        timeoutMs: 120_000,
        retries: 1,
        rateLimitRetries: 1,
      });
      const page = parsePageSpeed(raw, path);
      console.log(`  ${path}: performance ${page.lab?.performance ?? "n/a"}`);
      return page;
    } catch (err) {
      const error = redact((err as Error).message);
      console.log(`  ${path}: failed (${error})`);
      return { path, error, lab: null, field: null };
    }
  },
  { perSecond: 1, concurrency: 3 },
);

const failures = pages.filter((p) => p.error).map((p) => `${p.path}: ${p.error}`);
const ok = pages.length - failures.length;
if (ok > 0) {
  const file: PageSpeedFile = pageSpeedFileSchema.parse({
    fetchedAt: new Date().toISOString(),
    strategy: "mobile",
    pages,
  });
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(file, null, 2) + "\n");
  console.log(`Written to ${OUT}`);
}
console.log(`PageSpeed: ok ${ok}, failed ${failures.length}`);
for (const f of failures) console.log(`  - ${f}`);
if (ok === 0) process.exit(1);
