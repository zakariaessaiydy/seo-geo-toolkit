// Search and AI visibility audit of a website. Pure: the caller reads a build folder or crawls the
// live site and passes strings in (src/sources.ts, scripts/audit.ts). Every check reports evidence, and a check without data is
// "unknown": it is left out of the score instead of counting as a failure.
import { NodeType, parse, type HTMLElement, type Node } from "node-html-parser";
import type { PageSpeedFile, PageSpeedPage, SearchConsoleFile, SiteConfig } from "./schemas.ts";

export type Severity = "critical" | "high" | "medium" | "low";
export type CategoryId = "technical" | "content" | "geo" | "structured" | "trust" | "performance";
/** measured: read directly from the HTML. inferred: a heuristic about how readers or AI see it. */
export type Basis = "measured" | "inferred";
export type Status = "pass" | "warn" | "fail" | "unknown";

export const CATEGORIES: Record<CategoryId, { label: string; points: number }> = {
  technical: { label: "Technical SEO", points: 20 },
  content: { label: "Content quality", points: 20 },
  geo: { label: "GEO / AI readability", points: 20 },
  structured: { label: "Structured data", points: 15 },
  trust: { label: "Authority and trust", points: 15 },
  performance: { label: "Performance and accessibility", points: 10 },
};

/** Crawlers of AI search and assistants that robots.txt should let in. */
export const AI_CRAWLERS = [
  "GPTBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "ClaudeBot",
  "Claude-SearchBot",
  "PerplexityBot",
  "Google-Extended",
  "Bingbot",
  "Applebot-Extended",
] as const;

export const THIN_WORDS = 150;
export const MAX_HTML_BYTES = 150_000;
const TITLE_LENGTH = [15, 65] as const;
const DESCRIPTION_LENGTH = [50, 160] as const;
/** How many affected URLs a check lists; the full count is in affectedCount. */
export const MAX_AFFECTED = 20;

export interface PageFacts {
  /** URL path as served: "/", "/about", "/blog/first-post". */
  path: string;
  title: string | null;
  description: string | null;
  canonical: string | null;
  lang: string | null;
  noindex: boolean;
  hasViewport: boolean;
  ogTitle: boolean;
  ogImage: boolean;
  ogSiteName: string | null;
  h1Count: number;
  /** Heading levels in document order, 1 to 6. */
  headingLevels: number[];
  /** Headings and FAQ terms (<dt>) phrased as questions. */
  questionHeadings: number;
  /** Same-site link targets as paths, query and hash removed. */
  internalLinks: string[];
  images: number;
  imagesMissingAlt: number;
  imagesMissingSize: number;
  jsonLdBlocks: number;
  /** Blocks that do not parse, or lack a schema.org @context or a @type. */
  jsonLdInvalid: number;
  /** Every @type found in the JSON-LD, nested ones included. */
  jsonLdTypes: string[];
  hasSameAs: boolean;
  hasAuthor: boolean;
  /** A machine-readable date: <time datetime> or datePublished/dateModified in JSON-LD. */
  hasDate: boolean;
  hasListOrTable: boolean;
  footerText: string;
  wordCount: number;
  /** Hash of the normalized main text, to find duplicate pages. */
  textHash: string;
  htmlBytes: number;
  /** External scripts in <head> without async, defer or type="module". */
  blockingScripts: number;
  /** Links, buttons and form fields with no accessible name, as short tags: `<button.menu>`. */
  unnamedControls: string[];
  /** <li> outside a list, and other elements placed directly inside <ul> or <ol>. */
  invalidListItems: number;
  /** Text of links that say nothing about where they go: "click here", "read more". */
  genericLinks: string[];
}

/** Link texts that say nothing about the target, in English and French. */
const GENERIC_LINK =
  /^(click here|here|read more|more|learn more|link|this link|go|cliquez ici|ici|en savoir plus|lire la suite|plus)$/i;

const QUESTION = /\?\s*$|^(how|what|when|where|why|which|who|is|are|can|do|does|should|will)\b/i;

/** Reads the facts the checks need from one page. */
export function analyzePage(path: string, html: string, siteUrl: string): PageFacts {
  const root = parse(html, { comment: false });
  const head = root.querySelector("head");
  const meta = (selector: string) =>
    root.querySelector(selector)?.getAttribute("content")?.trim() || null;

  const headings = root.querySelectorAll("h1, h2, h3, h4, h5, h6");
  const headingLevels = headings.map((h) => Number(h.tagName.slice(1)));
  // Questions as section headings, or as FAQ terms (<dt>) answered by the following <dd>.
  const questionHeadings = root
    .querySelectorAll("h2, h3, h4, h5, h6, dt")
    .filter((h) => QUESTION.test(clean(h.text))).length;

  const host = new URL(siteUrl).host;
  const pageUrl = new URL(path, siteUrl);
  const internalLinks: string[] = [];
  for (const a of root.querySelectorAll("a[href]")) {
    const href = a.getAttribute("href")!.trim();
    if (!href || href.startsWith("#") || /^(mailto|tel|javascript|data):/i.test(href)) continue;
    if (!URL.canParse(href, pageUrl)) continue;
    const url = new URL(href, pageUrl);
    if (url.host === host && /^https?:$/.test(url.protocol)) internalLinks.push(url.pathname);
  }

  const imgs = root.querySelectorAll("img");
  const ld = readJsonLd(root);

  const blockingScripts = (head?.querySelectorAll("script[src]") ?? []).filter(
    (s) =>
      !s.hasAttribute("async") && !s.hasAttribute("defer") && s.getAttribute("type") !== "module",
  ).length;

  const controls = readControls(root);

  const footerText = clean(root.querySelector("footer")?.structuredText ?? "");
  const hasListOrTable = !!(root.querySelector("main") ?? root).querySelector("ul, ol, table, dl");
  const hasDate = ld.hasDate || !!root.querySelector("time[datetime]");

  // Main text last: it removes chrome from the tree.
  // Inside <main>, a <header> or <footer> belongs to the content (a hero with the h1); without
  // <main>, they are the site's own and are dropped with the navigation.
  const inMain = root.querySelector("main");
  const main = inMain ?? root.querySelector("body") ?? root;
  const chrome = inMain
    ? "script, style, noscript, svg, nav"
    : "script, style, noscript, svg, nav, header, footer";
  for (const el of main.querySelectorAll(chrome)) el.remove();
  const text = clean(main.structuredText);

  return {
    path,
    title: clean(root.querySelector("title")?.text ?? "") || null,
    description: meta('meta[name="description"]'),
    canonical: root.querySelector('link[rel="canonical"]')?.getAttribute("href")?.trim() || null,
    lang: root.querySelector("html")?.getAttribute("lang")?.trim() || null,
    noindex: /noindex/i.test(meta('meta[name="robots"]') ?? ""),
    hasViewport: !!root.querySelector('meta[name="viewport"]'),
    ogTitle: !!meta('meta[property="og:title"]'),
    ogImage: !!meta('meta[property="og:image"]'),
    ogSiteName: meta('meta[property="og:site_name"]'),
    h1Count: headingLevels.filter((l) => l === 1).length,
    headingLevels,
    questionHeadings,
    internalLinks,
    images: imgs.length,
    imagesMissingAlt: imgs.filter((i) => !i.hasAttribute("alt")).length,
    imagesMissingSize: imgs.filter((i) => !i.hasAttribute("width") || !i.hasAttribute("height"))
      .length,
    jsonLdBlocks: ld.blocks,
    jsonLdInvalid: ld.invalid,
    jsonLdTypes: ld.types,
    hasSameAs: ld.hasSameAs,
    hasAuthor: ld.hasAuthor || !!meta('meta[name="author"]'),
    hasDate,
    hasListOrTable,
    footerText,
    wordCount: text ? text.split(" ").length : 0,
    textHash: hash(text.toLowerCase()),
    htmlBytes: new TextEncoder().encode(html).length,
    blockingScripts,
    ...controls,
  };
}

/** Text an element contributes to an accessible name: alt text, aria-label, not aria-hidden parts. */
function nameText(node: Node): string {
  if (node.nodeType === NodeType.TEXT_NODE) return node.text;
  if (node.nodeType !== NodeType.ELEMENT_NODE) return "";
  const el = node as HTMLElement;
  if (el.getAttribute("aria-hidden") === "true" || el.hasAttribute("hidden")) return "";
  const label = el.getAttribute("aria-label")?.trim();
  if (label) return ` ${label} `;
  const tag = el.tagName;
  if (tag === "IMG" || tag === "AREA") return ` ${el.getAttribute("alt") ?? ""} `;
  if (tag === "SCRIPT" || tag === "STYLE" || tag === "TEMPLATE") return "";
  if (tag === "SVG") return ` ${el.querySelector("title")?.text ?? ""} `;
  return el.childNodes.map(nameText).join("");
}

/** The accessible name of a control, close to what browsers compute (accname 1.2), from HTML only. */
function accessibleName(el: HTMLElement, root: HTMLElement): string {
  const label = el.getAttribute("aria-label")?.trim();
  if (label) return label;
  const by = el.getAttribute("aria-labelledby")?.trim();
  if (by) {
    const text = clean(
      by
        .split(/\s+/)
        .map((id) => {
          const target = root.getElementById(id);
          return target ? nameText(target) : "";
        })
        .join(" "),
    );
    if (text) return text;
  }
  const tag = el.tagName;
  if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") {
    const type = (el.getAttribute("type") ?? "").toLowerCase();
    // Submit and reset buttons have a default name; image buttons are named by alt.
    if (type === "submit" || type === "reset") return "default";
    if (type === "button") return clean(el.getAttribute("value") ?? "");
    if (type === "image") return clean(el.getAttribute("alt") ?? "");
    const id = el.getAttribute("id");
    const forLabel = id
      ? root.querySelectorAll("label").find((l) => l.getAttribute("for") === id)
      : undefined;
    let wrapping: HTMLElement | null = el.parentNode;
    while (wrapping && wrapping.tagName !== "LABEL") wrapping = wrapping.parentNode;
    const text = clean([forLabel, wrapping].map((l) => (l ? nameText(l) : "")).join(" "));
    return text || clean(el.getAttribute("title") ?? el.getAttribute("placeholder") ?? "");
  }
  return clean(nameText(el)) || clean(el.getAttribute("title") ?? "");
}

/** Hidden from everyone: inside a template, or under the hidden attribute. */
function isHidden(el: HTMLElement): boolean {
  for (let n: HTMLElement | null = el; n; n = n.parentNode) {
    if (n.tagName === "TEMPLATE" || n.hasAttribute?.("hidden")) return true;
  }
  return false;
}

/** Controls without a name, broken lists and generic link texts, for the accessibility checks. */
function readControls(root: HTMLElement) {
  const tagOf = (el: HTMLElement) => {
    const cls = el.getAttribute("class")?.trim().split(/\s+/)[0];
    const id = el.getAttribute("id");
    return `<${el.tagName.toLowerCase()}${id ? `#${id}` : cls ? `.${cls}` : ""}>`;
  };
  const unnamedControls: string[] = [];
  const genericLinks: string[] = [];
  const controls = root.querySelectorAll(
    'a[href], button, [role="button"], [role="link"], input, select, textarea, summary',
  );
  for (const el of controls) {
    if (el.getAttribute("type")?.toLowerCase() === "hidden" || isHidden(el)) continue;
    const name = accessibleName(el, root);
    if (!name) unnamedControls.push(tagOf(el));
    else if (el.tagName === "A" && GENERIC_LINK.test(name)) genericLinks.push(name);
  }
  const isList = (el: HTMLElement | null) => !!el && /^(UL|OL|MENU)$/.test(el.tagName);
  let invalidListItems = root.querySelectorAll("li").filter((li) => !isList(li.parentNode)).length;
  for (const list of root.querySelectorAll("ul, ol, menu")) {
    invalidListItems += list.children.filter(
      (c) => !/^(LI|SCRIPT|TEMPLATE)$/.test(c.tagName),
    ).length;
  }
  return { unnamedControls, invalidListItems, genericLinks };
}

function clean(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/** FNV-1a, 32 bits: enough to group identical texts. */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function readJsonLd(root: HTMLElement) {
  const out = { blocks: 0, invalid: 0, types: [] as string[], hasSameAs: false, hasAuthor: false };
  let hasDate = false;
  const types = new Set<string>();
  const walk = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== "object") return;
    const obj = node as Record<string, unknown>;
    const t = obj["@type"];
    for (const type of Array.isArray(t) ? t : [t]) if (typeof type === "string") types.add(type);
    if ("sameAs" in obj) out.hasSameAs = true;
    if ("author" in obj) out.hasAuthor = true;
    if ("datePublished" in obj || "dateModified" in obj) hasDate = true;
    Object.values(obj).forEach(walk);
  };
  for (const script of root.querySelectorAll('script[type="application/ld+json"]')) {
    out.blocks++;
    let data: unknown;
    try {
      data = JSON.parse(script.text);
    } catch {
      out.invalid++;
      continue;
    }
    const items = Array.isArray(data) ? data : [data];
    const ok = items.every((item) => {
      if (!item || typeof item !== "object") return false;
      const o = item as Record<string, unknown>;
      const context = typeof o["@context"] === "string" ? o["@context"] : "";
      return /schema\.org/.test(context) && ("@type" in o || "@graph" in o);
    });
    if (!ok) out.invalid++;
    walk(data);
  }
  return { ...out, types: [...types].sort(), hasDate };
}

/** Build file to URL path: "index.html" -> "/", "blog/a/index.html" -> "/blog/a", "b.html" -> "/b". */
export function pagePath(file: string): string {
  return `/${file.replace(/(^|\/)index\.html$/, "$1").replace(/\.html$/, "")}`;
}

// ---------- robots.txt, _redirects ----------

interface RobotsGroup {
  agents: string[];
  allow: string[];
  disallow: string[];
}

export function parseRobots(txt: string): { groups: RobotsGroup[]; sitemaps: string[] } {
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  let current: RobotsGroup | null = null;
  let lastWasAgent = false;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const value = m[2]!.trim();
    if (key === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], allow: [], disallow: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (key === "sitemap") sitemaps.push(value);
    else if (current && key === "allow" && value) current.allow.push(value);
    else if (current && key === "disallow" && value) current.disallow.push(value);
  }
  return { groups, sitemaps };
}

/** Whether robots.txt blocks this crawler from the whole site ("Disallow: /" without "Allow: /"). */
export function blocksSite(robots: ReturnType<typeof parseRobots>, agent: string): boolean {
  const name = agent.toLowerCase();
  const group =
    robots.groups.find((g) => g.agents.includes(name)) ??
    robots.groups.find((g) => g.agents.includes("*"));
  if (!group) return false;
  return group.disallow.includes("/") && !group.allow.includes("/");
}

export interface Redirect {
  from: string;
  /** "/fr/x/*" matches every path under /fr/x/. */
  splat: boolean;
}

export function parseRedirects(txt: string): Redirect[] {
  return txt
    .split(/\r?\n/)
    .map((l) => l.replace(/#.*/, "").trim())
    .filter(Boolean)
    .map((l) => l.split(/\s+/)[0]!)
    .map((from) =>
      from.endsWith("/*") ? { from: from.slice(0, -1), splat: true } : { from, splat: false },
    );
}

/** Build file that serves a path, as static hosts do (Cloudflare, Netlify...): /x, /x.html, /x/index.html. */
export function resolvesTo(path: string, files: ReadonlySet<string>): boolean {
  let p: string;
  try {
    p = decodeURI(path).replace(/^\/+/, "");
  } catch {
    p = path.replace(/^\/+/, "");
  }
  if (p === "" || p.endsWith("/")) return files.has(`${p}index.html`);
  return files.has(p) || files.has(`${p}.html`) || files.has(`${p}/index.html`);
}

function redirected(path: string, redirects: readonly Redirect[]): boolean {
  return redirects.some((r) => (r.splat ? path.startsWith(r.from) : path === r.from));
}

/** For a build folder: a path exists if a file serves it or a _redirects rule catches it. */
export function buildExists(
  files: ReadonlySet<string>,
  redirects: readonly Redirect[],
): (path: string) => boolean {
  return (path) => resolvesTo(path, files) || redirected(path, redirects);
}

// ---------- checks and score ----------

export interface SiteInput {
  siteUrl: string;
  pages: PageFacts[];
  /**
   * Whether a same-site path answers (a file, a redirect, or HTTP 200 after redirects).
   * undefined: not checked (live mode checks a limited number of links), left out of the checks.
   */
  exists: (path: string) => boolean | undefined;
  /** null: there is no robots.txt. */
  robotsTxt: string | null;
  /** null: there is no llms.txt. */
  llmsTxt: string | null;
  /** Absolute URLs from the sitemaps; null: no sitemap was found. */
  sitemapUrls: string[] | null;
  /** Site settings the checks need (the rest of seo-geo.config.json is not used here). */
  config: Pick<SiteConfig, "aboutPath" | "privacyPath" | "disclosure" | "skipChecks">;
  /** PageSpeed Insights results for a sample of live pages; absent: not tested, checks unknown. */
  pageSpeed?: PageSpeedFile | null;
  /** Google Search Console data (search stats, sitemaps, inspected pages); absent: checks unknown. */
  searchConsole?: SearchConsoleFile | null;
}

interface CheckDef {
  id: string;
  category: CategoryId;
  title: string;
  severity: Severity;
  basis: Basis;
  /** Share of the category's points, relative to the other checks in it. */
  weight: number;
  why: string;
  fix: string;
}

export interface CheckResult extends CheckDef {
  status: Status;
  /** Share passed, 0 to 1; null when there was nothing to measure. */
  ratio: number | null;
  /** What was measured, in one line. */
  evidence: string;
  /** The first MAX_AFFECTED failing URLs (or "page -> target" for links). */
  affected: string[];
  affectedCount: number;
  points: number;
  earned: number;
}

export interface CategoryScore {
  id: CategoryId;
  label: string;
  points: number;
  /** Points backed by data; unknown checks are not counted. */
  available: number;
  earned: number;
  /** 0 to 100 within the category; null when nothing could be measured. */
  score: number | null;
}

export interface AuditReport {
  /** Out of 100, over the points that could be measured; null when none could. */
  score: number | null;
  measuredPoints: number;
  pages: number;
  indexablePages: number;
  categories: CategoryScore[];
  checks: CheckResult[];
  /** Google Search over the Search Console period; null without Search Console data. */
  search: SearchSummary | null;
}

export interface SearchSummary {
  startDate: string;
  endDate: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  /** Pages with at least one impression, and indexable pages of the site. */
  pagesSeen: number;
  indexablePages: number;
}

type Outcome = { ratio: number | null; evidence: string; affected?: string[] };

/** Share of items passing, with the failing ones listed. */
function share<T>(
  items: readonly T[],
  pass: (item: T) => boolean,
  label: (item: T) => string,
  noun: string,
): Outcome {
  if (items.length === 0) return { ratio: null, evidence: `No ${noun} to check.` };
  const failing = items.filter((i) => !pass(i)).map(label);
  return {
    ratio: (items.length - failing.length) / items.length,
    evidence: `${items.length - failing.length} of ${items.length} ${noun} pass.`,
    affected: failing,
  };
}

function bool(ok: boolean, evidence: string, affected: string[] = []): Outcome {
  return { ratio: ok ? 1 : 0, evidence, affected: ok ? [] : affected };
}

function duplicates(pages: PageFacts[], key: (p: PageFacts) => string | null): Set<string> {
  const seen = new Map<string, string[]>();
  for (const p of pages) {
    const k = key(p);
    if (k) seen.set(k, [...(seen.get(k) ?? []), p.path]);
  }
  return new Set([...seen.values()].filter((paths) => paths.length > 1).flat());
}

const trim = (s: string) => s.replace(/\/+$/, "") || "/";

const NO_GSC = "Search Console was not read this time.";
/** Impressions a page needs before its click rate means something. */
const MIN_IMPRESSIONS = 100;
/** Typical click rate at positions 1 to 10 of Google's results; a page under half of it is flagged. */
const TYPICAL_CTR = [0.28, 0.15, 0.1, 0.07, 0.05, 0.04, 0.03, 0.025, 0.02, 0.02];
const expectedCtr = (position: number) =>
  TYPICAL_CTR[Math.min(10, Math.max(1, Math.round(position))) - 1]!;

/** PageSpeed thresholds Google calls "good" (Lighthouse scores, Core Web Vitals). */
const GOOD = { score: 90, lcpMs: 2500, cls: 0.1, inpMs: 200 } as const;

const CHECKS: (CheckDef & { run: (ctx: Context) => Outcome })[] = [
  // Technical SEO
  {
    id: "title-present",
    category: "technical",
    title: "Every indexable page has a <title>",
    severity: "critical",
    basis: "measured",
    weight: 3,
    why: "The title is the main signal of what a page is about and the headline in search results.",
    fix: "Give the page its own <title> (in the layout or template that renders it).",
    run: ({ indexable }) =>
      share(
        indexable,
        (p) => !!p.title,
        (p) => p.path,
        "indexable pages",
      ),
  },
  {
    id: "meta-description",
    category: "technical",
    title: "Every indexable page has a meta description",
    severity: "high",
    basis: "measured",
    weight: 2,
    why: "Search engines often use it as the snippet; without it they pick text themselves.",
    fix: 'Add <meta name="description"> written for this page (most CMS SEO plugins have a field).',
    run: ({ indexable }) =>
      share(
        indexable,
        (p) => !!p.description,
        (p) => p.path,
        "indexable pages",
      ),
  },
  {
    id: "canonical-self",
    category: "technical",
    title: "Canonical URL is absolute and points to the page itself",
    severity: "high",
    basis: "measured",
    weight: 3,
    why: "A missing or wrong canonical splits ranking signals or drops the page from the index.",
    fix: 'Emit <link rel="canonical"> with the absolute URL of this exact page.',
    run: ({ indexable, siteUrl }) =>
      share(
        indexable,
        (p) => {
          if (!p.canonical || !URL.canParse(p.canonical)) return false;
          const c = new URL(p.canonical);
          return c.host === new URL(siteUrl).host && trim(c.pathname) === trim(p.path);
        },
        (p) => `${p.path} -> ${p.canonical ?? "(none)"}`,
        "indexable pages",
      ),
  },
  {
    id: "html-lang",
    category: "technical",
    title: "<html> declares a language",
    severity: "medium",
    basis: "measured",
    weight: 1,
    why: "The lang attribute tells search engines and screen readers which language the page is in.",
    fix: 'Set <html lang="en"> (or the page\'s language) in the main layout.',
    run: ({ pages }) =>
      share(
        pages,
        (p) => !!p.lang,
        (p) => p.path,
        "pages",
      ),
  },
  {
    id: "broken-internal-links",
    category: "technical",
    title: "No broken internal links",
    severity: "critical",
    basis: "measured",
    weight: 4,
    why: "Links to missing pages waste crawl budget, leak authority and frustrate visitors.",
    fix: "Point the link at an existing page, or redirect the old URL (301) to its new address.",
    run: ({ pages, exists }) => {
      const broken: string[] = [];
      let pagesWithBroken = 0;
      for (const p of pages) {
        const bad = [...new Set(p.internalLinks)].filter((l) => exists(l) === false);
        if (bad.length) pagesWithBroken++;
        broken.push(...bad.map((l) => `${p.path} -> ${l}`));
      }
      if (pages.length === 0) return { ratio: null, evidence: "No pages to check." };
      return {
        ratio: (pages.length - pagesWithBroken) / pages.length,
        evidence: `${broken.length} broken links on ${pagesWithBroken} of ${pages.length} pages.`,
        affected: broken,
      };
    },
  },
  {
    id: "sitemap-valid-urls",
    category: "technical",
    title: "Sitemap lists only existing, indexable pages",
    severity: "critical",
    basis: "measured",
    weight: 2,
    why: "Sitemap URLs that 404 or say noindex send search engines mixed signals.",
    fix: "Remove the URL from the sitemap, or make the page exist and be indexable.",
    run: ({ sitemapPaths, byPath, exists }) => {
      if (!sitemapPaths) return { ratio: null, evidence: "No sitemap found." };
      return share(
        sitemapPaths.filter((path) => exists(path) !== undefined),
        (path) => exists(path) === true && !byPath.get(trim(path))?.noindex,
        (path) => path,
        "sitemap URLs",
      );
    },
  },
  {
    id: "sitemap-coverage",
    category: "technical",
    title: "Every indexable page is in the sitemap",
    severity: "medium",
    basis: "measured",
    weight: 2,
    why: "Pages missing from the sitemap are found later, or only through links.",
    fix: "Add the page to the sitemap (check the sitemap plugin's filter or exclude settings).",
    run: ({ sitemapPaths, indexable }) => {
      if (!sitemapPaths)
        return { ratio: 0, evidence: "No sitemap found.", affected: ["/sitemap.xml"] };
      const inSitemap = new Set(sitemapPaths.map(trim));
      return share(
        indexable,
        (p) => inSitemap.has(trim(p.path)),
        (p) => p.path,
        "indexable pages",
      );
    },
  },
  {
    id: "robots-txt",
    category: "technical",
    title: "robots.txt exists, allows crawling and names the sitemap",
    severity: "medium",
    basis: "measured",
    weight: 1,
    why: "Crawlers read robots.txt first; the Sitemap line helps them find every page.",
    fix: "Serve /robots.txt with User-agent: *, Allow: / and a Sitemap: line.",
    run: ({ robots }) => {
      if (!robots) return bool(false, "No robots.txt.", ["/robots.txt"]);
      const problems = [
        blocksSite(robots, "*") && "blocks every crawler",
        robots.sitemaps.length === 0 && "has no Sitemap line",
      ].filter((x): x is string => !!x);
      return bool(
        problems.length === 0,
        problems.length ? `robots.txt ${problems.join(" and ")}.` : "robots.txt is fine.",
        ["/robots.txt"],
      );
    },
  },

  // Content quality
  {
    id: "unique-titles",
    category: "content",
    title: "Titles are unique",
    severity: "high",
    basis: "measured",
    weight: 3,
    why: "Duplicate titles make pages compete with each other and look like duplicates.",
    fix: "Add the distinguishing detail (the place, product, topic or date) to each title.",
    run: ({ indexable }) => {
      const dup = duplicates(indexable, (p) => p.title);
      return share(
        indexable,
        (p) => !dup.has(p.path),
        (p) => p.path,
        "indexable pages",
      );
    },
  },
  {
    id: "unique-descriptions",
    category: "content",
    title: "Meta descriptions are unique",
    severity: "medium",
    basis: "measured",
    weight: 2,
    why: "Repeated descriptions are ignored and rewritten by search engines.",
    fix: "Write each description from the page's own facts: its numbers, names and answer.",
    run: ({ indexable }) => {
      const dup = duplicates(indexable, (p) => p.description);
      return share(
        indexable,
        (p) => !dup.has(p.path),
        (p) => p.path,
        "indexable pages",
      );
    },
  },
  {
    id: "title-length",
    category: "content",
    title: `Titles are ${TITLE_LENGTH[0]} to ${TITLE_LENGTH[1]} characters`,
    severity: "low",
    basis: "measured",
    weight: 1,
    why: "Long titles are cut off in results; very short ones say little.",
    fix: "Shorten or extend the title, keeping the main keyword first.",
    run: ({ indexable }) =>
      share(
        indexable.filter((p) => p.title),
        (p) => p.title!.length >= TITLE_LENGTH[0] && p.title!.length <= TITLE_LENGTH[1],
        (p) => `${p.path} (${p.title!.length})`,
        "titles",
      ),
  },
  {
    id: "description-length",
    category: "content",
    title: `Meta descriptions are ${DESCRIPTION_LENGTH[0]} to ${DESCRIPTION_LENGTH[1]} characters`,
    severity: "low",
    basis: "measured",
    weight: 1,
    why: "Descriptions outside this range are often cut off or replaced.",
    fix: "Rewrite the description to one or two full sentences.",
    run: ({ indexable }) =>
      share(
        indexable.filter((p) => p.description),
        (p) =>
          p.description!.length >= DESCRIPTION_LENGTH[0] &&
          p.description!.length <= DESCRIPTION_LENGTH[1],
        (p) => `${p.path} (${p.description!.length})`,
        "descriptions",
      ),
  },
  {
    id: "thin-content",
    category: "content",
    title: `Pages have at least ${THIN_WORDS} words of main text`,
    severity: "high",
    basis: "measured",
    weight: 3,
    why: "Thin pages rarely rank and give AI engines nothing to quote.",
    fix: "Add useful text (what the data means, tips, a short FAQ), or noindex the page.",
    run: ({ indexable }) =>
      share(
        indexable,
        (p) => p.wordCount >= THIN_WORDS,
        (p) => `${p.path} (${p.wordCount} words)`,
        "indexable pages",
      ),
  },
  {
    id: "duplicate-content",
    category: "content",
    title: "No two pages have the same main text",
    severity: "high",
    basis: "measured",
    weight: 3,
    why: "Identical pages are folded together; only one is shown, and not always the right one.",
    fix: "Make the pages differ in content, or canonicalize one to the other.",
    run: ({ indexable }) => {
      const dup = duplicates(indexable, (p) => (p.wordCount >= 50 ? p.textHash : null));
      return share(
        indexable,
        (p) => !dup.has(p.path),
        (p) => p.path,
        "indexable pages",
      );
    },
  },
  {
    id: "single-h1",
    category: "content",
    title: "Each page has exactly one <h1>",
    severity: "medium",
    basis: "measured",
    weight: 2,
    why: "One clear main heading tells readers and crawlers the topic of the page.",
    fix: "Keep one <h1>; turn the others into <h2>.",
    run: ({ indexable }) =>
      share(
        indexable,
        (p) => p.h1Count === 1,
        (p) => `${p.path} (${p.h1Count} h1)`,
        "indexable pages",
      ),
  },
  {
    id: "heading-order",
    category: "content",
    title: "Heading levels do not skip (h2 then h4)",
    severity: "low",
    basis: "measured",
    weight: 1,
    why: "A clean outline helps screen readers and helps AI engines split the page into sections.",
    fix: "Use the next level down (h2, then h3), and style it with classes if needed.",
    run: ({ indexable }) =>
      share(
        indexable,
        (p) => p.headingLevels.every((l, i) => i === 0 || l <= p.headingLevels[i - 1]! + 1),
        (p) => p.path,
        "indexable pages",
      ),
  },

  // GEO / AI readability
  {
    id: "ai-crawlers-allowed",
    category: "geo",
    title: "robots.txt lets AI search crawlers in",
    severity: "critical",
    basis: "measured",
    weight: 5,
    why: "A blocked crawler cannot read the site, so that engine cannot cite it.",
    fix: "Remove the Disallow: / for these user agents (also check Cloudflare's AI bot settings).",
    run: ({ robots }) => {
      if (!robots)
        return { ratio: 1, evidence: "No robots.txt, so nothing is blocked.", affected: [] };
      return share(
        AI_CRAWLERS,
        (bot) => !blocksSite(robots, bot),
        (bot) => bot,
        "AI crawlers",
      );
    },
  },
  {
    id: "llms-txt",
    category: "geo",
    title: "llms.txt describes the site for AI tools",
    severity: "low",
    basis: "measured",
    weight: 1,
    why: "Some AI tools read /llms.txt as a map of the site. Google does not use it for ranking.",
    fix: "Serve /llms.txt: what the site is, its main sections and where its data comes from (templates/llms.txt).",
    run: ({ llmsTxt }) =>
      bool(!!llmsTxt?.trim(), llmsTxt?.trim() ? "llms.txt is present." : "No llms.txt.", [
        "/llms.txt",
      ]),
  },
  {
    id: "question-headings",
    category: "geo",
    title: "Pages answer questions in headings or FAQ items",
    severity: "medium",
    basis: "inferred",
    weight: 2,
    why: "AI answers are built from passages that answer a question; question headings mark them.",
    fix: 'Add sections headed with the questions visitors ask ("How much does ... cost?", "When is ...?").',
    run: ({ indexable }) =>
      share(
        indexable,
        (p) => p.questionHeadings > 0,
        (p) => p.path,
        "indexable pages",
      ),
  },
  {
    id: "machine-readable-date",
    category: "geo",
    title: "Pages carry a machine-readable date",
    severity: "medium",
    basis: "measured",
    weight: 2,
    why: "Engines prefer fresh sources; a date in <time> or JSON-LD shows when the page was updated.",
    fix: 'Show the update date in <time datetime="YYYY-MM-DD">, or add dateModified to the JSON-LD.',
    run: ({ indexable }) =>
      share(
        indexable,
        (p) => p.hasDate,
        (p) => p.path,
        "indexable pages",
      ),
  },
  {
    id: "lists-or-tables",
    category: "geo",
    title: "Pages use lists or tables for facts",
    severity: "low",
    basis: "inferred",
    weight: 1,
    why: "Lists and tables are easy to extract and quote.",
    fix: "Show breakdowns, steps and comparisons as a list or table, not only in sentences.",
    run: ({ indexable }) =>
      share(
        indexable,
        (p) => p.hasListOrTable,
        (p) => p.path,
        "indexable pages",
      ),
  },
  {
    id: "descriptive-links",
    category: "geo",
    title: "Link texts say where they lead",
    severity: "low",
    basis: "measured",
    weight: 1,
    why: 'Search engines and AI agents read the link text to know the target; "click here" or "read more" says nothing about it.',
    fix: 'Write the destination in the link: "Lisbon trip cost" instead of "click here".',
    run: ({ indexable }) =>
      share(
        indexable,
        (p) => p.genericLinks.length === 0,
        (p) => `${p.path} ("${[...new Set(p.genericLinks)].slice(0, 3).join('", "')}")`,
        "indexable pages",
      ),
  },
  {
    id: "consistent-site-name",
    category: "geo",
    title: "The site name is the same on every page",
    severity: "low",
    basis: "measured",
    weight: 1,
    why: "One consistent name helps engines recognize the brand as an entity.",
    fix: "Set og:site_name from one constant, the same on every page.",
    run: ({ indexable }) => {
      const names = new Map<string, number>();
      for (const p of indexable) {
        const n = p.ogSiteName ?? "(none)";
        names.set(n, (names.get(n) ?? 0) + 1);
      }
      if (indexable.length === 0) return { ratio: null, evidence: "No pages to check." };
      const top = [...names.entries()].sort((a, b) => b[1] - a[1])[0]!;
      const result = share(
        indexable,
        (p) => (p.ogSiteName ?? "(none)") === top[0] && top[0] !== "(none)",
        (p) => `${p.path} (${p.ogSiteName ?? "none"})`,
        "indexable pages",
      );
      return { ...result, evidence: `${result.evidence} Main name: "${top[0]}".` };
    },
  },

  // Structured data
  {
    id: "jsonld-present",
    category: "structured",
    title: "Indexable pages have JSON-LD",
    severity: "high",
    basis: "measured",
    weight: 4,
    why: "Schema.org markup states facts (FAQ, place, breadcrumb) that engines can use directly.",
    fix: 'Add a <script type="application/ld+json"> block for the page (templates/jsonld.md).',
    run: ({ indexable }) =>
      share(
        indexable,
        (p) => p.jsonLdBlocks > 0,
        (p) => p.path,
        "indexable pages",
      ),
  },
  {
    id: "jsonld-valid",
    category: "structured",
    title: "JSON-LD parses and declares schema.org and a @type",
    severity: "critical",
    basis: "measured",
    weight: 3,
    why: "Markup that does not parse is ignored entirely.",
    fix: 'Fix the JSON; each block needs "@context": "https://schema.org" and a "@type".',
    run: ({ indexable }) =>
      share(
        indexable.filter((p) => p.jsonLdBlocks > 0),
        (p) => p.jsonLdInvalid === 0,
        (p) => p.path,
        "pages with JSON-LD",
      ),
  },
  {
    id: "home-website-org",
    category: "structured",
    title: "Home page declares WebSite or Organization",
    severity: "medium",
    basis: "measured",
    weight: 2,
    why: "It tells engines the site's name, URL and owner: the base of entity recognition.",
    fix: "Add WebSite and Organization JSON-LD (name, url, logo) to the home page.",
    run: ({ byPath }) => {
      const home = byPath.get("/");
      if (!home) return { ratio: null, evidence: "No home page found." };
      const ok = home.jsonLdTypes.some((t) => t === "WebSite" || t === "Organization");
      return bool(ok, `Home page types: ${home.jsonLdTypes.join(", ") || "none"}.`, ["/"]);
    },
  },
  {
    id: "breadcrumbs",
    category: "structured",
    title: "Inner pages have BreadcrumbList markup",
    severity: "low",
    basis: "measured",
    weight: 2,
    why: "Breadcrumbs show the site structure and appear in search results.",
    fix: "Add BreadcrumbList JSON-LD (Home > Section > Page).",
    run: ({ indexable }) =>
      share(
        indexable.filter((p) => p.path !== "/"),
        (p) => p.jsonLdTypes.includes("BreadcrumbList"),
        (p) => p.path,
        "inner pages",
      ),
  },
  {
    id: "open-graph",
    category: "structured",
    title: "Pages have og:title and og:image",
    severity: "medium",
    basis: "measured",
    weight: 2,
    why: "Shared links show a title and image; AI and social previews read these tags.",
    fix: 'Add <meta property="og:title"> and <meta property="og:image"> to every page.',
    run: ({ indexable }) =>
      share(
        indexable,
        (p) => p.ogTitle && p.ogImage,
        (p) => p.path,
        "indexable pages",
      ),
  },

  // Authority and trust
  {
    id: "about-page",
    category: "trust",
    title: "An About page explains who runs the site and how",
    severity: "high",
    basis: "measured",
    weight: 3,
    why: "Engines and readers look for who is behind the content (E-E-A-T).",
    fix: "Publish an About page with the method, the sources and who maintains the site.",
    run: ({ exists, config }) =>
      bool(exists(config.aboutPath) === true, `Looked for ${config.aboutPath}.`, [
        config.aboutPath,
      ]),
  },
  {
    id: "privacy-page",
    category: "trust",
    title: "A privacy page exists",
    severity: "medium",
    basis: "measured",
    weight: 2,
    why: "A basic trust signal, and required for analytics and affiliate programs.",
    fix: "Publish a privacy page and link it from the footer.",
    run: ({ exists, config }) =>
      bool(exists(config.privacyPath) === true, `Looked for ${config.privacyPath}.`, [
        config.privacyPath,
      ]),
  },
  {
    id: "disclosure",
    category: "trust",
    title: "Every page discloses affiliate links or ads in the footer",
    severity: "high",
    basis: "measured",
    weight: 3,
    why: "Affiliate programs, ad networks and consumer law require it, and it builds trust.",
    fix: "Put the disclosure sentence in the footer of the main layout.",
    run: ({ indexable, config }) => {
      if (!config.disclosure)
        return {
          ratio: null,
          evidence: "No disclosure required (disclosure is null in the config).",
        };
      const pattern = new RegExp(config.disclosure, "i");
      return share(
        indexable,
        (p) => pattern.test(p.footerText),
        (p) => p.path,
        "indexable pages",
      );
    },
  },
  {
    id: "organization-schema",
    category: "trust",
    title: "Organization markup names the publisher",
    severity: "medium",
    basis: "measured",
    weight: 3,
    why: "It ties the pages to one publisher that engines can recognize and trust.",
    fix: "Add Organization JSON-LD (name, url, logo) on the home and About pages.",
    run: ({ indexable, config }) => {
      const pages = indexable.filter((p) => p.jsonLdTypes.includes("Organization"));
      return bool(pages.length > 0, `Organization markup on ${pages.length} pages.`, [
        "/",
        config.aboutPath,
      ]);
    },
  },
  {
    id: "same-as",
    category: "trust",
    title: "Organization links its profiles (sameAs)",
    severity: "low",
    basis: "measured",
    weight: 2,
    why: "sameAs links (social profiles, Wikidata, directories) confirm the brand is one entity across the web.",
    fix: "Add sameAs with the site's public profiles to the Organization JSON-LD.",
    run: ({ indexable }) => {
      const n = indexable.filter((p) => p.hasSameAs).length;
      return bool(n > 0, `sameAs on ${n} pages.`, ["/"]);
    },
  },
  {
    id: "author",
    category: "trust",
    title: "Content names an author or editor",
    severity: "low",
    basis: "inferred",
    weight: 2,
    why: "Named, credible authors are an E-E-A-T signal, especially for advice, reviews and prices.",
    fix: 'Add author (Person or Organization) to the JSON-LD, or <meta name="author">.',
    run: ({ indexable }) => {
      const n = indexable.filter((p) => p.hasAuthor).length;
      return bool(n > 0, `Author on ${n} of ${indexable.length} pages.`, ["/"]);
    },
  },

  {
    id: "gsc-indexed",
    category: "technical",
    title: "Google has indexed the pages",
    severity: "high",
    basis: "measured",
    weight: 3,
    why: "A page that is not in Google's index cannot rank, and AI answers built on Google search cannot cite it.",
    fix: "Open the page in Search Console's URL Inspection. 'Discovered/Crawled - currently not indexed' usually means Google needs more links to the page or finds it too similar to others: link to it from hubs and make its content more specific.",
    run: ({ searchConsole }) => {
      if (!searchConsole) return { ratio: null, evidence: NO_GSC };
      return share(
        searchConsole.inspections,
        (i) => i.verdict === "PASS",
        (i) => `${i.path} (${i.coverageState ?? i.verdict})`,
        "inspected pages",
      );
    },
  },
  {
    id: "gsc-canonical",
    category: "technical",
    title: "Google keeps our canonical URL",
    severity: "medium",
    basis: "measured",
    weight: 2,
    why: "When Google picks another canonical, it treats the page as a duplicate and ranks the other one.",
    fix: "Make the page clearly different from the one Google chose, or link and redirect consistently to one URL.",
    run: ({ searchConsole }) => {
      if (!searchConsole) return { ratio: null, evidence: NO_GSC };
      const both = searchConsole.inspections.filter((i) => i.googleCanonical && i.userCanonical);
      return share(
        both,
        (i) => trim(i.googleCanonical!) === trim(i.userCanonical!),
        (i) => `${i.path} -> ${i.googleCanonical}`,
        "indexed pages inspected",
      );
    },
  },
  {
    id: "gsc-sitemap",
    category: "technical",
    title: "Sitemap submitted to Google and read without errors",
    severity: "medium",
    basis: "measured",
    weight: 1,
    why: "A submitted sitemap is how Google learns of new pages quickly and reports their indexing.",
    fix: "In Search Console > Sitemaps, submit the sitemap (sitemap.xml or sitemap-index.xml); fix any errors it reports.",
    run: ({ searchConsole, siteUrl }) => {
      const sitemaps = searchConsole?.sitemaps;
      if (!sitemaps) return { ratio: null, evidence: NO_GSC };
      if (sitemaps.length === 0)
        return bool(false, "No sitemap is submitted in Search Console.", [
          `${siteUrl.replace(/\/$/, "")}/sitemap.xml`,
        ]);
      const bad = sitemaps.filter((m) => m.errors > 0 || !m.lastDownloaded);
      return bool(
        bad.length === 0,
        `${sitemaps.length - bad.length} of ${sitemaps.length} submitted sitemaps read without errors.`,
        bad.map((m) => `${m.path} (${m.lastDownloaded ? `${m.errors} errors` : "not read yet"})`),
      );
    },
  },
  {
    id: "gsc-ctr",
    category: "content",
    title: "Pages on Google's first page get their share of clicks",
    severity: "medium",
    basis: "inferred",
    weight: 2,
    why: "A low click rate at a good position means the title and description in the results do not convince.",
    fix: "Rewrite the title and meta description to promise what the page answers (the number, the date, the place).",
    run: ({ searchConsole }) => {
      if (!searchConsole) return { ratio: null, evidence: NO_GSC };
      const ranked = searchConsole.pages.filter(
        (p) => p.impressions >= MIN_IMPRESSIONS && p.position <= 10,
      );
      if (ranked.length === 0)
        return {
          ratio: null,
          evidence: `No page has ${MIN_IMPRESSIONS}+ impressions on Google's first page yet.`,
        };
      return share(
        ranked,
        (p) => p.ctr >= expectedCtr(p.position) / 2,
        (p) =>
          `${p.path} (${(p.ctr * 100).toFixed(1)}% at position ${p.position}, ${p.impressions} impressions)`,
        `pages with ${MIN_IMPRESSIONS}+ impressions in the top 10`,
      );
    },
  },
  // Performance and accessibility: from the HTML, then PageSpeed Insights on a sample of live pages
  {
    id: "viewport",
    category: "performance",
    title: "Pages set a mobile viewport",
    severity: "high",
    basis: "measured",
    weight: 2,
    why: "Without it, mobile browsers render a zoomed-out desktop page: Google indexes mobile first.",
    fix: '<meta name="viewport" content="width=device-width, initial-scale=1">.',
    run: ({ pages }) =>
      share(
        pages,
        (p) => p.hasViewport,
        (p) => p.path,
        "pages",
      ),
  },
  {
    id: "image-alt",
    category: "performance",
    title: "Images have alt text",
    severity: "medium",
    basis: "measured",
    weight: 3,
    why: "Alt text describes images to screen readers and to search and AI engines.",
    fix: 'Add alt with a short description, or alt="" for decorative images.',
    run: ({ pages }) =>
      share(
        pages.filter((p) => p.images > 0),
        (p) => p.imagesMissingAlt === 0,
        (p) => `${p.path} (${p.imagesMissingAlt} of ${p.images})`,
        "pages with images",
      ),
  },
  {
    id: "image-dimensions",
    category: "performance",
    title: "Images have width and height",
    severity: "low",
    basis: "measured",
    weight: 2,
    why: "Known sizes stop the layout jumping while images load (CLS, a Core Web Vital).",
    fix: "Set width and height attributes on each <img>.",
    run: ({ pages }) =>
      share(
        pages.filter((p) => p.images > 0),
        (p) => p.imagesMissingSize === 0,
        (p) => `${p.path} (${p.imagesMissingSize} of ${p.images})`,
        "pages with images",
      ),
  },
  {
    id: "accessible-names",
    category: "performance",
    title: "Links, buttons and form fields have a name",
    severity: "medium",
    basis: "measured",
    weight: 3,
    why: "Screen readers and AI agents that browse the page (Lighthouse's agentic browsing audit) find a control by its name: an icon-only button or an unlabeled field is invisible to them.",
    fix: 'Give icon-only buttons and links an aria-label ("Search the site"), and each field a <label for> or aria-label.',
    run: ({ pages }) =>
      share(
        pages,
        (p) => p.unnamedControls.length === 0,
        (p) =>
          `${p.path} (${p.unnamedControls.length}: ${[...new Set(p.unnamedControls)].slice(0, 3).join(" ")})`,
        "pages",
      ),
  },
  {
    id: "list-structure",
    category: "performance",
    title: "Lists are well formed",
    severity: "low",
    basis: "measured",
    weight: 1,
    why: "A <li> outside a list, or a <div> directly inside a <ul>, breaks the list for screen readers and for agents reading the accessibility tree.",
    fix: "Put each <li> directly inside a <ul> or <ol>, and only <li> elements directly inside lists.",
    run: ({ pages }) =>
      share(
        pages,
        (p) => p.invalidListItems === 0,
        (p) => `${p.path} (${p.invalidListItems})`,
        "pages",
      ),
  },
  {
    id: "html-size",
    category: "performance",
    title: `HTML is under ${MAX_HTML_BYTES / 1000} KB`,
    severity: "medium",
    basis: "measured",
    weight: 2,
    why: "Heavy HTML is slower to download and parse, especially on mobile.",
    fix: "Move repeated data out of the page (load it from one shared file), and trim inline SVG, CSS and scripts.",
    run: ({ pages }) =>
      share(
        pages,
        (p) => p.htmlBytes <= MAX_HTML_BYTES,
        (p) => `${p.path} (${Math.round(p.htmlBytes / 1000)} KB)`,
        "pages",
      ),
  },
  {
    id: "blocking-scripts",
    category: "performance",
    title: "No render-blocking scripts in <head>",
    severity: "low",
    basis: "measured",
    weight: 1,
    why: "A script without async or defer stops the page from rendering until it loads.",
    fix: "Add defer or async to the <script src> tag.",
    run: ({ pages }) =>
      share(
        pages,
        (p) => p.blockingScripts === 0,
        (p) => p.path,
        "pages",
      ),
  },
  {
    id: "lighthouse-performance",
    category: "performance",
    title: `Lighthouse mobile performance is ${GOOD.score} or more`,
    severity: "high",
    basis: "measured",
    weight: 3,
    why: "Speed is a ranking signal, and slow pages lose visitors before they see the content.",
    fix: "Open the page in PageSpeed Insights and work through its top opportunities (images, scripts, fonts).",
    run: ({ pageSpeed }) =>
      lab(
        pageSpeed,
        "performance",
        (v) => v >= GOOD.score,
        (v) => `score ${v}`,
      ),
  },
  {
    id: "lab-lcp",
    category: "performance",
    title: `Main content shows within ${GOOD.lcpMs / 1000} s (lab, mobile)`,
    severity: "medium",
    basis: "measured",
    weight: 2,
    why: "Largest Contentful Paint is a Core Web Vital: how long until the page looks ready.",
    fix: "Shrink or preload the largest image or text block, and cut render-blocking CSS and fonts.",
    run: ({ pageSpeed }) =>
      lab(
        pageSpeed,
        "lcpMs",
        (v) => v <= GOOD.lcpMs,
        (v) => `${(v / 1000).toFixed(1)} s`,
      ),
  },
  {
    id: "lab-cls",
    category: "performance",
    title: `Layout shift is under ${GOOD.cls} (lab, mobile)`,
    severity: "medium",
    basis: "measured",
    weight: 1,
    why: "Cumulative Layout Shift is a Core Web Vital: content jumping while it loads causes misclicks.",
    fix: "Reserve space for images, embeds, ads and late-loading widgets (width, height, min-height).",
    run: ({ pageSpeed }) =>
      lab(
        pageSpeed,
        "cls",
        (v) => v <= GOOD.cls,
        (v) => `CLS ${v}`,
      ),
  },
  {
    id: "lighthouse-accessibility",
    category: "performance",
    title: `Lighthouse accessibility is ${GOOD.score} or more`,
    severity: "medium",
    basis: "measured",
    weight: 2,
    why: "Accessible pages work for everyone, and their clear structure helps crawlers too.",
    fix: "Open the page in PageSpeed Insights and fix the failed accessibility audits (contrast, labels, names).",
    run: ({ pageSpeed }) =>
      lab(
        pageSpeed,
        "accessibility",
        (v) => v >= GOOD.score,
        (v) => `score ${v}`,
      ),
  },
  {
    id: "core-web-vitals",
    category: "performance",
    title: "Real visitors get good Core Web Vitals",
    severity: "high",
    basis: "measured",
    weight: 3,
    why: "Google ranks with field data from real Chrome users (LCP, CLS, INP), not with lab tests.",
    fix: "Find the failing metric in PageSpeed Insights (top section, real users) and fix it; field data takes 28 days to update.",
    run: ({ pageSpeed }) => fieldVitals(pageSpeed),
  },
];

type LabMetric = keyof NonNullable<PageSpeedPage["lab"]>;

/** Share of tested pages whose lab metric is good. */
function lab(
  file: PageSpeedFile | null | undefined,
  metric: LabMetric,
  good: (v: number) => boolean,
  show: (v: number) => string,
): Outcome {
  if (!file) return { ratio: null, evidence: "PageSpeed Insights was not run this time." };
  const tested = file.pages.flatMap((p) => {
    const v = p.lab?.[metric];
    return v == null ? [] : [{ path: p.path, v }];
  });
  return share(
    tested,
    (t) => good(t.v),
    (t) => `${t.path} (${show(t.v)})`,
    "pages tested on mobile",
  );
}

/** Real-visitor data: each page that has its own, plus the whole site's when a page has none. */
function fieldVitals(file: PageSpeedFile | null | undefined): Outcome {
  if (!file) return { ratio: null, evidence: "PageSpeed Insights was not run this time." };
  const seen = new Set<string>();
  const items = file.pages.flatMap((p) => {
    if (!p.field) return [];
    const label = p.field.source === "page" ? p.path : "whole site";
    if (seen.has(label)) return [];
    seen.add(label);
    return [{ label, ...p.field }];
  });
  if (items.length === 0)
    return {
      ratio: null,
      evidence: "Not enough Chrome visits yet for real-user data (Chrome UX Report).",
    };
  const bad = (i: (typeof items)[number]) =>
    [
      i.lcpMs !== null && i.lcpMs > GOOD.lcpMs && `LCP ${(i.lcpMs / 1000).toFixed(1)} s`,
      i.cls !== null && i.cls > GOOD.cls && `CLS ${i.cls}`,
      i.inpMs !== null && i.inpMs > GOOD.inpMs && `INP ${i.inpMs} ms`,
    ].filter(Boolean);
  return share(
    items,
    (i) => bad(i).length === 0,
    (i) => `${i.label} (${bad(i).join(", ")})`,
    "real-user reports",
  );
}

interface Context extends SiteInput {
  indexable: PageFacts[];
  byPath: Map<string, PageFacts>;
  robots: ReturnType<typeof parseRobots> | null;
  sitemapPaths: string[] | null;
}

function status(ratio: number | null): Status {
  if (ratio === null) return "unknown";
  if (ratio === 1) return "pass";
  return ratio >= 0.9 ? "warn" : "fail";
}

/** Every check id, for the config's skipChecks and the docs. */
export const CHECK_IDS: readonly string[] = CHECKS.map((c) => c.id);

/** The checks as a Markdown table: id, category, severity, title. */
export function checksTable(): string {
  const rows = CHECKS.map(
    (c) =>
      `| \`${c.id}\` | ${CATEGORIES[c.category].label} | ${c.severity} | ${c.title.replaceAll("|", "\\|").replace(/<[^>]+>/g, (tag) => `\`${tag}\``)} |`,
  );
  return [
    "| Check | Category | Severity | What passes |",
    "| --- | --- | --- | --- |",
    ...rows,
  ].join("\n");
}

/** Runs every check and scores the site. */
export function auditSite(input: SiteInput): AuditReport {
  const indexable = input.pages.filter((p) => !p.noindex && p.path !== "/404");
  const ctx: Context = {
    ...input,
    indexable,
    byPath: new Map(input.pages.map((p) => [trim(p.path), p])),
    robots: input.robotsTxt === null ? null : parseRobots(input.robotsTxt),
    sitemapPaths: input.sitemapUrls?.map((u) => new URL(u).pathname) ?? null,
  };

  const skipped = new Set(input.config.skipChecks);
  const active = CHECKS.filter((k) => !skipped.has(k.id));
  const weightOf = (c: CategoryId) =>
    active.filter((k) => k.category === c).reduce((sum, k) => sum + k.weight, 0);

  const checks: CheckResult[] = active.map(({ run, ...def }) => {
    const out = run(ctx);
    const points = (CATEGORIES[def.category].points * def.weight) / weightOf(def.category);
    const affected = out.affected ?? [];
    return {
      ...def,
      status: status(out.ratio),
      ratio: out.ratio,
      evidence: out.evidence,
      affected: affected.slice(0, MAX_AFFECTED),
      affectedCount: affected.length,
      points,
      earned: out.ratio === null ? 0 : points * out.ratio,
    };
  });

  const categories = (Object.keys(CATEGORIES) as CategoryId[]).map((id): CategoryScore => {
    const measured = checks.filter((c) => c.category === id && c.ratio !== null);
    const available = measured.reduce((s, c) => s + c.points, 0);
    const earned = measured.reduce((s, c) => s + c.earned, 0);
    return {
      id,
      label: CATEGORIES[id].label,
      points: CATEGORIES[id].points,
      available: round1(available),
      earned: round1(earned),
      score: available > 0 ? Math.round((earned / available) * 100) : null,
    };
  });

  const available = checks.filter((c) => c.ratio !== null).reduce((s, c) => s + c.points, 0);
  const earned = checks.reduce((s, c) => s + c.earned, 0);

  return {
    score: available > 0 ? Math.round((earned / available) * 100) : null,
    measuredPoints: round1(available),
    pages: input.pages.length,
    indexablePages: indexable.length,
    categories,
    checks: checks.map((c) => ({ ...c, points: round1(c.points), earned: round1(c.earned) })),
    search: input.searchConsole
      ? {
          startDate: input.searchConsole.startDate,
          endDate: input.searchConsole.endDate,
          ...input.searchConsole.totals,
          pagesSeen: input.searchConsole.pages.length,
          indexablePages: indexable.length,
        }
      : null,
  };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
