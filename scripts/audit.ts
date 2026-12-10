// Audits a website for search (SEO) and AI answers (GEO) and prints a score out of 100.
//
//   npx tsx scripts/audit.ts --dist ../my-site/dist         a build folder (static sites)
//   npx tsx scripts/audit.ts                                the live site in the config (any site)
//   npx tsx scripts/audit.ts --url https://example.com      the live site, no config file needed
//
// Options:
//   --config FILE        site settings (default seo-geo.config.json; see seo-geo.config.example.json)
//   --dist DIR           audit a build folder instead of the live site
//   --live-robots        with --dist: read robots.txt from the live site (a CDN can add AI bot rules)
//   --out FILE           write the full report as JSON (for record.ts, issues.ts, dashboard.ts)
//   --summary FILE       append a Markdown summary (e.g. $GITHUB_STEP_SUMMARY, or report.md)
//   --history FILE       compare with the recorded history (record.ts writes it)
//   --pagespeed FILE     add PageSpeed results (pagespeed.ts writes them); else those checks are N/A
//   --search-console FILE  add Search Console data (search-console.ts), the same way
//   --fail-under N       exit 1 when the score is under N (to fail a CI job)
// Checks without data are "unknown": they are left out of the score instead of failing.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import type { z } from "zod";
import { auditSite, type AuditReport } from "../src/audit.ts";
import { compareWithHistory, summaryMarkdown } from "../src/audit-history.ts";
import {
  auditHistorySchema,
  auditReportSchema,
  pageSpeedFileSchema,
  parseDataFile,
  searchConsoleFileSchema,
  siteConfigSchema,
  type SiteConfig,
} from "../src/schemas.ts";
import { crawlLive, loadConfig, readBuild, USER_AGENT } from "../src/sources.ts";

const { values } = parseArgs({
  options: {
    config: { type: "string", default: "seo-geo.config.json" },
    url: { type: "string" },
    dist: { type: "string" },
    out: { type: "string" },
    "live-robots": { type: "boolean", default: false },
    history: { type: "string" },
    summary: { type: "string" },
    pagespeed: { type: "string" },
    "search-console": { type: "string" },
    "fail-under": { type: "string" },
  },
});

/** The config file, or a minimal one from --url when there is no file. */
function config(): SiteConfig {
  if (existsSync(values.config!)) {
    const c = loadConfig(values.config!);
    return values.url ? { ...c, siteUrl: new URL("/", values.url).href } : c;
  }
  if (!values.url)
    throw new Error(
      `${values.config} not found. Pass --url https://your-site.com, or copy ` +
        "seo-geo.config.example.json to seo-geo.config.json and fill it in.",
    );
  const siteUrl = new URL("/", values.url).href;
  console.log(`No ${values.config}: using defaults for ${siteUrl}.`);
  return siteConfigSchema.parse({ siteUrl, siteName: new URL(siteUrl).host });
}

/** An optional data file (PageSpeed, Search Console), validated; null when it does not exist. */
function readExtra<T>(schema: z.ZodType<T>, file: string | undefined, name: string): T | null {
  if (!file) return null;
  if (!existsSync(file)) {
    console.log(`${name}: ${file} not found, those checks are unknown.`);
    return null;
  }
  return parseDataFile(schema, JSON.parse(readFileSync(file, "utf8")), file);
}

/** The live robots.txt; null if there is none, undefined if it could not be read. */
async function liveRobots(siteUrl: string): Promise<string | null | undefined> {
  const url = new URL("/robots.txt", siteUrl).href;
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    console.log(`robots.txt: read from ${url}`);
    return await res.text();
  } catch (err) {
    console.log(`robots.txt: ${url} failed (${(err as Error).message}), using the build's.`);
    return undefined;
  }
}

const ICON = { pass: "PASS", warn: "WARN", fail: "FAIL", unknown: "N/A " } as const;

function formatReport(r: AuditReport, mode: string, notes: string[]): string {
  const s = r.search;
  const lines = [
    `Score: ${r.score ?? "n/a"}/100 (over ${r.measuredPoints} measured points)`,
    `Pages: ${r.pages} (${r.indexablePages} indexable), read from the ${mode}`,
    ...(s
      ? [
          `Google Search ${s.startDate} to ${s.endDate}: ${s.clicks} clicks, ${s.impressions} ` +
            `impressions, ${s.pagesSeen} pages seen`,
        ]
      : []),
    ...notes.map((n) => `Note: ${n}`),
    "",
    ...r.categories.map(
      (c) =>
        `  ${c.label.padEnd(31)} ${String(c.score ?? "n/a").padStart(3)}%  ` +
        `${c.earned}/${c.available} pts`,
    ),
    "",
  ];
  for (const c of r.checks) {
    lines.push(`${ICON[c.status]} [${c.severity}] ${c.title}: ${c.evidence}`);
    if (c.status !== "pass" && c.status !== "unknown") {
      if (c.affectedCount > 0) {
        for (const a of c.affected.slice(0, 5)) lines.push(`       ${a}`);
        if (c.affectedCount > 5) lines.push(`       ... and ${c.affectedCount - 5} more`);
      }
      lines.push(`       Fix: ${c.fix}`);
    }
  }
  return lines.join("\n");
}

const started = performance.now();
const site = config();
const source = values.dist
  ? readBuild(values.dist, site)
  : await crawlLive(site, { log: (l) => console.log(l) });
if (values.dist && values["live-robots"]) {
  const robots = await liveRobots(site.siteUrl);
  if (robots !== undefined) source.input.robotsTxt = robots;
}
const report = auditSite({
  ...source.input,
  pageSpeed: readExtra(pageSpeedFileSchema, values.pagespeed, "PageSpeed"),
  searchConsole: readExtra(searchConsoleFileSchema, values["search-console"], "Search Console"),
});
console.log(
  formatReport(
    report,
    source.mode === "build" ? `build folder ${values.dist}` : "live site",
    source.notes,
  ),
);
console.log(`\nAudited in ${Math.round((performance.now() - started) / 1000)} s.`);

if (values.out) {
  writeFileSync(values.out, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Report written to ${values.out}`);
}
if (values.summary) {
  const file = values.history;
  const history =
    file && existsSync(file)
      ? parseDataFile(auditHistorySchema, JSON.parse(readFileSync(file, "utf8")), file)
      : [];
  const today = new Date().toISOString().slice(0, 10);
  const parsed = parseDataFile(auditReportSchema, report, "audit report");
  appendFileSync(
    values.summary,
    summaryMarkdown(parsed, compareWithHistory(parsed, history, today)),
  );
}
const floor = values["fail-under"] ? Number(values["fail-under"]) : null;
if (floor !== null && (report.score ?? 0) < floor) {
  console.log(`Score ${report.score ?? "n/a"} is under ${floor}.`);
  process.exit(1);
}
