// Background job started by session-end.mjs. Writes one short summary of the whole session,
// using the user's own Claude (`claude -p`, small model). Falls back to a plain list if that fails.
import { execFileSync } from "node:child_process";
import { readFileSync, unlinkSync } from "node:fs";
import { api, readTranscriptTail, userText, assistantText, oneLine, BASE, TOKEN } from "./lib.mjs";

if (!BASE || !TOKEN) process.exit(0);
const jobFile = process.argv[2];
let job;
try {
  job = JSON.parse(readFileSync(jobFile, "utf8"));
  unlinkSync(jobFile);
} catch {
  process.exit(0);
}

// Records saved by the Stop hook during this session
let logs = [];
try {
  logs = await (await api(`/api/memories?session_id=${encodeURIComponent(job.session_id)}`, { timeoutMs: 10000 })).json();
} catch {}
logs = logs.filter((m) => m.kind === "log");
if (!logs.length) process.exit(0); // nothing happened worth summarizing

// Short transcript excerpt: user prompts and Claude's text replies, newest kept if too long
const parts = [];
for (const e of readTranscriptTail(job.transcript_path, 3_000_000)) {
  const u = userText(e);
  if (u) parts.push(`USER: ${oneLine(u, 1500)}`);
  const a = assistantText(e);
  if (a) parts.push(`CLAUDE: ${oneLine(a, 1500)}`);
}
let excerpt = parts.join("\n");
if (excerpt.length > 30000) excerpt = "…" + excerpt.slice(-30000);

const files = [...new Set(logs.flatMap((m) => (m.files ? JSON.parse(m.files) : [])))].slice(0, 100);

const prompt = `Summarize this coding session for a future session's memory. Reply in exactly this format and nothing else:
TITLE: <one line, max 80 chars>
STATUS: <done | in_progress | blocked>
- <what was done>
- <key decisions or findings>
- <what is left / next step>
Use at most 6 bullet lines, be specific (names of features, files, errors). Never include secrets or tokens.

Files changed: ${files.join(", ") || "none"}

Session:
${excerpt}`;

let title = `Session: ${oneLine(logs[0].title, 70)}`;
let status = null;
let content = logs.map((m) => `- ${m.title}`).join("\n"); // fallback without AI

try {
  const out = execFileSync("claude", ["-p", "--model", "haiku"], {
    input: prompt,
    encoding: "utf8",
    timeout: 120_000,
    env: { ...process.env, CODE_MEM_CHILD: "1" }, // keep our own hooks out of the child session
    stdio: ["pipe", "pipe", "ignore"],
  }).trim();
  const t = out.match(/^TITLE:\s*(.+)$/m);
  const s = out.match(/^STATUS:\s*(done|in_progress|blocked)/m);
  const bullets = out.split("\n").filter((l) => l.trim().startsWith("-"));
  if (t && bullets.length) {
    title = oneLine(t[1], 120);
    status = s ? s[1] : null;
    content = bullets.join("\n");
  }
} catch {}

try {
  await api("/api/memories", {
    method: "POST",
    timeoutMs: 10000,
    body: { project: job.project, kind: "summary", title, content, files, status, session_id: job.session_id },
  });
} catch {}
