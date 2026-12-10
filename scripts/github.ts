// The GitHub REST API for the audit scripts (issues.ts, dashboard.ts), with the workflow's token.
// Needs GITHUB_TOKEN and GITHUB_REPOSITORY ("owner/repo"); GITHUB_API_URL is set by GitHub
// Actions and lets tests point at a fake API.
import { z } from "zod";
import { parseDataFile } from "../src/schemas.ts";

export const token = process.env.GITHUB_TOKEN;
export const repo = process.env.GITHUB_REPOSITORY;
const BASE = process.env.GITHUB_API_URL ?? "https://api.github.com";

export async function github(method: string, path: string, body?: unknown): Promise<unknown> {
  const res = await fetch(`${BASE}/repos/${repo}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

/** A GraphQL query or mutation (for what REST lacks, such as pinning an issue). */
export async function graphql(query: string, variables: Record<string, unknown>): Promise<unknown> {
  const res = await fetch(`${BASE}/graphql`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json()) as { errors?: { message: string }[] };
  if (!res.ok || json.errors?.length)
    throw new Error(`GraphQL: HTTP ${res.status} ${json.errors?.map((e) => e.message).join("; ")}`);
  return json;
}

export const issueSchema = z.object({
  number: z.number().int(),
  node_id: z.string().optional(),
  state: z.enum(["open", "closed"]),
  state_reason: z.string().nullable().optional(),
  body: z.string().nullable(),
  pull_request: z.unknown().optional(),
});
export type GitHubIssue = z.infer<typeof issueSchema>;

/** Every issue with a label, open or closed, pull requests left out. */
export async function issuesWithLabel(label: string): Promise<GitHubIssue[]> {
  const out: GitHubIssue[] = [];
  for (let page = 1; ; page++) {
    const raw = await github(
      "GET",
      `/issues?labels=${encodeURIComponent(label)}&state=all&per_page=100&page=${page}`,
    );
    const list = parseDataFile(z.array(issueSchema), raw, `GitHub issues page ${page}`);
    out.push(...list.filter((i) => !i.pull_request));
    if (list.length < 100) return out;
  }
}

/** Creates a label; one that exists already (HTTP 422) is left as it is. */
export async function ensureLabel(label: {
  name: string;
  color: string;
  description: string;
}): Promise<void> {
  try {
    await github("POST", "/labels", label);
  } catch (err) {
    if (!/HTTP 422/.test((err as Error).message)) throw err;
  }
}
