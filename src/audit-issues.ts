// One GitHub issue per failing audit check (src/audit.ts), kept in step with each recorded
// audit. Pure: scripts/issues.ts reads the issues and applies the actions planned here.
//
// Each issue can carry a plain-language explanation written by AI (src/audit-ai.ts): asked for
// when an issue has none, then kept as it is when the issue is refreshed.
//
// Statuses: an open issue is to do; assign it or add the "in-progress" label while working on it.
// The sync closes it when the check passes (fixed). Close it as "not planned" to ignore a check:
// it is never reopened or recreated. Closed as completed while the check still fails, it reopens.
import type { AuditReportFile } from "./schemas.ts";
import { aiBlockIn } from "./audit-ai.ts";

export const AUDIT_LABEL = "audit";
export const severityLabel = (severity: string) => `audit:${severity}`;

/** Hidden marker in the issue body that ties it to its check. */
export const checkMarker = (id: string) => `<!-- audit-check: ${id} -->`;
const MARKER = /<!-- audit-check: ([\w-]+) -->/;

/** An existing issue as the GitHub API returns it, the fields the sync reads. */
export interface AuditIssue {
  number: number;
  state: "open" | "closed";
  /** "completed", "not_planned", "reopened" or null. */
  state_reason: string | null;
  body: string | null;
}

export type Check = AuditReportFile["checks"][number] & {
  why?: string;
  fix?: string;
  evidence?: string;
  basis?: string;
  affected?: string[];
};

/** For actions that write an issue body: whether it still needs an AI explanation, and the check to
 * rebuild the body from once it has one. */
interface Writes {
  title: string;
  body: string;
  explain: boolean;
  source: Check;
}

export type IssueAction =
  | ({ kind: "create"; check: string; labels: string[] } & Writes)
  | ({ kind: "update"; check: string; number: number; previousBody: string | null } & Writes)
  | ({ kind: "reopen"; check: string; number: number; comment: string } & Writes)
  | { kind: "close"; check: string; number: number; comment: string };

export interface SyncContext {
  /** Date of the audit, YYYY-MM-DD. */
  date: string;
  /** Link to the workflow run that made the report, when there is one. */
  runUrl?: string;
}

const failing = (c: Check) => c.status === "warn" || c.status === "fail";

export function issueTitle(c: Check): string {
  return `Audit: ${c.title}`;
}

/** The issue text. `ai`: the explanation block (aiBlock in src/audit-ai.ts), placed first. */
export function issueBody(c: Check, ctx: SyncContext, ai: string | null = null): string {
  const share = c.ratio === null ? "not measured" : `${Math.floor(c.ratio * 1000) / 10}% passing`;
  const lines = [
    `**Severity:** ${c.severity} · **Category:** ${c.category} · **Status:** ${c.status} (${share})` +
      (c.basis ? ` · **Basis:** ${c.basis}` : ""),
    "",
  ];
  if (ai) lines.push(ai, "");
  if (c.why) lines.push("### Why it matters", "", c.why, "");
  if (c.fix) lines.push("### How to fix it", "", c.fix, "");
  if (c.evidence) lines.push("### Evidence", "", c.evidence, "");
  const affected = c.affected ?? [];
  if (affected.length > 0) {
    lines.push(`### Affected (${c.affectedCount})`, "");
    for (const a of affected) lines.push(`- \`${a}\``);
    if (c.affectedCount > affected.length)
      lines.push(`- … and ${c.affectedCount - affected.length} more`);
    lines.push("");
  }
  lines.push(
    "### Verify",
    "",
    "Run the audit again after the fix (`npm run audit`), or wait for the next weekly audit: this issue closes by itself when the check passes.",
    "",
    `_Updated from the audit of ${ctx.date}${ctx.runUrl ? ` ([run](${ctx.runUrl}))` : ""}._`,
    "",
    checkMarker(c.id),
  );
  return lines.join("\n");
}

/** The check an issue belongs to, from its marker. */
export function issueCheck(issue: AuditIssue): string | null {
  return MARKER.exec(issue.body ?? "")?.[1] ?? null;
}

/**
 * What to do so the issues match the report: create an issue for a newly failing check, update
 * an open one, reopen one closed as completed while the check still fails, close one whose check
 * passes. Unknown checks and issues closed as "not planned" are left alone.
 */
export function planIssueSync(
  report: AuditReportFile,
  issues: readonly AuditIssue[],
  ctx: SyncContext,
): IssueAction[] {
  // The most recent issue per check (highest number), in case of duplicates.
  const byCheck = new Map<string, AuditIssue>();
  for (const issue of [...issues].sort((a, b) => a.number - b.number)) {
    const id = issueCheck(issue);
    if (id) byCheck.set(id, issue);
  }

  const actions: IssueAction[] = [];
  for (const c of report.checks as Check[]) {
    const issue = byCheck.get(c.id);
    if (c.status === "unknown") continue;
    if (failing(c)) {
      // An existing explanation is kept; an issue without one asks for one.
      const ai = aiBlockIn(issue?.body ?? null);
      const writes: Writes = {
        title: issueTitle(c),
        body: issueBody(c, ctx, ai),
        explain: ai === null,
        source: c,
      };
      if (!issue) {
        actions.push({
          kind: "create",
          check: c.id,
          labels: [AUDIT_LABEL, severityLabel(c.severity)],
          ...writes,
        });
      } else if (issue.state === "open") {
        if (issue.body !== writes.body || writes.explain)
          actions.push({
            kind: "update",
            check: c.id,
            number: issue.number,
            previousBody: issue.body,
            ...writes,
          });
      } else if (issue.state_reason !== "not_planned") {
        actions.push({
          kind: "reopen",
          check: c.id,
          number: issue.number,
          comment: `Reopened: the audit of ${ctx.date} still finds this problem.`,
          ...writes,
        });
      }
    } else if (issue?.state === "open") {
      actions.push({
        kind: "close",
        check: c.id,
        number: issue.number,
        comment: `Fixed: this check passes in the audit of ${ctx.date}.`,
      });
    }
  }
  return actions;
}
