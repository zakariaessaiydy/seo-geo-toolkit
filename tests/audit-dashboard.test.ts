import { describe, expect, it } from "vitest";
import { DASHBOARD_MARKER, dashboardBody } from "../src/audit-dashboard.ts";
import { toHistoryEntry } from "../src/audit-history.ts";
import { auditReportSchema, type AuditReportFile } from "../src/schemas.ts";

type Status = "pass" | "warn" | "fail" | "unknown";
const search = {
  startDate: "2026-11-09",
  endDate: "2026-12-06",
  clicks: 3,
  impressions: 61,
  ctr: 0.0492,
  position: 49.7,
  pagesSeen: 73,
  indexablePages: 6188,
};

function report(score: number, checks: Record<string, Status>, withSearch = true): AuditReportFile {
  return auditReportSchema.parse({
    score,
    measuredPoints: 96.3,
    pages: 6189,
    indexablePages: 6188,
    categories: [
      { id: "technical", label: "Technical SEO", score },
      { id: "performance", label: "Performance and accessibility", score: null },
    ],
    checks: Object.entries(checks).map(([id, status]) => ({
      id,
      title: `Check ${id}`,
      category: "technical",
      severity: id === "low" ? "low" : "high",
      status,
      ratio: status === "unknown" ? null : status === "pass" ? 1 : 0.05,
      affectedCount: status === "pass" ? 0 : 38,
    })),
    ...(withSearch && { search }),
  });
}

const ctx = (issues: [string, number][] = []) => ({
  date: "2026-12-14",
  runUrl: "https://github.com/o/r/actions/runs/9",
  issues: new Map(issues),
});

describe("audit dashboard", () => {
  it("shows the score, Google Search and the categories on the first audit", () => {
    const md = dashboardBody(report(97, { a: "pass" }), [], ctx());
    expect(md.startsWith(DASHBOARD_MARKER)).toBe(true);
    expect(md).toContain("## Score: 97/100\n");
    expect(md).toContain("Audit of 2026-12-14 ([run](https://github.com/o/r/actions/runs/9))");
    expect(md).toContain("6,188 indexable pages of 6,189 · scored over 96.3 measured points");
    expect(md).toContain("**3 clicks** · **61 impressions** · CTR 4.9% · average position 49.7");
    expect(md).toContain("73 of 6,188 pages seen in Google");
    expect(md).toContain("_Score out of 100: the chart appears after two weekly audits._");
    expect(md).toContain("| Technical SEO | 97% |  |");
    expect(md).toContain("| Performance and accessibility | not measured |  |");
    expect(md).toContain("### Open problems (0)\n\nNone. 🎉");
  });

  it("draws the score and impressions over the recorded weeks, this audit last", () => {
    const history = [
      toHistoryEntry(report(95, { a: "fail" }, false), "2026-11-30", "aaaaaaa"),
      toHistoryEntry(report(97, { a: "fail" }), "2026-12-07", "bbbbbbb"),
    ];
    const md = dashboardBody(report(98, { a: "pass" }), history, ctx());
    expect(md).toContain("## Score: 98/100 (+1 since 2026-12-07)");
    expect(md).toContain(
      '```mermaid\nxychart-beta\n  title "Score out of 100"\n' +
        '  x-axis ["Nov 30", "Dec 7", "Dec 14"]\n  y-axis 90 --> 100\n  line [95, 97, 98]\n```',
    );
    // Impressions exist from Dec 7 only (the first entry had no Search Console data).
    expect(md).toContain('  x-axis ["Dec 7", "Dec 14"]\n  y-axis 0 --> 70\n  line [61, 61]');
    expect(md).toContain("| Technical SEO | 98% | +1 |");
    expect(md).toContain("### Fixed since 2026-12-07\n\n- ✅ Check a");
  });

  it("lists open problems by severity, linked to their issues, and new ones", () => {
    const history = [
      toHistoryEntry(report(97, { low: "warn", b: "pass" }), "2026-12-07", "abcdef1"),
    ];
    const md = dashboardBody(
      report(96, { low: "warn", b: "fail", c: "unknown" }),
      history,
      ctx([["b", 12]]),
    );
    expect(md).toContain(
      "### Open problems (2)\n\n- ❌ **Check b** (high, 5% passing) #12\n- ⚠️ **Check low** (low, 5% passing)",
    );
    expect(md).toContain("### New since 2026-12-07\n\n- ❌ Check b");
    expect(md).toContain("_2 checks measured, 1 without data this time.");
  });

  it("says when Search Console was not read", () => {
    const md = dashboardBody(report(97, { a: "pass" }, false), [], ctx());
    expect(md).toContain("_Search Console was not read in this audit._");
  });
});

describe("history entries", () => {
  it("keep the Google Search totals when the report has them", () => {
    expect(toHistoryEntry(report(97, {}), "2026-12-07", "abcdef1").search).toEqual({
      clicks: 3,
      impressions: 61,
      pagesSeen: 73,
    });
    expect(toHistoryEntry(report(97, {}, false), "2026-12-07", "abcdef1")).not.toHaveProperty(
      "search",
    );
  });
});
