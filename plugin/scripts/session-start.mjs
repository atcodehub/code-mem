// SessionStart hook: print the project's recent memory; Claude Code adds stdout to the session context.
import { guard, readStdin, api, projectName, gitStatus, saveGitSnapshot } from "./lib.mjs";

guard();
const input = await readStdin();
const cwd = input.cwd || process.cwd();
const project = projectName(cwd);
// Files already uncommitted when the session starts aren't this session's work.
if (input.session_id) saveGitSnapshot(input.session_id, gitStatus(cwd));

try {
  const res = await api(`/api/context?project=${encodeURIComponent(project)}`);
  process.stdout.write(await res.text());
} catch (e) {
  // Never block the session; just tell the user on stderr.
  process.stderr.write(`code-mem: could not load memory (${e.message})\n`);
}
process.exit(0);
