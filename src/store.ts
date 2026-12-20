// Shared data access, used by both the MCP tools and the REST API (hooks, dashboard).

export type MemoryRow = {
  id: number;
  project: string;
  kind: string;
  title: string;
  content: string;
  files: string | null;
  status: string | null;
  session_id: string | null;
  created_at: string;
};

export const KINDS = ["task", "decision", "note", "bug", "todo", "summary", "log"] as const;
export type Kind = (typeof KINDS)[number];

export type NewMemory = {
  project: string;
  kind: Kind;
  title: string;
  content: string;
  files?: string[];
  status?: string | null;
  session_id?: string | null;
};

// Turn free text into a safe FTS5 query: every word becomes a quoted prefix term.
export function toFtsQuery(input: string): string {
  return input
    .split(/\s+/)
    .map((t) => t.replace(/"/g, "").trim())
    .filter(Boolean)
    .map((t) => `"${t}"*`)
    .join(" OR ");
}

const day = (s: string) => s.slice(0, 10);

export async function saveMemory(db: D1Database, m: NewMemory): Promise<number> {
  const res = await db
    .prepare(
      "INSERT INTO memories (project, kind, title, content, files, status, session_id) VALUES (?, ?, ?, ?, ?, ?, ?)"
    )
    .bind(
      m.project,
      m.kind,
      m.title.slice(0, 200),
      m.content.slice(0, 8000),
      m.files?.length ? JSON.stringify(m.files.slice(0, 100)) : null,
      m.status ?? null,
      m.session_id ?? null
    )
    .run();
  return Number(res.meta.last_row_id);
}

// Compact start-of-session context: summaries/tasks/decisions first, plus the last few raw logs.
export async function recentContext(db: D1Database, project: string, limit = 15, logLimit = 5): Promise<string> {
  const main = await db
    .prepare(
      "SELECT id, kind, title, status, created_at FROM memories WHERE project = ? AND kind != 'log' ORDER BY id DESC LIMIT ?"
    )
    .bind(project, limit)
    .all<MemoryRow>();
  const logs = await db
    .prepare("SELECT id, title, created_at FROM memories WHERE project = ? AND kind = 'log' ORDER BY id DESC LIMIT ?")
    .bind(project, logLimit)
    .all<MemoryRow>();

  if (!main.results.length && !logs.results.length) return `No memories yet for project "${project}".`;

  const out: string[] = [`code-mem: memory for project "${project}"`];
  if (main.results.length) {
    out.push("", "Recent work:");
    for (const r of main.results)
      out.push(`#${r.id} [${r.kind}${r.status ? "/" + r.status : ""}] ${r.title} (${day(r.created_at)})`);
  }
  if (logs.results.length) {
    out.push("", "Latest activity:");
    for (const r of logs.results) out.push(`#${r.id} ${r.title} (${day(r.created_at)})`);
  }
  out.push("", "Use get_memory with ids for details, search_memory to look further back.");
  return out.join("\n");
}

export async function searchMemories(
  db: D1Database,
  query: string,
  project?: string,
  limit = 10
): Promise<MemoryRow[]> {
  const fts = toFtsQuery(query);
  if (!fts) return [];
  const base = `SELECT m.* FROM memories_fts f JOIN memories m ON m.id = f.rowid WHERE memories_fts MATCH ?`;
  const stmt = project
    ? db.prepare(`${base} AND m.project = ? ORDER BY rank LIMIT ?`).bind(fts, project, limit)
    : db.prepare(`${base} ORDER BY rank LIMIT ?`).bind(fts, limit);
  return (await stmt.all<MemoryRow>()).results;
}

export async function getMemories(db: D1Database, ids: number[]): Promise<MemoryRow[]> {
  if (!ids.length) return [];
  const ph = ids.map(() => "?").join(",");
  return (await db.prepare(`SELECT * FROM memories WHERE id IN (${ph}) ORDER BY id`).bind(...ids).all<MemoryRow>())
    .results;
}

export async function updateMemory(
  db: D1Database,
  id: number,
  patch: { title?: string; content?: string; status?: string | null; kind?: Kind }
): Promise<boolean> {
  const sets: string[] = [];
  const vals: unknown[] = [];
  if (patch.title !== undefined) (sets.push("title = ?"), vals.push(patch.title.slice(0, 200)));
  if (patch.content !== undefined) (sets.push("content = ?"), vals.push(patch.content.slice(0, 8000)));
  if (patch.status !== undefined) (sets.push("status = ?"), vals.push(patch.status));
  if (patch.kind !== undefined) (sets.push("kind = ?"), vals.push(patch.kind));
  if (!sets.length) return false;
  const { results } = await db
    .prepare(`UPDATE memories SET ${sets.join(", ")} WHERE id = ? RETURNING id`)
    .bind(...vals, id)
    .all();
  return results.length > 0;
}

export async function deleteMemories(db: D1Database, ids: number[]): Promise<number> {
  if (!ids.length) return 0;
  const ph = ids.map(() => "?").join(",");
  // RETURNING gives the real row count; meta.changes also counts the FTS trigger writes.
  const { results } = await db.prepare(`DELETE FROM memories WHERE id IN (${ph}) RETURNING id`).bind(...ids).all();
  return results.length;
}

export function formatIndex(rows: MemoryRow[]): string {
  return rows
    .map((r) => `#${r.id} ${r.project} [${r.kind}${r.status ? "/" + r.status : ""}] ${r.title} (${day(r.created_at)})`)
    .join("\n");
}

export function formatFull(rows: MemoryRow[]): string {
  return rows
    .map((r) => {
      const files = r.files ? `\nFiles: ${(JSON.parse(r.files) as string[]).join(", ")}` : "";
      return `#${r.id} ${r.project} [${r.kind}${r.status ? "/" + r.status : ""}] ${r.title} (${day(r.created_at)})\n${r.content}${files}`;
    })
    .join("\n\n---\n\n");
}
