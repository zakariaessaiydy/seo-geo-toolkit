// Audit history: one entry per recorded run, comparisons between runs and the Markdown summary
// shown on the GitHub Actions run page. Pure: the date and commit are passed in.
import type { AuditHistoryEntry, AuditReportFile } from "./schemas.ts";

type Check = AuditReportFile["checks"][number];

export function toHistoryEntry(
  report: AuditReportFile,
  date: string,
  commit: string,
): AuditHistoryEntry {
  return {
    date,
    commit,
    score: report.score,
    measuredPoints: report.measuredPoints,
    pages: report.pages,
    indexablePages: report.indexablePages,
    categories: Object.fromEntries(report.categories.map((c) => [c.id, c.score])),
    checks: Object.fromEntries(
      report.checks.map((c) => [c.id, { status: c.status, ratio: c.ratio }]),
    ),
    ...(report.search && {
      search: {
        clicks: report.search.clicks,
        impressions: report.search.impressions,
        pagesSeen: report.search.pagesSeen,
      },
    }),
  };
}

/** Adds the entry, replacing one from the same date, oldest first. */
export function addHistoryEntry(
  history: readonly AuditHistoryEntry[],
  entry: AuditHistoryEntry,
): AuditHistoryEntry[] {
  return [...history.filter((e) => e.date !== entry.date), entry].sort((a, b) =>
    a.date.localeCompare(b.date),
  );
}

const failing = (status: string | undefined) => status === "warn" || status === "fail";

export interface AuditComparison {
  /** The entry compared against; null on the first run. */
  previous: AuditHistoryEntry | null;
  /** Score points gained (negative: lost); null without a previous score. */
  scoreChange: number | null;
  /** Checks that passed (or were new or unknown) before and fail or warn now. */
  newProblems: Check[];
  /** Checks that failed or warned before and pass now. */
  resolved: Check[];
  /** Checks still failing whose share of passing pages went down. */
  worse: Check[];
}

/** Compares a report with the latest history entry before its date. */
export function compareWithHistory(
  report: AuditReportFile,
  history: readonly AuditHistoryEntry[],
  date: string,
): AuditComparison {
  const previous = history.filter((e) => e.date < date).at(-1) ?? null;
  const before = (c: Check) => previous?.checks[c.id];
  return {
    previous,
    scoreChange:
      previous?.score != null && report.score != null ? report.score - previous.score : null,
    newProblems: previous
      ? report.checks.filter((c) => failing(c.status) && !failing(before(c)?.status))
      : [],
    resolved: report.checks.filter((c) => c.status === "pass" && failing(before(c)?.status)),
    worse: report.checks.filter((c) => {
      const b = before(c);
      return (
        failing(c.status) &&
        failing(b?.status) &&
        c.ratio !== null &&
        b!.ratio !== null &&
        c.ratio < b!.ratio
      );
    }),
  };
}

const ICON: Record<Check["status"], string> = {
  pass: "✅",
  warn: "⚠️",
  fail: "❌",
  unknown: "➖",
};
const SEVERITY_ORDER = { critical: 0, high: 1, medium: 2, low: 3 } as const;

/** Rounded down to 0.1%, so a check that still fails never shows 100%. */
function percent(ratio: number): string {
  return `${Math.floor(ratio * 1000) / 10}%`;
}

function signed(n: number): string {
  return n > 0 ? `+${n}` : String(n);
}

/** Google Search totals, when the report has them. */
function searchLine(report: AuditReportFile): string[] {
  const s = report.search;
  if (!s) return [];
  return [
    `**Google Search** ${s.startDate} to ${s.endDate}: ${s.clicks} clicks · ${s.impressions} ` +
      `impressions · CTR ${(s.ctr * 100).toFixed(1)}% · average position ${s.position} · ` +
      `${s.pagesSeen} of ${s.indexablePages} pages seen`,
    "",
  ];
}

/** Markdown for $GITHUB_STEP_SUMMARY: score, categories, changes and open problems. */
export function summaryMarkdown(report: AuditReportFile, cmp: AuditComparison): string {
  const lines = [
    "## Search visibility audit",
    "",
    `**Score: ${report.score ?? "n/a"}/100**` +
      (cmp.scoreChange !== null && cmp.previous
        ? cmp.scoreChange === 0
          ? ` (no change since ${cmp.previous.date})`
          : ` (${signed(cmp.scoreChange)} since ${cmp.previous.date})`
        : "") +
      ` · ${report.indexablePages} indexable pages of ${report.pages}` +
      (report.measuredPoints < 100
        ? ` · scored over ${report.measuredPoints} measured points`
        : ""),
    "",
    ...searchLine(report),
    "| Category | Score |",
    "|---|---|",
    ...report.categories.map((c) => {
      const before = cmp.previous?.categories[c.id];
      const change =
        c.score !== null && before != null && c.score !== before
          ? ` (${signed(c.score - before)})`
          : "";
      return `| ${c.label} | ${c.score === null ? "not measured" : `${c.score}%`}${change} |`;
    }),
  ];
  const list = (title: string, checks: Check[]) => {
    if (checks.length === 0) return;
    lines.push("", `### ${title}`, "");
    for (const c of checks) lines.push(`- ${ICON[c.status]} **${c.title}** (${c.severity})`);
  };
  list("New problems", cmp.newProblems);
  list("Getting worse", cmp.worse);
  list("Resolved", cmp.resolved);

  const open = report.checks
    .filter((c) => failing(c.status))
    .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  lines.push("", "### Open problems", "");
  if (open.length === 0) lines.push("None.");
  for (const c of open) {
    const share = c.ratio === null ? "" : `, ${percent(c.ratio)} passing`;
    const count = c.affectedCount ? `, ${c.affectedCount} affected` : "";
    lines.push(`- ${ICON[c.status]} **${c.title}** (${c.severity}${share}${count})`);
  }
  return `${lines.join("\n")}\n`;
}
