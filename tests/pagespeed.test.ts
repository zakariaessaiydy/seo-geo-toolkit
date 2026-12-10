import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  PageSpeedError,
  pageSpeedRequestUrl,
  parsePageSpeed,
  pickPageSpeedPaths,
} from "../src/pagespeed-api.ts";
import { pageSpeedPageSchema } from "../src/schemas.ts";

// pagespeed-home-trimmed.json is the documented v5 response shape, trimmed to the fields read.
const recorded = (name: string) => JSON.parse(readFileSync(`tests/fixtures/api/${name}`, "utf8"));

describe("pickPageSpeedPaths", () => {
  it("takes the hubs, then the first page of each template", () => {
    const paths = [
      "/",
      "/about",
      "/trip-cost",
      "/trip-cost/paris-to-rome",
      "/trip-cost/from-paris",
      "/trip-cost/from-casablanca",
      "/trip-cost/casablanca-to-lisbon",
      "/destinations",
      "/destinations/lisbon",
      "/destinations/barcelona",
      "/itineraries/2-days-in-rome",
      "/itineraries/1-day-in-lisbon",
    ];
    const hubs = ["/trip-cost", "/destinations", "/explore"];
    const templates = [
      "^/trip-cost/from-[^/]+$",
      "^/trip-cost/[^/]+-to-[^/]+$",
      "^/destinations/[^/]+$",
      "^/itineraries/[^/]+$",
    ];
    expect(pickPageSpeedPaths(paths, hubs, templates)).toEqual([
      "/",
      "/trip-cost",
      "/destinations",
      "/trip-cost/from-casablanca",
      "/trip-cost/casablanca-to-lisbon",
      "/destinations/barcelona",
      "/itineraries/1-day-in-lisbon",
    ]);
  });

  it("ignores trailing slashes and duplicates", () => {
    expect(pickPageSpeedPaths(["/", "/explore/", "/explore"], ["/explore"], [])).toEqual([
      "/",
      "/explore",
    ]);
  });

  it("without templates, tests pages spread over the sitemap", () => {
    const paths = ["/", ...Array.from({ length: 8 }, (_, i) => `/p/${i}`)];
    expect(pickPageSpeedPaths(paths, [], [], 2)).toEqual(["/", "/p/0", "/p/4"]);
  });
});

describe("pageSpeedRequestUrl", () => {
  it("asks for mobile, performance and accessibility, with the key when given", () => {
    const u = new URL(pageSpeedRequestUrl("https://example.com/a?b=1", "K"));
    expect(u.searchParams.get("url")).toBe("https://example.com/a?b=1");
    expect(u.searchParams.get("strategy")).toBe("mobile");
    expect(u.searchParams.getAll("category")).toEqual(["performance", "accessibility"]);
    expect(u.searchParams.get("key")).toBe("K");
    expect(new URL(pageSpeedRequestUrl("https://x.com/")).searchParams.has("key")).toBe(false);
  });
});

describe("parsePageSpeed", () => {
  it("reads the lab scores and metrics, and the site's field data when the page has none", () => {
    const page = parsePageSpeed(recorded("pagespeed-home-trimmed.json"), "/");
    expect(page).toEqual({
      path: "/",
      lab: { performance: 87, accessibility: 96, lcpMs: 3120, cls: 0.012, tbtMs: 140 },
      field: { source: "origin", lcpMs: 2300, cls: 0.04, inpMs: 180 },
    });
    expect(pageSpeedPageSchema.parse(page)).toEqual(page);
  });

  it("uses the page's own field data when it has some", () => {
    const raw = recorded("pagespeed-home-trimmed.json");
    raw.loadingExperience.origin_fallback = false;
    raw.loadingExperience.metrics.INTERACTION_TO_NEXT_PAINT.percentile = 260;
    expect(parsePageSpeed(raw, "/").field).toEqual({
      source: "page",
      lcpMs: 2300,
      cls: 0.04,
      inpMs: 260,
    });
  });

  it("has no field data when Chrome has too few visits", () => {
    const raw = recorded("pagespeed-home-trimmed.json");
    delete raw.loadingExperience;
    delete raw.originLoadingExperience;
    expect(parsePageSpeed(raw, "/").field).toBeNull();
  });

  it("passes on the API's own error message", () => {
    expect(() => parsePageSpeed(recorded("pagespeed-quota-error.json"), "/")).toThrow(
      /^PageSpeed error 429: Quota exceeded/,
    );
  });

  it("reports a Lighthouse runtime error and a malformed response", () => {
    const raw = recorded("pagespeed-home-trimmed.json");
    raw.lighthouseResult.runtimeError = { code: "NO_FCP", message: "The page did not paint." };
    expect(() => parsePageSpeed(raw, "/")).toThrow("Lighthouse NO_FCP: The page did not paint.");
    expect(() => parsePageSpeed({ lighthouseResult: {} }, "/a")).toThrow(PageSpeedError);
    expect(() => parsePageSpeed({ lighthouseResult: {} }, "/a")).toThrow(
      /PageSpeed response for \/a/,
    );
  });
});
