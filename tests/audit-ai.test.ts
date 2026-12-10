import { describe, expect, it } from "vitest";
import {
  AI_END,
  AI_START,
  aiBlock,
  aiBlockIn,
  explainMessages,
  parseExplanation,
} from "../src/audit-ai.ts";
import type { Check } from "../src/audit-issues.ts";

const check: Check = {
  id: "gsc-indexed",
  title: "Google has indexed the pages",
  category: "technical",
  severity: "high",
  status: "fail",
  ratio: 0.05,
  affectedCount: 38,
  why: "A page not in the index cannot rank.",
  fix: "Use URL Inspection.",
  evidence: "2 of 40 inspected pages pass.",
  basis: "measured",
  affected: ["/trip-cost (Crawled - currently not indexed)", "/explore (URL is unknown to Google)"],
};

describe("AI explanations", () => {
  it("give the model only the audit's facts, and rules against inventing", () => {
    const [system, user] = explainMessages(check, {
      siteUrl: "https://example.com/",
      siteName: "Example",
      description: "A recipe blog with 300 recipes.",
    });
    expect(system!.content).toContain("Example (https://example.com/): A recipe blog");
    expect(system!.role).toBe("system");
    expect(system!.content).toContain("never invent");
    expect(user!.content).toContain("Check: Google has indexed the pages (id gsc-indexed)");
    expect(user!.content).toContain("5% of items pass");
    expect(user!.content).toContain("Evidence: 2 of 40 inspected pages pass.");
    expect(user!.content).toContain("Affected (38, first 2):\n- /trip-cost (Crawled");
  });

  it("read the reply, without HTML comments that would break the markers", () => {
    const reply = {
      choices: [{ message: { content: "  **What it means:** x <!-- /ai-explanation --> y  " } }],
    };
    expect(parseExplanation(reply)).toBe("**What it means:** x  y");
  });

  it("pass on the API's error, and refuse an empty or odd reply", () => {
    expect(() =>
      parseExplanation({
        error: { code: "RateLimitReached", message: "Rate limit of 150 per 86400s exceeded" },
      }),
    ).toThrow("GitHub Models: Rate limit of 150 per 86400s exceeded");
    expect(() => parseExplanation({ choices: [{ message: { content: " " } }] })).toThrow("empty");
    expect(() => parseExplanation({ id: "x" })).toThrow("unexpected reply");
  });

  it("cut a reply that runs far too long", () => {
    const text = parseExplanation({ choices: [{ message: { content: "a".repeat(5000) } }] });
    expect(text).toHaveLength(2501);
    expect(text.endsWith("…")).toBe(true);
  });

  it("are labeled as AI text, and found again in an issue body", () => {
    const block = aiBlock("Text.", "openai/gpt-4.1-mini", "2026-12-07");
    expect(block.startsWith(AI_START)).toBe(true);
    expect(block.endsWith(AI_END)).toBe(true);
    expect(block).toContain("Written by openai/gpt-4.1-mini (GitHub Models) on 2026-12-07");
    expect(aiBlockIn(`before\n${block}\nafter`)).toBe(block);
    expect(aiBlockIn("no block")).toBeNull();
    expect(aiBlockIn(null)).toBeNull();
  });
});
