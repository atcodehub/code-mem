// Stop hook: runs after every Claude reply. Saves a cheap record with no AI call (zero tokens):
// what the user asked, the start of Claude's answer, and files that changed since the last reply.
import { readFileSync } from "node:fs";
import { guard, readStdin, api, projectName, gitStatus, readTranscriptTail, userText, oneLine, statePath, saveGitSnapshot, plain } from "./lib.mjs";

guard();
const input = await readStdin();
const cwd = input.cwd || process.cwd();
const sessionId = input.session_id || "unknown";

// Last thing the user typed
const entries = readTranscriptTail(input.transcript_path, 1_000_000);
let prompt = "";
for (let i = entries.length - 1; i >= 0 && !prompt; i--) prompt = userText(entries[i]);
if (!prompt) process.exit(0);

// Only files whose git status changed since the previous reply in this session
let prev = { status: [] };
try {
  prev = JSON.parse(readFileSync(statePath(sessionId), "utf8"));
} catch {}
const now = gitStatus(cwd);
const changed = now.filter((l) => !prev.status.includes(l));
const files = changed.map((l) => l.replace(/^\S+\s+/, "")).slice(0, 50);
saveGitSnapshot(sessionId, now);

const answer = oneLine(plain(input.last_assistant_message), 500);
// File names are stored in their own field; the text only says how many.
const content = [`Asked: ${oneLine(prompt, 800)}`, answer && `Result: ${answer}`, files.length && `Changed: ${files.length} file${files.length === 1 ? "" : "s"}`]
  .filter(Boolean)
  .join("\n");

try {
  await api("/api/memories", {
    method: "POST",
    body: { project: projectName(cwd), kind: "log", title: oneLine(prompt, 120), content, files, session_id: sessionId },
  });
} catch (e) {
  process.stderr.write(`code-mem: could not save (${e.message})\n`);
}
process.exit(0);
