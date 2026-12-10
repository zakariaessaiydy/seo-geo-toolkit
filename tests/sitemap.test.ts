import { describe, expect, it } from "vitest";
import {
  buildBodies,
  describeStatus,
  isSitemapIndex,
  MAX_URLS_PER_REQUEST,
  normalPath,
  parseSitemapUrls,
  sameSite,
  selectUrls,
  sitemapLocs,
  spread,
} from "../src/sitemap.ts";

const SITE = "https://example.com";
const KEY = "0123456789abcdef0123456789abcdef";
const urlset = (...paths: string[]) =>
  `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths
    .map((p) => `<url><loc>${SITE}${p}</loc></url>`)
    .join("")}</urlset>`;
const TUESDAY = new Date("2026-10-13T03:00:00Z");
const MONDAY = new Date("2026-10-12T03:00:00Z");

describe("sitemaps", () => {
  it("reads every <loc>, unescaped, CDATA included", () => {
    const xml = `<urlset><url><loc> ${SITE}/a?x=1&amp;y=2 </loc></url><url><loc><![CDATA[${SITE}/b]]></loc></url></urlset>`;
    expect(sitemapLocs(xml)).toEqual([`${SITE}/a?x=1&y=2`, `${SITE}/b`]);
  });

  it("tells a sitemap index from a URL set", () => {
    expect(
      isSitemapIndex("<sitemapindex xmlns='x'><sitemap><loc>a</loc></sitemap></sitemapindex>"),
    ).toBe(true);
    expect(isSitemapIndex(urlset("/"))).toBe(false);
  });

  it("keeps the site's URLs (www or not) and returns the others apart", () => {
    const xml = `<urlset><url><loc>${SITE}/a</loc></url><url><loc>https://www.example.com/b</loc></url><url><loc>https://other.com/c</loc></url><url><loc>nope</loc></url></urlset>`;
    expect(parseSitemapUrls(xml, SITE)).toEqual({
      urls: [`${SITE}/a`, "https://www.example.com/b"],
      offSite: ["https://other.com/c", "nope"],
    });
    expect(sameSite("https://www.example.com/x", SITE)).toBe(true);
  });

  it("normalizes paths without trailing slashes", () => {
    expect(normalPath(`${SITE}/blog/post/`)).toBe("/blog/post");
    expect(normalPath(`${SITE}/`)).toBe("/");
    expect(normalPath("/a/?q=1#x")).toBe("/a");
  });

  it("spreads a sample evenly, the first items always in", () => {
    const items = Array.from({ length: 10 }, (_, i) => `/p/${i}`);
    expect(spread(items, 3)).toEqual(["/p/0", "/p/3", "/p/6"]);
    expect(spread(["/", ...items], 3, ["/", "/missing"])).toEqual(["/", "/p/0", "/p/5"]);
    expect(spread(items, 50)).toHaveLength(10);
  });
});

describe("selectUrls", () => {
  const before = [`${SITE}/`, `${SITE}/a`];
  const after = [`${SITE}/`, `${SITE}/a`, `${SITE}/b`];

  it("sends only new URLs on a normal day", () => {
    expect(selectUrls(after, before, TUESDAY)).toEqual({ urls: [`${SITE}/b`], reason: "new" });
    expect(selectUrls(before, before, TUESDAY).urls).toEqual([]);
  });

  it("sends every URL on Mondays, or without a previous sitemap", () => {
    expect(selectUrls(after, before, MONDAY)).toEqual({ urls: after, reason: "weekly" });
    expect(selectUrls(after, null, TUESDAY)).toEqual({ urls: after, reason: "no-previous" });
  });
});

describe("buildBodies", () => {
  it("names the host and key location", () => {
    expect(buildBodies([`${SITE}/`], SITE, KEY)).toEqual([
      { host: "example.com", key: KEY, keyLocation: `${SITE}/${KEY}.txt`, urlList: [`${SITE}/`] },
    ]);
  });

  it("splits into chunks of 10,000 URLs and sends nothing for no URLs", () => {
    const urls = Array.from({ length: MAX_URLS_PER_REQUEST + 1 }, (_, i) => `${SITE}/p${i}`);
    expect(buildBodies(urls, SITE, KEY).map((b) => b.urlList.length)).toEqual([
      MAX_URLS_PER_REQUEST,
      1,
    ]);
    expect(buildBodies([], SITE, KEY)).toEqual([]);
  });
});

describe("describeStatus", () => {
  it("treats 200 and 202 as success and explains failures", () => {
    expect(describeStatus(200).ok).toBe(true);
    expect(describeStatus(202).ok).toBe(true);
    expect(describeStatus(403)).toEqual({
      ok: false,
      message: "403 Forbidden: key not valid (is the key file live?)",
    });
    expect(describeStatus(500).ok).toBe(false);
  });
});
