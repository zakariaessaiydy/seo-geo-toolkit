import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { auditSite } from "../src/audit.ts";
import { siteConfigSchema } from "../src/schemas.ts";
import { crawlLive, readBuild, type Fetch } from "../src/sources.ts";

const SITE = "https://example.com";
const config = siteConfigSchema.parse({ siteUrl: SITE, siteName: "Example", hubs: ["/blog"] });

const html = (path: string, body = "", head = "") =>
  `<!doctype html><html lang="en"><head><title>Page ${path} on Example</title>` +
  `<link rel="canonical" href="${SITE}${path}">${head}</head><body><main><h1>${path}</h1>${body}</main></body></html>`;

const urlset = (...paths: string[]) =>
  `<urlset>${paths.map((p) => `<url><loc>${SITE}${p}</loc></url>`).join("")}</urlset>`;

describe("readBuild", () => {
  it("reads pages, sitemaps (not the index), robots.txt and redirects from a build folder", () => {
    const dir = mkdtempSync(join(tmpdir(), "seo-geo-"));
    const files: Record<string, string> = {
      "index.html": html(
        "/",
        `<a href="/blog/">Blog</a><a href="/old/x">old</a><a href="/gone">gone</a>`,
      ),
      "blog/index.html": html("/blog"),
      "assets/widget.html": "<p>not a page</p>",
      "sitemap-index.xml": `<sitemapindex><sitemap><loc>${SITE}/sitemap-0.xml</loc></sitemap></sitemapindex>`,
      "sitemap-0.xml": urlset("/", "/blog/"),
      "robots.txt": `User-agent: *\nAllow: /\nSitemap: ${SITE}/sitemap-index.xml\n`,
      _redirects: "/old/* /blog 301\n",
    };
    for (const [f, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, f)), { recursive: true });
      writeFileSync(join(dir, f), text);
    }
    const { input, mode } = readBuild(dir, config);
    expect(mode).toBe("build");
    expect(input.pages.map((p) => p.path).sort()).toEqual(["/", "/blog/"]);
    expect(input.sitemapUrls).toEqual([`${SITE}/`, `${SITE}/blog/`]);
    expect(input.exists("/old/x")).toBe(true);
    expect(input.exists("/gone")).toBe(false);
    const report = auditSite(input);
    expect(report.checks.find((c) => c.id === "broken-internal-links")!.affected).toEqual([
      "/ -> /gone",
    ]);
  });
});

/** A fake site: path -> [status, body, headers]. Records every request. */
function fakeSite(routes: Record<string, [number, string, Record<string, string>?]>) {
  const calls: string[] = [];
  const doFetch: Fetch = async (url, init) => {
    const u = new URL(url);
    calls.push(`${init.method ?? "GET"} ${u.pathname}`);
    const [status, body, headers = {}] = routes[u.pathname] ?? [404, "Not found"];
    const type = u.pathname.endsWith(".xml")
      ? "application/xml"
      : u.pathname.endsWith(".txt")
        ? "text/plain"
        : "text/html; charset=utf-8";
    const res = new Response(init.method === "HEAD" ? null : body, {
      status,
      headers: { "content-type": type, ...headers },
    });
    Object.defineProperty(res, "url", { value: headers["x-final-url"] ?? url });
    return res;
  };
  return { doFetch, calls };
}

describe("crawlLive", () => {
  const noWait = async () => {};

  it("follows robots.txt to the sitemap index, fetches pages and checks the links they make", async () => {
    const { doFetch, calls } = fakeSite({
      "/robots.txt": [200, `User-agent: *\nAllow: /\nSitemap: ${SITE}/sitemap_index.xml\n`],
      "/sitemap_index.xml": [
        200,
        `<sitemapindex><sitemap><loc>${SITE}/post-sitemap.xml</loc></sitemap></sitemapindex>`,
      ],
      "/post-sitemap.xml": [200, urlset("/", "/blog/", "/blog/hello/", "/hidden/")],
      "/": [
        200,
        html("/", `<a href="/blog/hello/">x</a><a href="/missing">y</a><a href="/about">a</a>`),
      ],
      "/blog/": [200, html("/blog")],
      "/blog/hello/": [200, html("/blog/hello")],
      "/hidden/": [200, html("/hidden"), { "x-robots-tag": "noindex" }],
      "/about": [200, html("/about")],
      "/llms.txt": [200, "<!doctype html><html>a fallback page</html>"],
    });
    const { input, mode } = await crawlLive(config, { fetch: doFetch, sleep: noWait });
    expect(mode).toBe("live");
    expect(input.sitemapUrls).toHaveLength(4);
    expect(input.pages.map((p) => p.path).sort()).toEqual(["/", "/blog", "/blog/hello", "/hidden"]);
    expect(input.pages.find((p) => p.path === "/hidden")!.noindex).toBe(true);
    expect(input.llmsTxt).toBeNull();
    expect(input.exists("/missing")).toBe(false);
    expect(input.exists("/about/")).toBe(true);
    expect(input.exists("/never-linked")).toBeUndefined();
    expect(calls).toContain("HEAD /missing");

    const report = auditSite(input);
    const check = (id: string) => report.checks.find((c) => c.id === id)!;
    expect(check("broken-internal-links").affected).toEqual(["/ -> /missing"]);
    expect(check("sitemap-valid-urls").affected).toEqual(["/hidden/"]);
    expect(check("about-page").status).toBe("pass");
    expect(check("privacy-page").status).toBe("fail");
    expect(check("llms-txt").status).toBe("fail");
  });

  it("finds the sitemap at a usual address when robots.txt names none, and says so", async () => {
    const { doFetch } = fakeSite({
      "/robots.txt": [200, "User-agent: *\nAllow: /\n"],
      "/wp-sitemap.xml": [200, urlset("/")],
      "/": [200, html("/")],
    });
    const { input, notes } = await crawlLive(config, { fetch: doFetch, sleep: noWait });
    expect(input.sitemapUrls).toEqual([`${SITE}/`]);
    expect(notes.join(" ")).toContain("Sitemap found at /wp-sitemap.xml");
  });

  it("caps the pages fetched, keeping the home page and the hubs", async () => {
    const posts = Array.from({ length: 50 }, (_, i) => `/p/${i}`);
    const routes: Record<string, [number, string]> = {
      "/robots.txt": [404, ""],
      "/sitemap.xml": [200, urlset("/", "/blog", ...posts)],
    };
    for (const p of ["/", "/blog", ...posts]) routes[p] = [200, html(p)];
    const { doFetch } = fakeSite(routes);
    const { input } = await crawlLive(
      { ...config, maxPages: 5 },
      { fetch: doFetch, sleep: noWait },
    );
    expect(input.pages.map((p) => p.path)).toEqual(expect.arrayContaining(["/", "/blog"]));
    expect(input.pages).toHaveLength(5);
    expect(input.robotsTxt).toBeNull();
  });
});
