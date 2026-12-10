// Zod schemas for every file the toolkit reads or writes: the site config, the audit report and
// its history, PageSpeed Insights and Search Console results. Errors name the file and the field.
import { z } from "zod";

export class DataValidationError extends Error {}

/** Validates already-parsed JSON. Throws one message per bad field: "file: field.path - problem". */
export function parseDataFile<S extends z.ZodType>(
  schema: S,
  value: unknown,
  file: string,
): z.infer<S> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const lines = result.error.issues.map((issue) => {
    const field = issue.path.length ? issue.path.join(".") : "(root)";
    return `${file}: ${field} - ${issue.message}`;
  });
  throw new DataValidationError(`Invalid data file\n${lines.join("\n")}`);
}

// ---------- Site config (seo-geo.config.json) ----------

const path = z.string().startsWith("/", "must start with /");

export const siteConfigSchema = z.strictObject({
  $schema: z.string().optional(),
  /** The live site, without a trailing path: "https://example.com". */
  siteUrl: z.url().refine((u) => new URL(u).pathname === "/", "must be the site root, no path"),
  /** The brand as the site writes it ("Example Travel"). */
  siteName: z.string().min(1),
  /** One sentence on what the site is: given to the AI that explains failing checks. */
  description: z.string().min(10).default("A website."),
  /** Main section pages, always tested by PageSpeed and inspected in Search Console. */
  hubs: z.array(path).default(["/"]),
  /** One regular expression per page template; PageSpeed tests the first page of each. */
  templates: z.array(z.string()).default([]),
  aboutPath: path.default("/about"),
  privacyPath: path.default("/privacy"),
  /** If the site earns from affiliate links or ads: a regex its footer must match on every page. */
  disclosure: z.string().nullable().default(null),
  /** Check ids to leave out of the score (see the checks table in GUIDE.md). */
  skipChecks: z.array(z.string()).default([]),
  /** Folders of a build with no pages to audit (images, scripts); their files still count for links. */
  assetFolders: z
    .array(z.string())
    .default(["_astro", "_next", "assets", "static", "images", "img"]),
  /** Live mode: how many pages of the sitemap to fetch, spread evenly over it. */
  maxPages: z.number().int().min(1).max(5000).default(300),
  /** Live mode: how many unknown internal link targets to check. */
  maxLinkChecks: z.number().int().min(0).max(5000).default(300),
  /** IndexNow key; the site must serve it at /<key>.txt. Or set INDEXNOW_KEY. */
  indexNowKey: z
    .string()
    .regex(/^[a-zA-Z0-9-]{8,128}$/)
    .optional(),
});
export type SiteConfig = z.infer<typeof siteConfigSchema>;

// ---------- Audit report and history ----------

export const AUDIT_STATUSES = ["pass", "warn", "fail", "unknown"] as const;
const auditStatus = z.enum(AUDIT_STATUSES);
const auditCategoryId = z.enum([
  "technical",
  "content",
  "geo",
  "structured",
  "trust",
  "performance",
]);

/** The audit report as scripts/audit.ts --out writes it; fields the history reads. */
export const auditReportSchema = z.looseObject({
  score: z.number().min(0).max(100).nullable(),
  measuredPoints: z.number().min(0).max(100),
  pages: z.number().int().min(0),
  indexablePages: z.number().int().min(0),
  categories: z.array(
    z.looseObject({ id: auditCategoryId, label: z.string(), score: z.number().nullable() }),
  ),
  checks: z.array(
    z.looseObject({
      id: z.string().min(1),
      title: z.string().min(1),
      category: auditCategoryId,
      severity: z.enum(["critical", "high", "medium", "low"]),
      status: auditStatus,
      ratio: z.number().min(0).max(1).nullable(),
      affectedCount: z.number().int().min(0),
    }),
  ),
  /** Google Search totals when Search Console was read (older reports: absent). */
  search: z
    .looseObject({
      startDate: z.string(),
      endDate: z.string(),
      clicks: z.number().min(0),
      impressions: z.number().min(0),
      ctr: z.number().min(0).max(1),
      position: z.number().min(0),
      pagesSeen: z.number().int().min(0),
      indexablePages: z.number().int().min(0),
    })
    .nullish(),
});
export type AuditReportFile = z.infer<typeof auditReportSchema>;

/** One recorded audit: the scores and each check's status, without the affected URLs. */
export const auditHistoryEntrySchema = z.strictObject({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD"),
  commit: z.string().regex(/^[0-9a-f]{7,40}$/, "must be a git commit hash"),
  score: z.number().min(0).max(100).nullable(),
  measuredPoints: z.number().min(0).max(100),
  pages: z.number().int().min(0),
  indexablePages: z.number().int().min(0),
  categories: z.partialRecord(auditCategoryId, z.number().min(0).max(100).nullable()),
  checks: z.record(
    z.string(),
    z.strictObject({ status: auditStatus, ratio: z.number().min(0).max(1).nullable() }),
  ),
  /** Google Search totals over the Search Console period, when it was read (older entries: none). */
  search: z
    .strictObject({
      clicks: z.number().min(0),
      impressions: z.number().min(0),
      pagesSeen: z.number().int().min(0),
    })
    .optional(),
});
export type AuditHistoryEntry = z.infer<typeof auditHistoryEntrySchema>;

/** history.json in the history folder (an audit-history branch), oldest first. */
export const auditHistorySchema = z.array(auditHistoryEntrySchema);

// ---------- PageSpeed Insights (scripts/pagespeed.ts, read by the audit) ----------

const pageSpeedFieldSchema = z.strictObject({
  /** "page": Chrome UX Report data for this URL; "origin": the whole site's, used when the page has too few visits. */
  source: z.enum(["page", "origin"]),
  /** 75th percentile of real visits; null when the report has no value for the metric. */
  lcpMs: z.number().min(0).nullable(),
  cls: z.number().min(0).nullable(),
  inpMs: z.number().min(0).nullable(),
});

/** One page tested by PageSpeed Insights on mobile: Lighthouse lab results and real-visitor data. */
export const pageSpeedPageSchema = z.strictObject({
  path: z.string().startsWith("/"),
  /** Why the test failed; the page then has no lab or field data. */
  error: z.string().optional(),
  lab: z
    .strictObject({
      /** Lighthouse category scores, 0 to 100. */
      performance: z.number().min(0).max(100).nullable(),
      accessibility: z.number().min(0).max(100).nullable(),
      lcpMs: z.number().min(0).nullable(),
      cls: z.number().min(0).nullable(),
      tbtMs: z.number().min(0).nullable(),
    })
    .nullable(),
  field: pageSpeedFieldSchema.nullable(),
});
export type PageSpeedPage = z.infer<typeof pageSpeedPageSchema>;

export const pageSpeedFileSchema = z.strictObject({
  fetchedAt: z.iso.datetime(),
  strategy: z.literal("mobile"),
  pages: z.array(pageSpeedPageSchema),
});
export type PageSpeedFile = z.infer<typeof pageSpeedFileSchema>;

// ---------- Google Search Console (scripts/search-console.ts, read by the audit) ----------

const searchStatsSchema = z.strictObject({
  clicks: z.number().min(0),
  impressions: z.number().min(0),
  /** Clicks per impression, 0 to 1. */
  ctr: z.number().min(0).max(1),
  /** Average position in results, 1 is the top. */
  position: z.number().min(0),
});
export type SearchStats = z.infer<typeof searchStatsSchema>;

/** Search performance, sitemaps and the indexing of a sample of pages, from Search Console. */
export const searchConsoleFileSchema = z.strictObject({
  fetchedAt: z.iso.datetime(),
  /** The Search Console property, "sc-domain:example.com" or "https://example.com/". */
  property: z.string().min(1),
  /** The 28 days of search data (Search Console lags about 3 days). */
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  totals: searchStatsSchema,
  /** Every page with at least one impression in the period. */
  pages: z.array(searchStatsSchema.extend({ path: z.string().startsWith("/") })),
  /** URL Inspection of a sample of pages; failed inspections are left out and counted. */
  inspections: z.array(
    z.strictObject({
      path: z.string().startsWith("/"),
      /** PASS: indexed. NEUTRAL: not indexed (unknown, excluded...). FAIL: an error. */
      verdict: z.string(),
      /** In Google's words, e.g. "Submitted and indexed", "Discovered - currently not indexed". */
      coverageState: z.string().nullable(),
      googleCanonical: z.string().nullable(),
      userCanonical: z.string().nullable(),
      lastCrawlTime: z.string().nullable(),
    }),
  ),
  inspectionFailures: z.number().int().min(0),
  /** The sitemaps submitted in Search Console; null when they could not be read. */
  sitemaps: z
    .array(
      z.strictObject({
        path: z.string(),
        lastDownloaded: z.string().nullable(),
        isPending: z.boolean(),
        errors: z.number().int().min(0),
        warnings: z.number().int().min(0),
      }),
    )
    .nullable(),
});
export type SearchConsoleFile = z.infer<typeof searchConsoleFileSchema>;
