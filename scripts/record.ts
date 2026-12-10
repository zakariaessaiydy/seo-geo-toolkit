// Records an audit report in the history folder (an audit-history branch, checked out by the
// weekly workflow). Writes history.json (one entry per run, oldest first) and latest.json (the
// full report, with affected URLs). Usage:
//   npx tsx scripts/record.ts <report.json> <history-dir> --date YYYY-MM-DD --commit <sha>
import { auditHistorySchema, auditReportSchema, parseDataFile } from "../src/schemas.ts";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { addHistoryEntry, toHistoryEntry } from "../src/audit-history.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { date: { type: "string" }, commit: { type: "string" } },
});
const [reportFile, dir] = positionals;
if (!reportFile || !dir || !values.date || !values.commit) {
  console.error("Usage: record.ts <report.json> <history-dir> --date YYYY-MM-DD --commit <sha>");
  process.exit(1);
}

const raw: unknown = JSON.parse(readFileSync(reportFile, "utf8"));
const report = parseDataFile(auditReportSchema, raw, reportFile);
const historyFile = join(dir, "history.json");
const history = existsSync(historyFile)
  ? parseDataFile(auditHistorySchema, JSON.parse(readFileSync(historyFile, "utf8")), historyFile)
  : [];

const entry = toHistoryEntry(report, values.date, values.commit);
// Validate what we write too, so a bad date or commit fails here and not on the next read.
const next = parseDataFile(auditHistorySchema, addHistoryEntry(history, entry), historyFile);

mkdirSync(dir, { recursive: true });
writeFileSync(historyFile, `${JSON.stringify(next, null, 2)}\n`);
writeFileSync(join(dir, "latest.json"), `${JSON.stringify(raw, null, 2)}\n`);
console.log(
  `Recorded ${entry.date}: score ${entry.score ?? "n/a"}/100, ${next.length} runs in ${historyFile}`,
);
