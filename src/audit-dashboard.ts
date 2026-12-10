// The audit dashboard: one pinned GitHub issue, rewritten after each recorded audit, with the
// score over time, the categories, Google Search numbers and the open problems linked to their
// issues. Pure: scripts/dashboard.ts reads the files and writes the issue. Charts use
// Mermaid, which GitHub draws in issues.
import type { AuditHistoryEntry, AuditReportFile } from "./schemas.ts";
import { compareWithHistory } from "./audit-history.ts";

export const DASHBOARD_LABEL = "audit-dashboard";
export const DASHBOARD_TITLE = "Audit dashboard";
export const DASHBOARD_MARKER = "<!-- audit-dashboard -->";
/** Weeks shown in the charts. */
const WEEKS = 26;

type Check = AuditReportFile["checks"][number];

export interface DashboardContext {
  /** Date of this audit, YYYY-MM-DD. */
  date: string;
  runUrl?: string;
  /** Open audit issue number by check id, to link each problem. */
  issues: ReadonlyMap<string, number>;
}

const ICON: Record<Check["status"], string> = { pass: "✅", warn: "⚠️", fail: "❌", unknown: "➖" };
const SEVERITY_ORDER = { critical: 0, high: 1, medium: 2, low: 3 } as const;
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
const number = (n: number) => n.toLocaleString("en-US");
/** "2026-12-07" -> "Dec 7" */
const short = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

/** A Mermaid line chart, or a note while there are fewer than two points. */
function chart(title: string, points: { date: string; value: number }[], max?: number): string[] {
  if (points.length < 2) return [`_${title}: the chart appears after two weekly audits._`];
  const values = points.map((p) => p.value);
  const top = max ?? Math.max(10, Math.ceil((Math.max(...values) * 1.1) / 10) * 10);
  const bottom = max === undefined ? 0 : Math.max(0, Math.floor((Math.min(...values) - 5) / 5) * 5);
  return [
    "```mermaid",
    "xychart-beta",
    `  title "${title}"`,
    `  x-axis [${points.map((p) => `"${short(p.date)}"`).join(", ")}]`,
    `  y-axis ${bottom} --> ${top}`,
    `  line [${values.join(", ")}]`,
    "```",
  ];
}

/** The dashboard issue's body: this report, compared with the history up to it. */
export function dashboardBody(
  report: AuditReportFile,
  history: readonly AuditHistoryEntry[],
  ctx: DashboardContext,
): string {
  const cmp = compareWithHistory(report, history, ctx.date);
  // The charts: the recorded weeks, this audit last (it may not be recorded yet).
  const weeks = [
    ...history.filter((e) => e.date < ctx.date),
    {
      date: ctx.date,
      score: report.score,
      search: report.search ?? undefined,
    },
  ].slice(-WEEKS);

  const since = cmp.previous
    ? cmp.scoreChange === null || cmp.scoreChange === 0
      ? ` (no change since ${cmp.previous.date})`
      : ` (${signed(cmp.scoreChange)} since ${cmp.previous.date})`
    : "";
  const lines = [
    DASHBOARD_MARKER,
    `## Score: ${report.score ?? "n/a"}/100${since}`,
    "",
    `Audit of ${ctx.date}${ctx.runUrl ? ` ([run](${ctx.runUrl}))` : ""} · ` +
      `${number(report.indexablePages)} indexable pages of ${number(report.pages)}` +
      (report.measuredPoints < 100
        ? ` · scored over ${report.measuredPoints} measured points`
        : ""),
    "",
    ...chart(
      "Score out of 100",
      weeks.flatMap((w) => (w.score == null ? [] : [{ date: w.date, value: w.score }])),
      100,
    ),
    "",
  ];

  const s = report.search;
  lines.push("### Google Search", "");
  if (s) {
    lines.push(
      `${s.startDate} to ${s.endDate}: **${number(s.clicks)} clicks** · ` +
        `**${number(s.impressions)} impressions** · CTR ${(s.ctr * 100).toFixed(1)}% · ` +
        `average position ${s.position} · ${number(s.pagesSeen)} of ` +
        `${number(s.indexablePages)} pages seen in Google`,
      "",
      ...chart(
        "Impressions in Google (28 days)",
        weeks.flatMap((w) => (w.search ? [{ date: w.date, value: w.search.impressions }] : [])),
      ),
      "",
    );
  } else {
    lines.push("_Search Console was not read in this audit._", "");
  }

  lines.push("### Categories", "", "| Category | Score | Change |", "|---|---|---|");
  for (const c of report.categories) {
    const before = cmp.previous?.categories[c.id];
    const change = c.score !== null && before != null ? signed(c.score - before) : "";
    lines.push(
      `| ${c.label} | ${c.score === null ? "not measured" : `${c.score}%`} | ${change === "0" ? "" : change} |`,
    );
  }

  const open = report.checks
    .filter((c) => c.status === "warn" || c.status === "fail")
    .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  lines.push("", `### Open problems (${open.length})`, "");
  if (open.length === 0) lines.push("None. 🎉");
  for (const c of open) {
    const issue = ctx.issues.get(c.id);
    const share = c.ratio === null ? "" : `, ${Math.floor(c.ratio * 1000) / 10}% passing`;
    lines.push(
      `- ${ICON[c.status]} **${c.title}** (${c.severity}${share})${issue ? ` #${issue}` : ""}`,
    );
  }

  const changes = (title: string, checks: Check[]) => {
    if (checks.length === 0) return;
    lines.push("", `### ${title}`, "");
    for (const c of checks) lines.push(`- ${ICON[c.status]} ${c.title}`);
  };
  if (cmp.previous) {
    changes(`New since ${cmp.previous.date}`, cmp.newProblems);
    changes(`Fixed since ${cmp.previous.date}`, cmp.resolved);
  }

  const unknown = report.checks.filter((c) => c.status === "unknown").length;
  lines.push(
    "",
    "---",
    "",
    `_${report.checks.length - unknown} checks measured${unknown ? `, ${unknown} without data this time` : ""}. ` +
      "Rewritten after each weekly audit by the weekly workflow (scripts/dashboard.ts): " +
      "edits here are overwritten._",
  );
  return `${lines.join("\n")}\n`;
}
