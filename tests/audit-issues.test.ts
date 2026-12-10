import { describe, expect, it } from "vitest";
import {
  checkMarker,
  issueBody,
  issueCheck,
  planIssueSync,
  type AuditIssue,
} from "../src/audit-issues.ts";
import { aiBlock } from "../src/audit-ai.ts";
import { auditReportSchema, type AuditReportFile } from "../src/schemas.ts";

type Status = "pass" | "warn" | "fail" | "unknown";
const ctx = { date: "2026-12-14", runUrl: "https://github.com/o/r/actions/runs/1" };

function report(checks: Record<string, Status>): AuditReportFile {
  return auditReportSchema.parse({
    score: 90,
    measuredPoints: 100,
    pages: 10,
    indexablePages: 9,
    categories: [],
    checks: Object.entries(checks).map(([id, status]) => ({
      id,
      title: `Check ${id}`,
      category: "technical",
      severity: "high",
      status,
      ratio: status === "unknown" ? null : status === "pass" ? 1 : 0.5,
      affectedCount: status === "pass" ? 0 : 25,
      why: "It matters.",
      fix: "Fix it.",
      evidence: "5 of 10 pages pass.",
      basis: "measured",
      affected: status === "pass" ? [] : Array.from({ length: 20 }, (_, i) => `/p${i}`),
    })),
  });
}

const issue = (number: number, check: string, o: Partial<AuditIssue> = {}): AuditIssue => ({
  number,
  state: "open",
  state_reason: null,
  body: `text\n${checkMarker(check)}`,
  ...o,
});

describe("audit issue bodies", () => {
  it("explain the problem, the fix, the evidence, the pages and how to verify", () => {
    const body = issueBody(report({ a: "fail" }).checks[0]!, ctx);
    expect(body).toContain("**Severity:** high");
    expect(body).toContain("50% passing");
    expect(body).toContain("### Why it matters\n\nIt matters.");
    expect(body).toContain("### How to fix it\n\nFix it.");
    expect(body).toContain("### Affected (25)");
    expect(body).toContain("- `/p19`");
    expect(body).toContain("… and 5 more");
    expect(body).toContain("([run](https://github.com/o/r/actions/runs/1))");
    expect(issueCheck({ number: 1, state: "open", state_reason: null, body })).toBe("a");
  });
});

describe("planIssueSync", () => {
  it("creates an issue for a failing check that has none, with its labels", () => {
    const [a] = planIssueSync(report({ a: "fail", b: "pass" }), [], ctx);
    expect(a).toMatchObject({ kind: "create", check: "a", title: "Audit: Check a" });
    expect(a!.kind === "create" && a!.labels).toEqual(["audit", "audit:high"]);
  });

  it("updates an open issue, and closes it when the check passes", () => {
    const actions = planIssueSync(
      report({ a: "warn", b: "pass" }),
      [issue(1, "a"), issue(2, "b")],
      ctx,
    );
    expect(actions.map((x) => [x.kind, x.check])).toEqual([
      ["update", "a"],
      ["close", "b"],
    ]);
    expect(actions[1]!.kind === "close" && actions[1]!.comment).toContain("2026-12-14");
  });

  it("does not update an issue whose body is already current, explanation included", () => {
    const r = report({ a: "fail" });
    const block = aiBlock("It means this.", "openai/gpt-4.1-mini", "2026-12-07");
    const current = issue(1, "a", { body: issueBody(r.checks[0]!, ctx, block) });
    expect(planIssueSync(r, [current], ctx)).toEqual([]);
  });

  it("asks for an explanation for new issues and ones without, and keeps an existing one", () => {
    const r = report({ a: "fail", b: "fail", c: "warn" });
    const block = aiBlock("Kept text.", "openai/gpt-4.1-mini", "2026-12-07");
    const old = r.checks[2]!;
    const actions = planIssueSync(
      r,
      [
        issue(1, "b", { body: issueBody(r.checks[1]!, ctx) }),
        issue(2, "c", { body: issueBody({ ...old, evidence: "older numbers" }, ctx, block) }),
      ],
      ctx,
    );
    expect(actions.map((a) => [a.kind, a.check, a.kind !== "close" && a.explain])).toEqual([
      ["create", "a", true],
      ["update", "b", true],
      ["update", "c", false],
    ]);
    const c = actions[2]!;
    expect(c.kind === "update" && c.body).toContain("Kept text.");
    expect(c.kind === "update" && c.body).toContain("5 of 10 pages pass.");
  });

  it("reopens an issue closed as done while the check still fails", () => {
    const closed = issue(3, "a", { state: "closed", state_reason: "completed" });
    const [a] = planIssueSync(report({ a: "fail" }), [closed], ctx);
    expect(a).toMatchObject({ kind: "reopen", number: 3 });
  });

  it("leaves ignored issues (closed as not planned) and unknown checks alone", () => {
    const ignored = issue(4, "a", { state: "closed", state_reason: "not_planned" });
    expect(
      planIssueSync(report({ a: "fail", b: "unknown" }), [ignored, issue(5, "b")], ctx),
    ).toEqual([]);
  });

  it("does nothing for a passing check without an issue, or a closed one", () => {
    const closed = issue(6, "a", { state: "closed", state_reason: "completed" });
    expect(planIssueSync(report({ a: "pass", b: "pass" }), [closed], ctx)).toEqual([]);
  });

  it("uses the newest issue when a check has two, and ignores issues without a marker", () => {
    const old = issue(7, "a", { state: "closed", state_reason: "completed" });
    const stray = { number: 9, state: "open" as const, state_reason: null, body: "no marker" };
    const actions = planIssueSync(report({ a: "pass" }), [issue(8, "a"), old, stray], ctx);
    expect(actions).toEqual([expect.objectContaining({ kind: "close", number: 8 })]);
  });
});
