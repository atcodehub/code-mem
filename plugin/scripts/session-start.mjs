// SessionStart hook: print the project's recent memory; Claude Code adds stdout to the session context.
import { guard, readStdin, api, projectName } from "./lib.mjs";

guard();
const input = await readStdin();
const project = projectName(input.cwd || process.cwd());

try {
  const res = await api(`/api/context?project=${encodeURIComponent(project)}`);
  process.stdout.write(await res.text());
} catch (e) {
  // Never block the session; just tell the user on stderr.
  process.stderr.write(`code-mem: could not load memory (${e.message})\n`);
}
process.exit(0);
