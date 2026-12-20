// SessionEnd hook. Claude Code gives SessionEnd hooks very little time, so this only
// starts the summarizer in the background and returns at once.
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { guard, readStdin, projectName } from "./lib.mjs";

guard();
const input = await readStdin();
if (!input.session_id) process.exit(0);

const cwd = input.cwd || process.cwd();
const job = join(tmpdir(), `code-mem-end-${input.session_id.replace(/[^\w-]/g, "")}.json`);
writeFileSync(
  job,
  JSON.stringify({ session_id: input.session_id, transcript_path: input.transcript_path, cwd, project: projectName(cwd) })
);

const here = dirname(fileURLToPath(import.meta.url));
spawn(process.execPath, [join(here, "summarize.mjs"), job], {
  detached: true,
  stdio: "ignore",
  cwd,
  env: process.env,
}).unref();
process.exit(0);
