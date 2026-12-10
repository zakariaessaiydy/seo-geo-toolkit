// Reads Google Search Console into .seo-geo/search-console.json, which the audit reads
// (npm run audit -- --search-console .seo-geo/search-console.json): clicks, impressions,
// CTR and position per page over 28 days, the submitted sitemaps, and URL Inspection of a sample
// of pages from the sitemap (indexed or not, Google's chosen canonical). Usage:
//   npx tsx scripts/search-console.ts [--config seo-geo.config.json] [--dist DIR] [--inspect 40]
//     [--out FILE]
// Needs GSC_SERVICE_ACCOUNT: the JSON key of a Google Cloud service account added as a user of the
// Search Console property. Without it the script skips (exit 0) and those checks stay unknown.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { searchConsoleFileSchema, type SearchConsoleFile } from "../src/schemas.ts";
import { getJson, paced } from "../src/http.ts";
import {
  SEARCH_CONSOLE_API,
  parseInspection,
  parsePageRows,
  parseServiceAccount,
  parseSitemaps,
  parseToken,
  parseTotals,
  pickInspectionPaths,
  pickProperty,
  propertyPath,
  searchPeriod,
  searchQuery,
  serviceAccountJwt,
} from "../src/search-console-api.ts";
import { loadConfig, sitemapPaths } from "../src/sources.ts";

const { values } = parseArgs({
  options: {
    config: { type: "string", default: "seo-geo.config.json" },
    dist: { type: "string" },
    inspect: { type: "string", default: "40" },
    out: { type: "string", default: ".seo-geo/search-console.json" },
  },
});
const OUT = values.out!;
const config = loadConfig(values.config!);
const SITE_URL = config.siteUrl;
const secret = process.env.GSC_SERVICE_ACCOUNT?.trim();
if (!secret) {
  console.log("Search Console: GSC_SERVICE_ACCOUNT is not set, skipped.");
  process.exit(0);
}

const failures: string[] = [];
try {
  // Log in as the service account (read-only scope).
  const sa = parseServiceAccount(secret);
  const tokenRes = await fetch(sa.token_uri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: serviceAccountJwt(sa, Math.floor(Date.now() / 1000)),
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const token = parseToken(await tokenRes.json());
  const opts = { headers: { Authorization: `Bearer ${token}` }, timeoutMs: 60_000, retries: 1 };
  const api = (path: string, body?: unknown) =>
    getJson(`${SEARCH_CONSOLE_API}${path}`, { ...opts, body });

  const property = pickProperty(await api("/webmasters/v3/sites"), SITE_URL);
  const period = searchPeriod(new Date().toISOString().slice(0, 10));
  console.log(`Search Console: ${property}, ${period.startDate} to ${period.endDate}.`);
  const base = propertyPath(property);
  const totals = parseTotals(
    await api(`${base}/searchAnalytics/query`, searchQuery(period, false)),
  );
  const pages = parsePageRows(
    await api(`${base}/searchAnalytics/query`, searchQuery(period, true)),
    SITE_URL,
  );
  console.log(
    `  ${totals.clicks} clicks, ${totals.impressions} impressions, ${pages.length} pages seen.`,
  );

  let sitemaps: SearchConsoleFile["sitemaps"] = null;
  try {
    sitemaps = parseSitemaps(await api(`${base}/sitemaps`));
  } catch (err) {
    failures.push(`sitemaps: ${(err as Error).message}`);
  }

  // URL Inspection: 2,000 a day and 600 a minute per property; a sample, two at a time.
  const paths = pickInspectionPaths(
    await sitemapPaths(config, values.dist),
    Number(values.inspect),
    config.hubs,
  );
  const inspected = await paced(
    paths,
    async (path) => {
      try {
        return parseInspection(
          await api("/v1/urlInspection/index:inspect", {
            inspectionUrl: new URL(path, SITE_URL).href,
            siteUrl: property,
          }),
          path,
        );
      } catch (err) {
        failures.push(`inspect ${path}: ${(err as Error).message}`);
        return null;
      }
    },
    { perSecond: 2, concurrency: 2 },
  );
  const inspections = inspected.filter((i) => i !== null);
  const indexed = inspections.filter((i) => i.verdict === "PASS").length;
  console.log(`  ${indexed} of ${inspections.length} inspected pages indexed.`);

  const file = searchConsoleFileSchema.parse({
    fetchedAt: new Date().toISOString(),
    property,
    ...period,
    totals,
    pages,
    inspections,
    inspectionFailures: paths.length - inspections.length,
    sitemaps,
  });
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(file, null, 2) + "\n");
  console.log(`Written to ${OUT}`);
  for (const f of failures) console.log(`  - ${f}`);
} catch (err) {
  for (const f of [...failures, (err as Error).message]) console.log(`  - ${f}`);
  process.exit(1);
}
