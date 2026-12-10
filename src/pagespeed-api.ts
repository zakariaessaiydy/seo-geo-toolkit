// PageSpeed Insights API v5: which pages to test, the request URL and the response, validated.
// Pure; scripts/pagespeed.ts does the fetching. Free: 25,000 requests a day with a key
// (https://developers.google.com/speed/docs/insights/v5/get-started), a small shared quota
// without one.
import { z } from "zod";
import type { PageSpeedPage } from "./schemas.ts";

export const PAGESPEED_API = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed";

/**
 * The pages to test, from the sitemap's paths: the hubs (config.hubs), then one page per template
 * (config.templates, regular expressions): the first in alphabetical order, so the same page every
 * week. Without templates, up to `fallback` pages spread over the sitemap.
 */
export function pickPageSpeedPaths(
  paths: readonly string[],
  hubs: readonly string[],
  templates: readonly string[],
  fallback = 4,
): string[] {
  const all = new Set(paths.map((p) => p.replace(/\/+$/, "") || "/"));
  const sorted = [...all].sort();
  const picked = ["/", ...hubs].filter((h, i, a) => all.has(h) && a.indexOf(h) === i);
  if (templates.length === 0) {
    const rest = sorted.filter((p) => !picked.includes(p));
    const step = rest.length / Math.min(fallback, rest.length);
    for (let i = 0; i < Math.min(fallback, rest.length); i++)
      picked.push(rest[Math.floor(i * step)]!);
    return picked;
  }
  for (const t of templates.map((t) => new RegExp(t))) {
    const first = sorted.find((p) => t.test(p) && !picked.includes(p));
    if (first) picked.push(first);
  }
  return picked;
}

/** The API request for one page: mobile (Google indexes the mobile page), two Lighthouse categories. */
export function pageSpeedRequestUrl(pageUrl: string, key?: string): string {
  const q = new URLSearchParams({ url: pageUrl, strategy: "mobile" });
  q.append("category", "performance");
  q.append("category", "accessibility");
  if (key) q.set("key", key);
  return `${PAGESPEED_API}?${q}`;
}

const score = z.object({ score: z.number().min(0).max(1).nullable() }).optional();
const audit = z.object({ numericValue: z.number().min(0).optional() }).optional();
const metric = z.object({ percentile: z.number().min(0) }).optional();
const experience = z
  .object({
    origin_fallback: z.boolean().optional(),
    metrics: z
      .object({
        LARGEST_CONTENTFUL_PAINT_MS: metric,
        CUMULATIVE_LAYOUT_SHIFT_SCORE: metric,
        INTERACTION_TO_NEXT_PAINT: metric,
      })
      .optional(),
  })
  .optional();

const responseSchema = z.object({
  lighthouseResult: z.object({
    runtimeError: z.object({ code: z.string(), message: z.string() }).optional(),
    categories: z.object({ performance: score, accessibility: score }),
    audits: z.object({
      "largest-contentful-paint": audit,
      "cumulative-layout-shift": audit,
      "total-blocking-time": audit,
    }),
  }),
  loadingExperience: experience,
  originLoadingExperience: experience,
});

const errorSchema = z.object({ error: z.object({ code: z.number(), message: z.string() }) });

export class PageSpeedError extends Error {}

type Experience = z.infer<typeof experience>;

function field(e: Experience, source: "page" | "origin"): PageSpeedPage["field"] {
  const m = e?.metrics;
  if (!m) return null;
  const lcp = m.LARGEST_CONTENTFUL_PAINT_MS?.percentile ?? null;
  const cls = m.CUMULATIVE_LAYOUT_SHIFT_SCORE?.percentile ?? null;
  const inp = m.INTERACTION_TO_NEXT_PAINT?.percentile ?? null;
  if (lcp === null && cls === null && inp === null) return null;
  // The report gives CLS times 100 (5 means 0.05).
  return { source, lcpMs: lcp, cls: cls === null ? null : cls / 100, inpMs: inp };
}

const pct = (s: { score: number | null } | undefined) =>
  s?.score == null ? null : Math.round(s.score * 100);
const num = (a: { numericValue?: number } | undefined, digits = 0) =>
  a?.numericValue === undefined ? null : Math.round(a.numericValue * 10 ** digits) / 10 ** digits;

/** One page's result from the API's JSON. Throws PageSpeedError with the API's own message. */
export function parsePageSpeed(raw: unknown, path: string): PageSpeedPage {
  const err = errorSchema.safeParse(raw);
  if (err.success)
    throw new PageSpeedError(`PageSpeed error ${err.data.error.code}: ${err.data.error.message}`);
  const parsed = responseSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    throw new PageSpeedError(
      `PageSpeed response for ${path}: ${issue.message} at ${issue.path.join(".")}`,
    );
  }
  const { lighthouseResult: lh, loadingExperience, originLoadingExperience } = parsed.data;
  if (lh.runtimeError)
    throw new PageSpeedError(`Lighthouse ${lh.runtimeError.code}: ${lh.runtimeError.message}`);
  const own = loadingExperience?.origin_fallback ? null : field(loadingExperience, "page");
  return {
    path,
    lab: {
      performance: pct(lh.categories.performance),
      accessibility: pct(lh.categories.accessibility),
      lcpMs: num(lh.audits["largest-contentful-paint"]),
      cls: num(lh.audits["cumulative-layout-shift"], 3),
      tbtMs: num(lh.audits["total-blocking-time"]),
    },
    field: own ?? field(originLoadingExperience, "origin"),
  };
}
