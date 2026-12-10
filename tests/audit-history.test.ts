import { describe, expect, it } from "vitest";
import {
  addHistoryEntry,
  compareWithHistory,
  summaryMarkdown,
  toHistoryEntry,
} from "../src/audit-history.ts";
import {
  auditHistorySchema,
  auditReportSchema,
  type AuditHistoryEntry,
  type AuditReportFile,
} from "../src/schemas.ts";

type Status = "pass" | "warn" | "fail" | "unknown";

function report(score: number, checks: Record<string, [Status, number | null]>): AuditReportFile {
  return auditReportSchema.parse({
    score,
    measuredPoints: 100,
    pages: 10,
    indexablePages: 9,
    categories: [
      { id: "technical", label: "Technical SEO", score },
      { id: "performance", label: "Performance and accessibility", score: null },
    ],
    checks: Object.entries(checks).map(([id, [status, ratio]]) => ({
      id,
      title: `Check ${id}`,
      category: "technical",
      severity: id === "a" ? "low" : "critical",
      status,
      ratio,
      affectedCount: status === "pass" ? 0 : 3,
    })),
  });
}

const entry = (date: string, r: AuditReportFile): AuditHistoryEntry =>
  toHistoryEntry(r, date, "4119cfd");

describe("audit history", () => {
  it("turns a report into a valid history entry", () => {
    const e = entry("2026-12-07", report(90, { a: ["pass", 1], b: ["fail", 0.5] }));
    expect(auditHistorySchema.parse([e])).toEqual([e]);
    expect(e.categories).toEqual({ technical: 90, performance: null });
    expect(e.checks.b).toEqual({ status: "fail", ratio: 0.5 });
  });

  it("rejects a bad date or commit", () => {
    const r = report(90, {});
    expect(() => auditHistorySchema.parse([toHistoryEntry(r, "7 Dec", "4119cfd")])).toThrow();
    expect(() => auditHistorySchema.parse([toHistoryEntry(r, "2026-12-07", "main")])).toThrow();
  });

  it("keeps one entry per date, oldest first", () => {
    const r = report(80, {});
    let h = addHistoryEntry([], entry("2026-12-14", r));
    h = addHistoryEntry(h, entry("2026-12-07", r));
    h = addHistoryEntry(h, entry("2026-12-14", report(85, {})));
    expect(h.map((e) => [e.date, e.score])).toEqual([
      ["2026-12-07", 80],
      ["2026-12-14", 85],
    ]);
  });

  it("finds new, resolved and worsening problems against the last earlier run", () => {
    const before = report(80, {
      a: ["pass", 1],
      b: ["fail", 0.5],
      c: ["warn", 0.95],
      d: ["fail", 0.4],
    });
    const now = report(78, {
      a: ["fail", 0.2],
      b: ["pass", 1],
      c: ["warn", 0.92],
      d: ["fail", 0.6],
      e: ["fail", 0],
    });
    const history = [entry("2026-11-30", report(50, {})), entry("2026-12-07", before)];
    const cmp = compareWithHistory(now, history, "2026-12-14");
    expect(cmp.previous?.date).toBe("2026-12-07");
    expect(cmp.scoreChange).toBe(-2);
    expect(cmp.newProblems.map((c) => c.id)).toEqual(["a", "e"]);
    expect(cmp.resolved.map((c) => c.id)).toEqual(["b"]);
    expect(cmp.worse.map((c) => c.id)).toEqual(["c"]);
  });

  it("never shows a failing check as 100% passing, and says when nothing changed", () => {
    const r = report(80, { a: ["warn", 0.9995] });
    const md = summaryMarkdown(r, compareWithHistory(r, [entry("2026-12-07", r)], "2026-12-14"));
    expect(md).toContain("(low, 99.9% passing, 3 affected)");
    expect(md).toContain("(no change since 2026-12-07)");
  });

  it("ignores a run from the same day when comparing", () => {
    const r = report(80, { a: ["fail", 0] });
    const cmp = compareWithHistory(r, [entry("2026-12-14", r)], "2026-12-14");
    expect(cmp.previous).toBeNull();
    expect(cmp.scoreChange).toBeNull();
    expect(cmp.newProblems).toEqual([]);
  });

  it("writes a summary with the score change and open problems by severity", () => {
    const before = report(80, { a: ["pass", 1], b: ["fail", 0.5] });
    const now = report(83, { a: ["warn", 0.9], b: ["fail", 0.5] });
    const md = summaryMarkdown(
      now,
      compareWithHistory(now, [entry("2026-12-07", before)], "2026-12-14"),
    );
    expect(md).toContain("**Score: 83/100** (+3 since 2026-12-07)");
    expect(md).toContain("| Technical SEO | 83% (+3) |");
    expect(md).toContain("| Performance and accessibility | not measured |");
    expect(md).toContain("**Check a** (low, 90% passing, 3 affected)");
    expect(md).toMatch(/### New problems\n\n- ⚠️ \*\*Check a\*\*/);
    // Critical b before low a.
    expect(md.indexOf("**Check b** (critical, 50% passing, 3 affected)")).toBeLessThan(
      md.lastIndexOf("**Check a**"),
    );
  });

  it("shows the Google Search totals when Search Console was read", () => {
    const r = auditReportSchema.parse({
      ...report(80, { a: ["pass", 1] }),
      search: {
        startDate: "2026-11-07",
        endDate: "2026-12-04",
        clicks: 80,
        impressions: 2000,
        ctr: 0.04,
        position: 14.2,
        pagesSeen: 120,
        indexablePages: 9000,
      },
    });
    const md = summaryMarkdown(r, compareWithHistory(r, [], "2026-12-14"));
    expect(md).toContain(
      "**Google Search** 2026-11-07 to 2026-12-04: 80 clicks · 2000 impressions · CTR 4.0% · " +
        "average position 14.2 · 120 of 9000 pages seen",
    );
    const without = report(80, { a: ["pass", 1] });
    expect(summaryMarkdown(without, compareWithHistory(without, [], "2026-12-14"))).not.toContain(
      "Google Search",
    );
  });
});
