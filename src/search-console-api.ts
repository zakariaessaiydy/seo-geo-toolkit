// Google Search Console API: service-account login, and the responses the audit needs, validated.
// No network here; scripts/search-console.ts does the calls. Free, read-only scope.
// Docs: https://developers.google.com/webmaster-tools/v1/api_reference_index
import { createSign } from "node:crypto";
import { z } from "zod";
import { normalPath, spread } from "./sitemap.ts";
import type { SearchConsoleFile, SearchStats } from "./schemas.ts";

export const SEARCH_CONSOLE_API = "https://searchconsole.googleapis.com";
export const SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
/** Days of search data, and how far Search Console lags behind today. */
export const PERIOD_DAYS = 28;
export const LAG_DAYS = 3;

export class SearchConsoleError extends Error {}

const googleError = z.object({
  error: z.object({ code: z.number(), message: z.string() }),
});
/** Google's error answer becomes a SearchConsoleError with its own message. */
function parse<T>(schema: z.ZodType<T>, raw: unknown, what: string): T {
  const err = googleError.safeParse(raw);
  if (err.success)
    throw new SearchConsoleError(
      `${what}: error ${err.data.error.code}: ${err.data.error.message}`,
    );
  const ok = schema.safeParse(raw);
  if (!ok.success) {
    const issue = ok.error.issues[0]!;
    throw new SearchConsoleError(`${what}: ${issue.message} at ${issue.path.join(".") || "root"}`);
  }
  return ok.data;
}

// ---------- login ----------

const serviceAccountSchema = z.object({
  client_email: z.email(),
  private_key: z.string().includes("PRIVATE KEY"),
  token_uri: z.url().default("https://oauth2.googleapis.com/token"),
});
export type ServiceAccount = z.infer<typeof serviceAccountSchema>;

/** The service account's JSON key file, as pasted into the secret. */
export function parseServiceAccount(json: string): ServiceAccount {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new SearchConsoleError("The service account key is not JSON: paste the whole key file.");
  }
  return parse(serviceAccountSchema, raw, "Service account key");
}

const b64url = (s: string | Buffer) => Buffer.from(s).toString("base64url");

/** A signed JWT that the token endpoint exchanges for an access token (RS256). */
export function serviceAccountJwt(sa: ServiceAccount, nowSeconds: number): string {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(
    JSON.stringify({
      iss: sa.client_email,
      scope: SCOPE,
      aud: sa.token_uri,
      iat: nowSeconds,
      exp: nowSeconds + 3600,
    }),
  );
  const signature = createSign("RSA-SHA256")
    .update(`${header}.${claims}`)
    .sign(sa.private_key, "base64url");
  return `${header}.${claims}.${signature}`;
}

export function parseToken(raw: unknown): string {
  const oauthError = z
    .object({ error: z.string(), error_description: z.string().optional() })
    .safeParse(raw);
  if (oauthError.success)
    throw new SearchConsoleError(
      `Login failed: ${oauthError.data.error}${oauthError.data.error_description ? `: ${oauthError.data.error_description}` : ""}`,
    );
  return parse(z.object({ access_token: z.string().min(1) }), raw, "Login").access_token;
}

// ---------- property and period ----------

/** The property for the site: the domain property if the account has it, else the URL one. */
export function pickProperty(raw: unknown, siteUrl: string): string {
  const { siteEntry = [] } = parse(
    z.object({
      siteEntry: z.array(z.object({ siteUrl: z.string(), permissionLevel: z.string() })).optional(),
    }),
    raw,
    "Sites list",
  );
  const host = new URL(siteUrl).host.replace(/^www\./, "");
  const usable = siteEntry.filter((s) => s.permissionLevel !== "siteUnverifiedUser");
  const wanted = [`sc-domain:${host}`, `https://${host}/`, `https://www.${host}/`];
  for (const w of wanted) if (usable.some((s) => s.siteUrl === w)) return w;
  throw new SearchConsoleError(
    `No Search Console property for ${host} is shared with the service account ` +
      `(it sees: ${siteEntry.map((s) => s.siteUrl).join(", ") || "none"}). Add its email as a user.`,
  );
}

const day = (d: Date) => d.toISOString().slice(0, 10);

/** The last PERIOD_DAYS days with data, ending LAG_DAYS before today (YYYY-MM-DD). */
export function searchPeriod(today: string): { startDate: string; endDate: string } {
  const end = new Date(`${today}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() - LAG_DAYS);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - (PERIOD_DAYS - 1));
  return { startDate: day(start), endDate: day(end) };
}

export const propertyPath = (property: string) =>
  `/webmasters/v3/sites/${encodeURIComponent(property)}`;

/** The Search Analytics request: by page, or the site's totals without dimensions. */
export function searchQuery(
  period: { startDate: string; endDate: string },
  byPage: boolean,
): Record<string, unknown> {
  return {
    ...period,
    ...(byPage ? { dimensions: ["page"], rowLimit: 25_000 } : {}),
    type: "web",
  };
}

// ---------- responses ----------

const rowsSchema = z.object({
  rows: z
    .array(
      z.object({
        keys: z.array(z.string()).optional(),
        clicks: z.number().min(0),
        impressions: z.number().min(0),
        ctr: z.number().min(0).max(1),
        position: z.number().min(0),
      }),
    )
    .optional(),
});

const stats = (r: SearchStats): SearchStats => ({
  clicks: r.clicks,
  impressions: r.impressions,
  ctr: Math.round(r.ctr * 10_000) / 10_000,
  position: Math.round(r.position * 10) / 10,
});

/** The site's totals; zero when Google has no data yet. */
export function parseTotals(raw: unknown): SearchStats {
  const row = parse(rowsSchema, raw, "Search totals").rows?.[0];
  return row ? stats(row) : { clicks: 0, impressions: 0, ctr: 0, position: 0 };
}

/**
 * Pages of this site with their stats, by path. The www and http variants of a URL are merged
 * (clicks and impressions added, position weighted by impressions); other hosts are left out.
 */
export function parsePageRows(raw: unknown, siteUrl: string): SearchConsoleFile["pages"] {
  const host = new URL(siteUrl).host.replace(/^www\./, "");
  const byPath = new Map<string, { clicks: number; impressions: number; weighted: number }>();
  for (const r of parse(rowsSchema, raw, "Search pages").rows ?? []) {
    const key = r.keys?.[0];
    if (!key || !URL.canParse(key)) continue;
    const u = new URL(key);
    if (u.host.replace(/^www\./, "") !== host) continue;
    const path = u.pathname.replace(/\/+$/, "") || "/";
    const e = byPath.get(path) ?? { clicks: 0, impressions: 0, weighted: 0 };
    e.clicks += r.clicks;
    e.impressions += r.impressions;
    e.weighted += r.position * r.impressions;
    byPath.set(path, e);
  }
  return [...byPath]
    .map(([path, e]) => ({
      path,
      ...stats({
        clicks: e.clicks,
        impressions: e.impressions,
        ctr: e.impressions ? e.clicks / e.impressions : 0,
        position: e.impressions ? e.weighted / e.impressions : 0,
      }),
    }))
    .sort((a, b) => b.impressions - a.impressions || a.path.localeCompare(b.path));
}

const inspectionSchema = z.object({
  inspectionResult: z.object({
    indexStatusResult: z.object({
      verdict: z.string(),
      coverageState: z.string().optional(),
      googleCanonical: z.string().optional(),
      userCanonical: z.string().optional(),
      lastCrawlTime: z.string().optional(),
    }),
  }),
});

export function parseInspection(raw: unknown, path: string): SearchConsoleFile["inspections"][0] {
  const r = parse(inspectionSchema, raw, `Inspection of ${path}`).inspectionResult
    .indexStatusResult;
  return {
    path,
    verdict: r.verdict,
    coverageState: r.coverageState ?? null,
    googleCanonical: r.googleCanonical ?? null,
    userCanonical: r.userCanonical ?? null,
    lastCrawlTime: r.lastCrawlTime ?? null,
  };
}

export function parseSitemaps(raw: unknown): NonNullable<SearchConsoleFile["sitemaps"]> {
  const { sitemap = [] } = parse(
    z.object({
      sitemap: z
        .array(
          z.object({
            path: z.string(),
            lastDownloaded: z.string().optional(),
            isPending: z.boolean().optional(),
            // int64 fields come as strings.
            errors: z.coerce.number().int().min(0).optional(),
            warnings: z.coerce.number().int().min(0).optional(),
          }),
        )
        .optional(),
    }),
    raw,
    "Sitemaps",
  );
  return sitemap.map((s) => ({
    path: s.path,
    lastDownloaded: s.lastDownloaded ?? null,
    isPending: s.isPending ?? false,
    errors: s.errors ?? 0,
    warnings: s.warnings ?? 0,
  }));
}

/**
 * Pages to inspect, from the sitemap's paths: the hubs, then pages evenly spread over the sorted
 * list, `count` in all. The same pages every week while the sitemap stays the same.
 */
export function pickInspectionPaths(
  paths: readonly string[],
  count: number,
  hubs: readonly string[] = ["/"],
): string[] {
  const all = [...new Set(paths.map(normalPath))].sort();
  return spread(all, count, ["/", ...hubs.map(normalPath)]);
}
