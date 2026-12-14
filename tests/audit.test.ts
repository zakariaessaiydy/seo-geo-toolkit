import { describe, expect, it } from "vitest";
import {
  AI_CRAWLERS,
  analyzePage,
  auditSite,
  blocksSite,
  buildExists,
  CHECK_IDS,
  checksTable,
  pagePath,
  parseRedirects,
  parseRobots,
  resolvesTo,
  type CheckResult,
  type SiteInput,
} from "../src/audit.ts";
import type { PageSpeedFile, PageSpeedPage, SearchConsoleFile } from "../src/schemas.ts";

const SITE = "https://example.com";
const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");

/** A page that passes every per-page check, with parts overridable. */
function page(path: string, o: { head?: string; body?: string; title?: string } = {}): string {
  const title = o.title ?? `Trip page ${path} title`;
  return `<!doctype html><html lang="en"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width">
    <title>${title}</title>
    <meta name="description" content="A description of ${path} that is long enough to pass the check.">
    <link rel="canonical" href="${SITE}${path}">
    <meta property="og:title" content="${title}"><meta property="og:image" content="${SITE}/og.jpg">
    <meta property="og:site_name" content="Example Site">
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"BreadcrumbList","itemListElement":[]}</script>
    ${o.head ?? ""}
  </head><body><header><nav><a href="/">Home</a></nav></header>
    <main>${o.body ?? `<h1>${path}</h1><h2>How much does it cost?</h2><p>${path} ${words(200)}</p><ul><li>x</li></ul><img src="/a.jpg" alt="A" width="1" height="1"><time datetime="2026-12-01">1 Dec</time>`}</main>
    <footer>We may earn a commission. <a href="/about">About</a></footer>
  </body></html>`;
}

const CONFIG: SiteInput["config"] = {
  aboutPath: "/about",
  privacyPath: "/privacy",
  disclosure: "affiliate|commission",
  skipChecks: [],
};

function site(
  pages: Record<string, string>,
  over: Partial<SiteInput> & { redirects?: string } = {},
): SiteInput {
  const files = new Set(
    Object.keys(pages).map((p) => (p === "/" ? "index.html" : `${p.slice(1)}.html`)),
  );
  const { redirects, ...rest } = over;
  return {
    siteUrl: SITE,
    pages: Object.entries(pages).map(([p, html]) => analyzePage(p, html, SITE)),
    exists: buildExists(files, parseRedirects(redirects ?? "")),
    robotsTxt: `User-agent: *\nAllow: /\nSitemap: ${SITE}/sitemap-index.xml\n`,
    llmsTxt: "# Example Site",
    sitemapUrls: Object.keys(pages).map((p) => `${SITE}${p}`),
    config: CONFIG,
    ...rest,
  };
}

/** A PageSpeed page with good lab and field results, parts overridable. */
const psPage = (path: string, o: Partial<PageSpeedPage> = {}): PageSpeedPage => ({
  path,
  lab: { performance: 95, accessibility: 100, lcpMs: 1800, cls: 0.01, tbtMs: 50 },
  field: { source: "origin", lcpMs: 2000, cls: 0.02, inpMs: 120 },
  ...o,
});
const psFile = (...pages: PageSpeedPage[]): PageSpeedFile => ({
  fetchedAt: "2026-12-07T03:30:00.000Z",
  strategy: "mobile",
  pages,
});

const inspection = (path: string, o: Partial<SearchConsoleFile["inspections"][0]> = {}) => ({
  path,
  verdict: "PASS",
  coverageState: "Submitted and indexed",
  googleCanonical: `${SITE}${path}`,
  userCanonical: `${SITE}${path}`,
  lastCrawlTime: "2026-12-01T00:00:00Z",
  ...o,
});
const gsc = (o: Partial<SearchConsoleFile> = {}): SearchConsoleFile => ({
  fetchedAt: "2026-12-07T03:40:00.000Z",
  property: "sc-domain:example.com",
  startDate: "2026-11-07",
  endDate: "2026-12-04",
  totals: { clicks: 80, impressions: 2000, ctr: 0.04, position: 14.2 },
  pages: [{ path: "/", clicks: 80, impressions: 1000, ctr: 0.08, position: 3 }],
  inspections: [inspection("/"), inspection("/about")],
  inspectionFailures: 0,
  sitemaps: [
    {
      path: `${SITE}/sitemap-index.xml`,
      lastDownloaded: "2026-12-05T00:00:00Z",
      isPending: false,
      errors: 0,
      warnings: 0,
    },
  ],
  ...o,
});

const check = (r: ReturnType<typeof auditSite>, id: string): CheckResult =>
  r.checks.find((c) => c.id === id)!;

describe("analyzePage", () => {
  it("reads the head, headings, links, images and JSON-LD", () => {
    const html = page("/trip-cost/a-to-b", {
      head: `<script src="/x.js"></script><script defer src="/y.js"></script>
        <script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","sameAs":["https://pinterest.com/x"]}</script>
        <script type="application/ld+json">{not json</script>`,
      body: `<h1>A</h1><h3>Skipped</h3><dl><dt>What is the cheapest month?</dt><dd>May</dd></dl>
        <a href="/about">a</a><a href="paris?x=1#top">rel</a><a href="https://example.com/x">abs</a>
        <a href="https://other.com/y">ext</a><a href="#top">hash</a><a href="mailto:a@b.c">m</a>
        <img src="a.jpg" alt="A" width="1" height="1"><img src="b.jpg">`,
    });
    const f = analyzePage("/trip-cost/a-to-b", html, SITE);
    expect(f.title).toBe("Trip page /trip-cost/a-to-b title");
    expect(f.canonical).toBe(`${SITE}/trip-cost/a-to-b`);
    expect(f.lang).toBe("en");
    expect(f.noindex).toBe(false);
    expect(f.headingLevels).toEqual([1, 3]);
    expect(f.questionHeadings).toBe(1);
    expect(f.internalLinks).toEqual(["/", "/about", "/trip-cost/paris", "/x", "/about"]);
    expect([f.images, f.imagesMissingAlt, f.imagesMissingSize]).toEqual([2, 1, 1]);
    expect([f.jsonLdBlocks, f.jsonLdInvalid]).toEqual([3, 1]);
    expect(f.jsonLdTypes).toEqual(["BreadcrumbList", "Organization"]);
    expect(f.hasSameAs).toBe(true);
    expect(f.blockingScripts).toBe(1);
    expect(f.hasDate).toBe(false);
  });

  it("counts a hero header inside <main> as content", () => {
    const html = page("/a", {
      body: "<header><h1>Hi there</h1></header><nav>skip me</nav><p>one</p>",
    });
    expect(analyzePage("/a", html, SITE).wordCount).toBe(3);
  });

  it("counts main text without the header, nav and footer", () => {
    const f = analyzePage("/a", page("/a", { body: "<h1>Hi</h1><p>one two three</p>" }), SITE);
    expect(f.wordCount).toBe(4);
    expect(f.footerText).toMatch(/commission/);
  });

  it("sees noindex", () => {
    const f = analyzePage(
      "/a",
      page("/a", { head: '<meta name="robots" content="noindex">' }),
      SITE,
    );
    expect(f.noindex).toBe(true);
  });

  it("finds links, buttons and fields without an accessible name", () => {
    const body = `<h1>Controls</h1>
      <button class="menu icon"><svg aria-hidden="true"><path d="M0"/></svg></button>
      <button aria-label="Search the site"><svg><path d="M0"/></svg></button>
      <button><span aria-hidden="true">×</span></button>
      <button><span aria-hidden="true">×</span><span class="sr-only">Close</span></button>
      <a href="/cart"><img src="/cart.svg" alt=""></a>
      <a href="/home"><img src="/logo.svg" alt="Home"></a>
      <a href="/x" title="Profile"></a>
      <span id="lbl">Budget</span><input id="budget" aria-labelledby="lbl">
      <label for="from">From</label><input id="from">
      <label>To <select><option>Rome</option></select></label>
      <input type="search" placeholder="Search a city">
      <input type="text" id="nameless">
      <input type="hidden" name="token"><input type="submit">
      <template><button></button></template><div hidden><a href="/y"></a></div>`;
    const f = analyzePage("/c", page("/c", { body }), SITE);
    expect(f.unnamedControls).toEqual(["<button.menu>", "<button>", "<a>", "<input#nameless>"]);
  });

  it("finds broken lists and generic link texts", () => {
    const body = `<h1>Lists</h1>
      <ul><li>ok</li><div>not an item</div><li><a href="/rome">Rome trip cost</a></li></ul>
      <div><li>orphan</li></div>
      <ol><li><a href="/a">Read more</a></li><li><a href="/b"> click  here </a></li></ol>`;
    const f = analyzePage("/l", page("/l", { body }), SITE);
    expect(f.invalidListItems).toBe(2);
    expect(f.genericLinks).toEqual(["Read more", "click here"]);
    const r = auditSite(site({ "/": page("/"), "/l": page("/l", { body }) }));
    expect(check(r, "list-structure").affected).toEqual(["/l (2)"]);
    expect(check(r, "descriptive-links").affected).toEqual(['/l ("Read more", "click here")']);
  });
});

describe("helpers", () => {
  it("maps dist files to paths", () => {
    expect(pagePath("index.html")).toBe("/");
    expect(pagePath("about.html")).toBe("/about");
    expect(pagePath("trip-cost/a-to-b.html")).toBe("/trip-cost/a-to-b");
    expect(pagePath("x/index.html")).toBe("/x/");
  });

  it("resolves paths the way Cloudflare serves a static build", () => {
    const files = new Set(["index.html", "about.html", "x/index.html", "og/a.jpg"]);
    for (const p of ["/", "/about", "/about.html", "/x", "/x/", "/og/a.jpg"])
      expect(resolvesTo(p, files), p).toBe(true);
    for (const p of ["/missing", "/about/", "/og/b.jpg"])
      expect(resolvesTo(p, files), p).toBe(false);
  });

  it("reads robots.txt groups, with a named group overriding *", () => {
    const robots = parseRobots(
      "# x\nUser-agent: GPTBot\nUser-agent: CCBot\nDisallow: /\n\nUser-agent: *\nAllow: /\nSitemap: https://a/s.xml",
    );
    expect(robots.sitemaps).toEqual(["https://a/s.xml"]);
    expect(blocksSite(robots, "GPTBot")).toBe(true);
    expect(blocksSite(robots, "ccbot")).toBe(true);
    expect(blocksSite(robots, "ClaudeBot")).toBe(false);
    expect(blocksSite(parseRobots("User-agent: *\nDisallow: /"), "ClaudeBot")).toBe(true);
    expect(blocksSite(parseRobots("User-agent: *\nDisallow:"), "ClaudeBot")).toBe(false);
  });

  it("reads _redirects sources and splats", () => {
    expect(parseRedirects("# c\n/fr/a/* /a 301\n/fr/a /a 301\n")).toEqual([
      { from: "/fr/a/", splat: true },
      { from: "/fr/a", splat: false },
    ]);
  });
});

describe("auditSite", () => {
  const good = { "/": page("/"), "/about": page("/about"), "/privacy": page("/privacy") };

  it("scores a clean site on every per-page check", () => {
    const r = auditSite(site(good, { pageSpeed: psFile(psPage("/")), searchConsole: gsc() }));
    for (const id of [
      "title-present",
      "canonical-self",
      "broken-internal-links",
      "sitemap-valid-urls",
      "unique-titles",
      "thin-content",
      "ai-crawlers-allowed",
      "jsonld-valid",
      "disclosure",
      "accessible-names",
      "list-structure",
      "descriptive-links",
    ])
      expect(check(r, id).status, id).toBe("pass");
    expect(r.measuredPoints).toBe(100);
    expect(r.score).toBeGreaterThan(0);
    expect(r.score).toBeLessThanOrEqual(100);
  });

  it("finds broken links but follows redirects", () => {
    const pages = {
      ...good,
      "/a": page("/a", { body: `<a href="/gone">x</a><a href="/fr/old/z">y</a>` }),
    };
    const r = auditSite(site(pages, { redirects: "/fr/old/* /a 301" }));
    const c = check(r, "broken-internal-links");
    expect(c.affected).toEqual(["/a -> /gone"]);
    expect(c.ratio).toBe(3 / 4);
  });

  it("flags duplicate titles, thin pages and noindex pages in the sitemap", () => {
    const pages = {
      ...good,
      "/a": page("/a", { title: "Same title here" }),
      "/b": page("/b", { title: "Same title here", body: "<h1>b</h1><p>short</p>" }),
      "/hidden": page("/hidden", { head: '<meta name="robots" content="noindex">' }),
    };
    const r = auditSite(site(pages));
    expect(check(r, "unique-titles").affected).toEqual(["/a", "/b"]);
    expect(check(r, "thin-content").affected).toEqual(["/b (2 words)"]);
    expect(check(r, "sitemap-valid-urls").affected).toEqual(["/hidden"]);
    expect(r.indexablePages).toBe(5);
  });

  it("finds AI crawlers blocked in robots.txt", () => {
    const r = auditSite(site(good, { robotsTxt: "User-agent: GPTBot\nDisallow: /\n" }));
    const c = check(r, "ai-crawlers-allowed");
    expect(c.affected).toEqual(["GPTBot"]);
    expect(c.ratio).toBe((AI_CRAWLERS.length - 1) / AI_CRAWLERS.length);
    expect(check(r, "robots-txt").status).toBe("fail");
  });

  it("leaves checks without data out of the score instead of failing them", () => {
    // No pages with images and no JSON-LD to validate: nothing to measure.
    const bare = (p: string) =>
      page(p)
        .replace(/<script type="application\/ld\+json">.*?<\/script>/, "")
        .replace(/<img [^>]*>/, "");
    const r = auditSite(site({ "/": bare("/"), "/about": bare("/about") }, { sitemapUrls: null }));
    for (const id of ["jsonld-valid", "image-alt", "image-dimensions", "sitemap-valid-urls"]) {
      expect(check(r, id).status, id).toBe("unknown");
      expect(check(r, id).earned).toBe(0);
    }
    expect(r.measuredPoints).toBeLessThan(100);
    const total = r.checks.filter((c) => c.ratio !== null).reduce((s, c) => s + c.earned, 0);
    // The report's points are rounded to 0.1; the score comes from the exact ones.
    expect(Math.abs(r.score! - (total / r.measuredPoints) * 100)).toBeLessThanOrEqual(1);
  });

  it("gives every check an explanation and caps the affected list", () => {
    const many = Object.fromEntries(
      Array.from({ length: 30 }, (_, i) => [
        `/p${i}`,
        page(`/p${i}`, { title: "Same title here" }),
      ]),
    );
    const r = auditSite(site(many));
    const c = check(r, "unique-titles");
    expect(c.affected).toHaveLength(20);
    expect(c.affectedCount).toBe(30);
    for (const k of r.checks) {
      expect(k.why, k.id).toBeTruthy();
      expect(k.fix, k.id).toBeTruthy();
      expect(k.evidence, k.id).toBeTruthy();
    }
  });

  it("gives each category its points", () => {
    const r = auditSite(site(good));
    expect(r.categories.map((c) => c.points)).toEqual([20, 20, 20, 15, 15, 10]);
    const byCategory = (id: string) =>
      r.checks.filter((c) => c.category === id).reduce((s, c) => s + c.points, 0);
    for (const c of r.categories) expect(byCategory(c.id)).toBeCloseTo(c.points, 0);
  });
});

describe("PageSpeed checks", () => {
  const good = { "/": page("/"), "/about": page("/about") };
  const ids = [
    "lighthouse-performance",
    "lab-lcp",
    "lab-cls",
    "lighthouse-accessibility",
    "core-web-vitals",
  ];

  it("are unknown, and left out of the score, when PageSpeed was not run", () => {
    const r = auditSite(site(good));
    for (const id of ids) expect(check(r, id).status, id).toBe("unknown");
    const unknown = r.checks.filter((c) => c.ratio === null).reduce((s, c) => s + c.points, 0);
    expect(r.measuredPoints).toBeCloseTo(100 - unknown, 0);
  });

  it("pass on good lab and field results", () => {
    const r = auditSite(site(good, { pageSpeed: psFile(psPage("/"), psPage("/about")) }));
    for (const id of ids) expect(check(r, id).status, id).toBe("pass");
    expect(check(r, "lab-lcp").evidence).toBe("2 of 2 pages tested on mobile pass.");
  });

  it("list the slow pages with their values", () => {
    const slow = psPage("/trip-cost", {
      lab: { performance: 61, accessibility: 88, lcpMs: 4200, cls: 0.25, tbtMs: 900 },
    });
    const r = auditSite(site(good, { pageSpeed: psFile(psPage("/"), slow) }));
    expect(check(r, "lighthouse-performance")).toMatchObject({
      status: "fail",
      ratio: 0.5,
      affected: ["/trip-cost (score 61)"],
    });
    expect(check(r, "lab-lcp").affected).toEqual(["/trip-cost (4.2 s)"]);
    expect(check(r, "lab-cls").affected).toEqual(["/trip-cost (CLS 0.25)"]);
    expect(check(r, "lighthouse-accessibility").affected).toEqual(["/trip-cost (score 88)"]);
  });

  it("skip pages whose test failed", () => {
    const failed = psPage("/x", { error: "HTTP 500", lab: null, field: null });
    const r = auditSite(site(good, { pageSpeed: psFile(psPage("/"), failed) }));
    expect(check(r, "lighthouse-performance").evidence).toBe("1 of 1 pages tested on mobile pass.");
  });

  it("count the whole site's real-user data once, and each page's own", () => {
    const own = psPage("/a", {
      field: { source: "page", lcpMs: 3100, cls: 0.02, inpMs: 350 },
    });
    const r = auditSite(site(good, { pageSpeed: psFile(psPage("/"), psPage("/b"), own) }));
    expect(check(r, "core-web-vitals")).toMatchObject({
      ratio: 0.5,
      evidence: "1 of 2 real-user reports pass.",
      affected: ["/a (LCP 3.1 s, INP 350 ms)"],
    });
  });

  it("leave real-user data unknown when Chrome has not enough visits", () => {
    const r = auditSite(site(good, { pageSpeed: psFile(psPage("/", { field: null })) }));
    expect(check(r, "core-web-vitals").status).toBe("unknown");
    expect(check(r, "lighthouse-performance").status).toBe("pass");
  });
});

describe("Search Console checks", () => {
  const good = { "/": page("/"), "/about": page("/about") };
  const ids = ["gsc-indexed", "gsc-canonical", "gsc-sitemap", "gsc-ctr"];

  it("are unknown without Search Console data, and the report has no search totals", () => {
    const r = auditSite(site(good));
    for (const id of ids) expect(check(r, id).status, id).toBe("unknown");
    expect(r.search).toBeNull();
  });

  it("pass on an indexed site, and the report carries the search totals", () => {
    const r = auditSite(site(good, { searchConsole: gsc() }));
    for (const id of ids) expect(check(r, id).status, id).toBe("pass");
    expect(r.search).toEqual({
      startDate: "2026-11-07",
      endDate: "2026-12-04",
      clicks: 80,
      impressions: 2000,
      ctr: 0.04,
      position: 14.2,
      pagesSeen: 1,
      indexablePages: 2,
    });
  });

  it("list pages Google has not indexed, or indexed under another URL", () => {
    const r = auditSite(
      site(good, {
        searchConsole: gsc({
          inspections: [
            inspection("/"),
            inspection("/a", {
              verdict: "NEUTRAL",
              coverageState: "Discovered - currently not indexed",
              googleCanonical: null,
            }),
            inspection("/b", { googleCanonical: `${SITE}/c` }),
          ],
        }),
      }),
    );
    expect(check(r, "gsc-indexed").affected).toEqual(["/a (Discovered - currently not indexed)"]);
    expect(check(r, "gsc-canonical")).toMatchObject({
      evidence: "1 of 2 indexed pages inspected pass.",
      affected: [`/b -> ${SITE}/c`],
    });
  });

  it("fail the sitemap check when none is submitted or one has errors", () => {
    const none = auditSite(site(good, { searchConsole: gsc({ sitemaps: [] }) }));
    expect(check(none, "gsc-sitemap").status).toBe("fail");
    const broken = gsc().sitemaps!.map((m) => ({ ...m, errors: 3 }));
    const r = auditSite(site(good, { searchConsole: gsc({ sitemaps: broken }) }));
    expect(check(r, "gsc-sitemap").affected).toEqual([`${SITE}/sitemap-index.xml (3 errors)`]);
    const unread = auditSite(site(good, { searchConsole: gsc({ sitemaps: null }) }));
    expect(check(unread, "gsc-sitemap").status).toBe("unknown");
  });

  it("flag first-page results with a low click rate, once they have enough impressions", () => {
    const pages = [
      { path: "/", clicks: 100, impressions: 1000, ctr: 0.1, position: 2 },
      { path: "/a", clicks: 2, impressions: 400, ctr: 0.005, position: 3.2 },
      { path: "/few", clicks: 0, impressions: 40, ctr: 0, position: 1 },
      { path: "/far", clicks: 0, impressions: 900, ctr: 0, position: 25 },
    ];
    const r = auditSite(site(good, { searchConsole: gsc({ pages }) }));
    expect(check(r, "gsc-ctr")).toMatchObject({
      ratio: 0.5,
      affected: ["/a (0.5% at position 3.2, 400 impressions)"],
    });
    const quiet = auditSite(site(good, { searchConsole: gsc({ pages: pages.slice(2) }) }));
    expect(check(quiet, "gsc-ctr").status).toBe("unknown");
  });
});

describe("site settings", () => {
  const good = { "/": page("/"), "/about": page("/about"), "/privacy": page("/privacy") };

  it("leaves skipped checks out, and the score still adds up to 100", () => {
    const r = auditSite(site(good, { config: { ...CONFIG, skipChecks: ["llms-txt", "same-as"] } }));
    expect(r.checks.map((c) => c.id)).not.toContain("llms-txt");
    const total = r.categories.reduce((s, c) => s + c.points, 0);
    expect(total).toBe(100);
  });

  it("does not require a disclosure when the config sets none", () => {
    const r = auditSite(site(good, { config: { ...CONFIG, disclosure: null } }));
    expect(check(r, "disclosure").status).toBe("unknown");
  });

  it("looks for the About and privacy pages where the config says", () => {
    const pages = { "/": page("/"), "/qui-sommes-nous": page("/qui-sommes-nous") };
    const r = auditSite(site(pages, { config: { ...CONFIG, aboutPath: "/qui-sommes-nous" } }));
    expect(check(r, "about-page").status).toBe("pass");
    expect(check(r, "privacy-page").affected).toEqual(["/privacy"]);
  });

  it("leaves links it could not check out of the broken-link check", () => {
    const pages = {
      ...good,
      "/a": page("/a", { body: `<a href="/unchecked">x</a><a href="/gone">y</a>` }),
    };
    const known = new Map([["/gone", false]]);
    const r = auditSite(
      site(pages, {
        exists: (p) => (known.has(p) ? known.get(p) : p === "/unchecked" ? undefined : true),
      }),
    );
    expect(check(r, "broken-internal-links").affected).toEqual(["/a -> /gone"]);
  });

  it("lists every check id once in the docs table", () => {
    expect(new Set(CHECK_IDS).size).toBe(CHECK_IDS.length);
    for (const id of CHECK_IDS) expect(checksTable()).toContain(`\`${id}\``);
  });
});
