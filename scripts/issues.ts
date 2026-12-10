// Keeps one GitHub issue per failing audit check (src/audit-issues.ts plans the changes).
// Run by the weekly workflow (templates/seo-audit.yml) with its GITHUB_TOKEN. Usage:
//   npx tsx scripts/issues.ts <report.json> --date YYYY-MM-DD [--config seo-geo.config.json]
//     [--run-url URL] [--dry-run] [--explain] [--model openai/gpt-4.1-mini]
// Needs GITHUB_TOKEN and GITHUB_REPOSITORY ("owner/repo"). --dry-run only reads and prints.
// --explain adds a plain-language AI explanation (src/audit-ai.ts) to issues that have none,
//   through GitHub Models: free, but rate-limited, so at most MAX_EXPLAIN a run; the token needs
//   the "models: read" permission. If a call fails the issue is written without one, and the next
//   run tries again.
import { auditReportSchema, parseDataFile } from "../src/schemas.ts";
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  AUDIT_LABEL,
  issueBody,
  planIssueSync,
  severityLabel,
  type AuditIssue,
  type IssueAction,
} from "../src/audit-issues.ts";
import { aiBlock, explainMessages, parseExplanation } from "../src/audit-ai.ts";
import { loadConfig } from "../src/sources.ts";
import { ensureLabel, github, issuesWithLabel, repo, token } from "./github.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    date: { type: "string" },
    "run-url": { type: "string" },
    "dry-run": { type: "boolean", default: false },
    explain: { type: "boolean", default: false },
    model: { type: "string", default: "openai/gpt-4.1-mini" },
    config: { type: "string", default: "seo-geo.config.json" },
  },
});
const [reportFile] = positionals;
if (!reportFile || !values.date || !token || !repo) {
  console.error(
    "Usage: issues.ts <report.json> --date YYYY-MM-DD [--run-url URL] [--dry-run]\n" +
      "Needs GITHUB_TOKEN and GITHUB_REPOSITORY.",
  );
  process.exit(1);
}

/** Every issue with the audit label, open or closed. */
async function auditIssues(): Promise<AuditIssue[]> {
  return (await issuesWithLabel(AUDIT_LABEL)).map((i) => ({
    number: i.number,
    state: i.state,
    state_reason: i.state_reason ?? null,
    body: i.body,
  }));
}

/** Creates the labels the sync uses; ones that exist already are left as they are. */
async function ensureLabels(): Promise<void> {
  const labels = [
    { name: AUDIT_LABEL, color: "0e5a8a", description: "Search visibility audit finding" },
    { name: severityLabel("critical"), color: "b60205", description: "Audit severity" },
    { name: severityLabel("high"), color: "d93f0b", description: "Audit severity" },
    { name: severityLabel("medium"), color: "fbca04", description: "Audit severity" },
    { name: severityLabel("low"), color: "c5def5", description: "Audit severity" },
    { name: "in-progress", color: "1d76db", description: "Being worked on" },
  ];
  for (const label of labels) await ensureLabel(label);
}

const MODELS_URL = process.env.GITHUB_MODELS_URL ?? "https://models.github.ai/inference";
/** Explanations per run: GitHub Models' free tier allows a few dozen requests a day. */
const MAX_EXPLAIN = 10;

/** A plain-language explanation of a check, from GitHub Models. */
async function explain(
  check: Extract<IssueAction, { source: unknown }>["source"],
): Promise<string> {
  const res = await fetch(`${MODELS_URL}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: values.model,
      messages: explainMessages(check, loadConfig(values.config!)),
      temperature: 0.2,
      max_tokens: 450,
    }),
    signal: AbortSignal.timeout(60_000),
  });
  const text = await res.text();
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error(`GitHub Models: HTTP ${res.status} ${text.slice(0, 200)}`);
  }
  return parseExplanation(raw);
}

/** Adds explanations to the actions that need one, at most MAX_EXPLAIN; failures are reported. */
async function addExplanations(actions: IssueAction[], date: string): Promise<IssueAction[]> {
  let asked = 0;
  const out: IssueAction[] = [];
  for (const a of actions) {
    if (a.kind === "close" || !a.explain || asked >= MAX_EXPLAIN) {
      out.push(a);
      continue;
    }
    asked++;
    try {
      const block = aiBlock(await explain(a.source), values.model!, date);
      out.push({ ...a, body: issueBody(a.source, ctx, block), explain: false });
      console.log(`  explained ${a.check}`);
    } catch (err) {
      console.log(`  no explanation for ${a.check}: ${(err as Error).message}`);
      out.push(a);
    }
  }
  // An update that changes nothing (no explanation came) is not sent.
  return out.filter((a) => a.kind !== "update" || a.body !== a.previousBody);
}

async function apply(a: IssueAction): Promise<void> {
  switch (a.kind) {
    case "create":
      await github("POST", "/issues", { title: a.title, body: a.body, labels: a.labels });
      return;
    case "update":
      await github("PATCH", `/issues/${a.number}`, { title: a.title, body: a.body });
      return;
    case "reopen":
      await github("PATCH", `/issues/${a.number}`, { state: "open", title: a.title, body: a.body });
      await github("POST", `/issues/${a.number}/comments`, { body: a.comment });
      return;
    case "close":
      await github("POST", `/issues/${a.number}/comments`, { body: a.comment });
      await github("PATCH", `/issues/${a.number}`, { state: "closed", state_reason: "completed" });
      return;
  }
}

const report = parseDataFile(
  auditReportSchema,
  JSON.parse(readFileSync(reportFile, "utf8")),
  reportFile,
);
const issues = await auditIssues();
const ctx = { date: values.date, ...(values["run-url"] && { runUrl: values["run-url"] }) };
const planned = planIssueSync(report, issues, ctx);
const actions =
  values.explain && !values["dry-run"]
    ? await addExplanations(planned, values.date)
    : planned.filter((a) => a.kind !== "update" || a.body !== a.previousBody);

const describe = (a: IssueAction) =>
  `${a.kind} ${"number" in a ? `#${a.number}` : "new issue"} (${a.check})`;
console.log(`${issues.length} audit issues found, ${actions.length} changes.`);
if (values["dry-run"]) {
  for (const a of actions) console.log(`  would ${describe(a)}`);
  process.exit(0);
}

if (actions.some((a) => a.kind === "create")) await ensureLabels();
const failed: string[] = [];
for (const a of actions) {
  try {
    await apply(a);
    console.log(`  ${describe(a)}`);
  } catch (err) {
    failed.push(`${describe(a)}: ${(err as Error).message}`);
  }
}
for (const f of failed) console.error(`  failed: ${f}`);
console.log(`Done: ${actions.length - failed.length} ok, ${failed.length} failed.`);
if (failed.length) process.exit(1);
