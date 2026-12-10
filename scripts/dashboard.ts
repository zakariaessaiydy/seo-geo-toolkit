// Writes the audit dashboard: one GitHub issue, pinned, rewritten after each recorded audit
// (src/audit-dashboard.ts). Run by the weekly workflow after the issue
// sync, so it can link each problem to its issue. Usage:
//   npx tsx scripts/dashboard.ts <report.json> [history.json] --date YYYY-MM-DD [--run-url URL]
// Needs GITHUB_TOKEN and GITHUB_REPOSITORY. A missing history file means no history yet.
import { auditHistorySchema, auditReportSchema, parseDataFile } from "../src/schemas.ts";
import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  DASHBOARD_LABEL,
  DASHBOARD_MARKER,
  DASHBOARD_TITLE,
  dashboardBody,
} from "../src/audit-dashboard.ts";
import { AUDIT_LABEL, issueCheck } from "../src/audit-issues.ts";
import {
  ensureLabel,
  github,
  graphql,
  issueSchema,
  issuesWithLabel,
  repo,
  token,
} from "./github.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { date: { type: "string" }, "run-url": { type: "string" } },
});
const [reportFile, historyFile] = positionals;
if (!reportFile || !values.date || !token || !repo) {
  console.error(
    "Usage: dashboard.ts <report.json> [history.json] --date YYYY-MM-DD [--run-url URL]\n" +
      "Needs GITHUB_TOKEN and GITHUB_REPOSITORY.",
  );
  process.exit(1);
}

const report = parseDataFile(
  auditReportSchema,
  JSON.parse(readFileSync(reportFile, "utf8")),
  reportFile,
);
const history =
  historyFile && existsSync(historyFile)
    ? parseDataFile(auditHistorySchema, JSON.parse(readFileSync(historyFile, "utf8")), historyFile)
    : [];

// Each open audit issue's number, to link the problems.
const issues = new Map<string, number>();
for (const i of (await issuesWithLabel(AUDIT_LABEL)).sort((a, b) => a.number - b.number)) {
  const check = issueCheck({ ...i, state_reason: i.state_reason ?? null });
  if (check && i.state === "open") issues.set(check, i.number);
}

const body = dashboardBody(report, history, {
  date: values.date,
  ...(values["run-url"] && { runUrl: values["run-url"] }),
  issues,
});

// The dashboard issue: the newest one with the label and the marker.
const existing = (await issuesWithLabel(DASHBOARD_LABEL))
  .filter((i) => i.body?.includes(DASHBOARD_MARKER))
  .sort((a, b) => b.number - a.number)[0];

if (existing) {
  await github("PATCH", `/issues/${existing.number}`, {
    title: DASHBOARD_TITLE,
    body,
    ...(existing.state === "closed" && { state: "open" }),
  });
  console.log(`Dashboard #${existing.number} updated.`);
} else {
  await ensureLabel({
    name: DASHBOARD_LABEL,
    color: "5319e7",
    description: "Weekly audit dashboard, rewritten automatically",
  });
  const created = issueSchema.parse(
    await github("POST", "/issues", { title: DASHBOARD_TITLE, body, labels: [DASHBOARD_LABEL] }),
  );
  console.log(`Dashboard #${created.number} created.`);
  // Pin it at the top of the Issues tab. Not fatal: it can be pinned by hand.
  try {
    if (!created.node_id) throw new Error("no node_id in the API's answer");
    await graphql("mutation($id: ID!) { pinIssue(input: { issueId: $id }) { issue { number } } }", {
      id: created.node_id,
    });
    console.log("  pinned.");
  } catch (err) {
    console.log(
      `  not pinned (${(err as Error).message}): open it and click "Pin issue" in the sidebar.`,
    );
  }
}
