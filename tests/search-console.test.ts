import { createVerify, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  SCOPE,
  SearchConsoleError,
  parseInspection,
  parsePageRows,
  parseServiceAccount,
  parseSitemaps,
  parseToken,
  parseTotals,
  pickInspectionPaths,
  pickProperty,
  searchPeriod,
  searchQuery,
  serviceAccountJwt,
} from "../src/search-console-api.ts";

const SITE = "https://example.com";
const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const privateKey = keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const keyFile = JSON.stringify({
  type: "service_account",
  client_email: "audit@project.iam.gserviceaccount.com",
  private_key: privateKey,
  token_uri: "https://oauth2.googleapis.com/token",
});

describe("service account login", () => {
  it("signs a JWT Google can verify with the account's public key", () => {
    const jwt = serviceAccountJwt(parseServiceAccount(keyFile), 1_800_000_000);
    const [header, claims, signature] = jwt.split(".");
    const ok = createVerify("RSA-SHA256")
      .update(`${header}.${claims}`)
      .verify(keys.publicKey, signature!, "base64url");
    expect(ok).toBe(true);
    expect(JSON.parse(Buffer.from(claims!, "base64url").toString())).toEqual({
      iss: "audit@project.iam.gserviceaccount.com",
      scope: SCOPE,
      aud: "https://oauth2.googleapis.com/token",
      iat: 1_800_000_000,
      exp: 1_800_003_600,
    });
  });

  it("explains a key that is not the JSON file, or lacks a field", () => {
    expect(() => parseServiceAccount("abc")).toThrow("paste the whole key file");
    expect(() => parseServiceAccount('{"private_key":"x"}')).toThrow(/client_email/);
  });

  it("reads the access token, or the login error", () => {
    expect(parseToken({ access_token: "T", expires_in: 3599 })).toBe("T");
    expect(() =>
      parseToken({ error: "invalid_grant", error_description: "Invalid JWT Signature." }),
    ).toThrow("Login failed: invalid_grant: Invalid JWT Signature.");
  });
});

describe("pickProperty", () => {
  const sites = (...entries: [string, string][]) => ({
    siteEntry: entries.map(([siteUrl, permissionLevel]) => ({ siteUrl, permissionLevel })),
  });

  it("prefers the domain property, then the https one", () => {
    expect(
      pickProperty(
        sites(["https://example.com/", "siteOwner"], ["sc-domain:example.com", "siteFullUser"]),
        SITE,
      ),
    ).toBe("sc-domain:example.com");
    expect(pickProperty(sites(["https://example.com/", "siteRestrictedUser"]), SITE)).toBe(
      "https://example.com/",
    );
  });

  it("says what to do when the account sees no property for the site", () => {
    expect(() => pickProperty({}, SITE)).toThrow(/sees: none\)\. Add its email as a user/);
    expect(() =>
      pickProperty(sites(["sc-domain:example.com", "siteUnverifiedUser"]), SITE),
    ).toThrow(SearchConsoleError);
  });

  it("passes on Google's own error", () => {
    expect(() =>
      pickProperty({ error: { code: 403, message: "API has not been used in project 1" } }, SITE),
    ).toThrow("Sites list: error 403: API has not been used in project 1");
  });
});

describe("search data", () => {
  it("covers the 28 days that end 3 days ago", () => {
    expect(searchPeriod("2026-12-07")).toEqual({ startDate: "2026-11-07", endDate: "2026-12-04" });
    expect(searchQuery(searchPeriod("2026-12-07"), true)).toMatchObject({
      dimensions: ["page"],
      type: "web",
    });
    expect(searchQuery(searchPeriod("2026-12-07"), false)).not.toHaveProperty("dimensions");
  });

  it("reads totals, zero when Google has no data yet", () => {
    expect(
      parseTotals({ rows: [{ clicks: 12, impressions: 840, ctr: 0.0142857, position: 18.43 }] }),
    ).toEqual({
      clicks: 12,
      impressions: 840,
      ctr: 0.0143,
      position: 18.4,
    });
    expect(parseTotals({ responseAggregationType: "byProperty" })).toEqual({
      clicks: 0,
      impressions: 0,
      ctr: 0,
      position: 0,
    });
  });

  it("reads pages by path, merging www and trailing-slash variants, leaving other hosts out", () => {
    const row = (url: string, clicks: number, impressions: number, position: number) => ({
      keys: [url],
      clicks,
      impressions,
      ctr: clicks / impressions,
      position,
    });
    const pages = parsePageRows(
      {
        rows: [
          row("https://example.com/trip-cost/from-paris", 3, 100, 4),
          row("https://www.example.com/trip-cost/from-paris/", 1, 300, 8),
          row("https://example.com/", 2, 50, 12),
          row("https://other.com/x", 9, 9, 1),
        ],
      },
      SITE,
    );
    expect(pages).toEqual([
      { path: "/trip-cost/from-paris", clicks: 4, impressions: 400, ctr: 0.01, position: 7 },
      { path: "/", clicks: 2, impressions: 50, ctr: 0.04, position: 12 },
    ]);
  });
});

describe("inspections and sitemaps", () => {
  it("reads a page's index status", () => {
    const raw = {
      inspectionResult: {
        inspectionResultLink: "https://search.google.com/search-console/inspect?…",
        indexStatusResult: {
          verdict: "NEUTRAL",
          coverageState: "Discovered - currently not indexed",
          robotsTxtState: "ALLOWED",
          indexingState: "INDEXING_ALLOWED",
          userCanonical: "https://example.com/trip-cost/from-paris",
        },
      },
    };
    expect(parseInspection(raw, "/trip-cost/from-paris")).toEqual({
      path: "/trip-cost/from-paris",
      verdict: "NEUTRAL",
      coverageState: "Discovered - currently not indexed",
      googleCanonical: null,
      userCanonical: "https://example.com/trip-cost/from-paris",
      lastCrawlTime: null,
    });
  });

  it("reads sitemaps, whose counts come as strings", () => {
    expect(
      parseSitemaps({
        sitemap: [
          {
            path: "https://example.com/sitemap-index.xml",
            lastDownloaded: "2026-12-05T10:00:00.000Z",
            isPending: false,
            isSitemapsIndex: true,
            warnings: "0",
            errors: "2",
          },
        ],
      }),
    ).toEqual([
      {
        path: "https://example.com/sitemap-index.xml",
        lastDownloaded: "2026-12-05T10:00:00.000Z",
        isPending: false,
        errors: 2,
        warnings: 0,
      },
    ]);
    expect(parseSitemaps({})).toEqual([]);
  });

  it("inspects the hubs, then pages spread evenly over the sitemap", () => {
    const paths = ["/", "/about", "/trip-cost", ...Array.from({ length: 10 }, (_, i) => `/p/${i}`)];
    expect(pickInspectionPaths(paths, 5, ["/trip-cost"])).toEqual([
      "/",
      "/trip-cost",
      "/about",
      "/p/2",
      "/p/6",
    ]);
    expect(pickInspectionPaths(["/", "/a"], 40)).toEqual(["/", "/a"]);
    expect(pickInspectionPaths(["/", "/a"], 1)).toEqual(["/"]);
  });
});
