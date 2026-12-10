// Tells IndexNow (Bing, Yandex, Seznam, Naver; Bing feeds ChatGPT search and Copilot) which pages
// are new. Run after a deploy. Usage:
//   npx tsx scripts/indexnow.ts [--config seo-geo.config.json] [--dist DIR] [--previous FILE]
//     [--dry-run]
// --dist reads the sitemap from a build folder, else from the live site.
// --previous: the sitemap before this deploy (save the live one before deploying). Without it, or
//   on a Monday, every URL is sent; otherwise only new ones.
// The key: indexNowKey in the config or the INDEXNOW_KEY variable. The site must serve the key
// at /<key>.txt (a text file containing only the key).
import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  buildBodies,
  describeStatus,
  INDEXNOW_ENDPOINT,
  parseSitemapUrls,
  selectUrls,
} from "../src/sitemap.ts";
import { loadConfig, sitemapUrls } from "../src/sources.ts";

const { values } = parseArgs({
  options: {
    config: { type: "string", default: "seo-geo.config.json" },
    dist: { type: "string" },
    previous: { type: "string" },
    "dry-run": { type: "boolean", default: false },
  },
});
const config = loadConfig(values.config!);
const key = process.env.INDEXNOW_KEY?.trim() || config.indexNowKey;
if (!key) {
  console.log("IndexNow: no key (indexNowKey in the config or INDEXNOW_KEY), skipped.");
  process.exit(0);
}

const current = await sitemapUrls(config, values.dist);
if (current.length === 0) throw new Error("IndexNow: the sitemap is missing or empty.");
let previous: string[] | null = null;
if (values.previous && existsSync(values.previous))
  previous = parseSitemapUrls(readFileSync(values.previous, "utf8"), config.siteUrl).urls;

const { urls, reason } = selectUrls(current, previous, new Date());
console.log(`IndexNow: ${urls.length} of ${current.length} URLs to send (${reason}).`);
const failures: string[] = [];
for (const body of buildBodies(urls, config.siteUrl, key)) {
  if (values["dry-run"]) {
    for (const u of body.urlList) console.log(`  ${u}`);
    continue;
  }
  const res = await fetch(INDEXNOW_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const { ok, message } = describeStatus(res.status);
  if (!ok) failures.push(`${body.urlList.length} URLs: ${message}`);
  console.log(`  ${message}`);
}
if (failures.length > 0) process.exit(1);
