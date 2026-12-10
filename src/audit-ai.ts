// Plain-language explanations of failing audit checks, written by a model through GitHub Models
// (free with the workflow's GITHUB_TOKEN). Pure: the prompt, the reply's validation and the block
// put in the issue. scripts/issues.ts makes the call.
import { z } from "zod";
import type { Check } from "./audit-issues.ts";

/** Around the explanation in the issue body, so a weekly refresh keeps it instead of rewriting it. */
export const AI_START = "<!-- ai-explanation -->";
export const AI_END = "<!-- /ai-explanation -->";
const MAX_CHARS = 2500;

export interface ChatMessage {
  role: "system" | "user";
  content: string;
}

/** The site the explanation is about, from seo-geo.config.json. */
export interface SiteContext {
  siteUrl: string;
  siteName: string;
  description: string;
}

const system = (site: SiteContext) =>
  [
    "You explain problems found by an automated search and AI-visibility audit of a website to its owner,",
    `who builds the site but is not an SEO specialist. The site is ${site.siteName} (${site.siteUrl}):`,
    site.description,
    "Use only the facts given: never invent numbers, pages, tools or causes. When the cause is not",
    "certain from the evidence, say what to check first.",
    "Write Markdown, at most 170 words, no title, in this shape:",
    "**What it means:** two or three plain sentences about this check and these pages.",
    "**What to do first:** a numbered list of up to three concrete steps, most useful first.",
  ].join(" ");

/** The messages for one check: its definition, the measured evidence and the affected pages. */
export function explainMessages(c: Check, site: SiteContext): ChatMessage[] {
  const facts = [
    `Check: ${c.title} (id ${c.id})`,
    `Category: ${c.category}; severity: ${c.severity}; status: ${c.status}` +
      (c.ratio === null ? "" : `; ${Math.floor(c.ratio * 1000) / 10}% of items pass`),
    c.basis && `Basis: ${c.basis} (measured from the pages, or inferred by a heuristic)`,
    c.why && `Why the check exists: ${c.why}`,
    c.fix && `Generic fix: ${c.fix}`,
    c.evidence && `Evidence: ${c.evidence}`,
    c.affected?.length &&
      `Affected (${c.affectedCount}, first ${c.affected.length}):\n${c.affected.map((a) => `- ${a}`).join("\n")}`,
  ].filter(Boolean);
  return [
    { role: "system", content: system(site) },
    { role: "user", content: facts.join("\n") },
  ];
}

const completionSchema = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string().nullable() }) })).min(1),
});
const errorSchema = z.object({
  error: z.object({ message: z.string(), code: z.string().nullable().optional() }),
});

/** The reply's text, cleaned for an issue body. Throws with the API's message on an error. */
export function parseExplanation(raw: unknown): string {
  const err = errorSchema.safeParse(raw);
  if (err.success) throw new Error(`GitHub Models: ${err.data.error.message}`);
  const ok = completionSchema.safeParse(raw);
  if (!ok.success) throw new Error("GitHub Models: unexpected reply (no choices[0].message)");
  const text = (ok.data.choices[0]!.message.content ?? "")
    // No HTML comments: they would break the markers that keep the explanation.
    .replace(/<!--[\s\S]*?-->/g, "")
    .trim();
  if (!text) throw new Error("GitHub Models: empty reply");
  return text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS).trimEnd()}…` : text;
}

/** The explanation as it goes in the issue, between the markers, labeled as AI-written. */
export function aiBlock(text: string, model: string, date: string): string {
  return [
    AI_START,
    "### In plain words",
    "",
    text,
    "",
    `_Written by ${model} (GitHub Models) on ${date} from the evidence below. AI text: check it before acting._`,
    AI_END,
  ].join("\n");
}

/** The explanation block already in an issue body, markers included; null when there is none. */
export function aiBlockIn(body: string | null): string | null {
  if (!body) return null;
  const start = body.indexOf(AI_START);
  const end = body.indexOf(AI_END, start);
  return start >= 0 && end > start ? body.slice(start, end + AI_END.length) : null;
}
