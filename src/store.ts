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

// File names belong in the `files` field only. Older plugin versions also wrote them into the
// text as a "Changed: a, b, c" line, which showed every file twice. Drop that line here.
export function stripFileLine(content: string, files?: string[] | null): string {
  if (!files?.length) return content;
  return content.replace(/\n?Changed:[^\n]*$/, "").trimEnd();
}

export async function saveMemory(db: D1Database, m: NewMemory): Promise<number> {
  const res = await db
    .prepare(
      "INSERT INTO memories (project, kind, title, content, files, status, session_id) VALUES (?, ?, ?, ?, ?, ?, ?)"
    )
    .bind(
      m.project,
      m.kind,
      m.title.slice(0, 200),
      stripFileLine(m.content, m.files).slice(0, 8000),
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

// ---------- Dashboard queries ----------

export async function listProjects(db: D1Database) {
  return (
    await db
      .prepare(
        "SELECT project, COUNT(*) AS count, MAX(created_at) AS last_at FROM memories GROUP BY project ORDER BY last_at DESC"
      )
      .all<{ project: string; count: number; last_at: string }>()
  ).results;
}

export async function listMemories(
  db: D1Database,
  f: { project?: string; kind?: string; exclude?: string; q?: string; limit?: number; offset?: number }
): Promise<MemoryRow[]> {
  const limit = Math.min(Math.max(f.limit ?? 50, 1), 200);
  const offset = Math.max(f.offset ?? 0, 0);
  const where: string[] = [];
  const vals: unknown[] = [];
  let from = "memories m";
  if (f.q && toFtsQuery(f.q)) {
    from = "memories_fts f JOIN memories m ON m.id = f.rowid";
    where.push("memories_fts MATCH ?");
    vals.push(toFtsQuery(f.q));
  }
  if (f.project) (where.push("m.project = ?"), vals.push(f.project));
  if (f.kind) (where.push("m.kind = ?"), vals.push(f.kind));
  if (f.exclude) (where.push("m.kind != ?"), vals.push(f.exclude));
  const sql = `SELECT m.* FROM ${from} ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY m.id DESC LIMIT ? OFFSET ?`;
  return (await db.prepare(sql).bind(...vals, limit, offset).all<MemoryRow>()).results;
}

export async function stats(db: D1Database) {
  const total = await db
    .prepare(
      `SELECT COUNT(*) AS memories, COUNT(DISTINCT project) AS projects, COUNT(DISTINCT session_id) AS sessions,
              COALESCE(SUM(LENGTH(title) + LENGTH(content)), 0) AS chars,
              COALESCE(SUM(created_at >= datetime('now', '-7 days')), 0) AS memories_week,
              COUNT(DISTINCT CASE WHEN created_at >= datetime('now', '-7 days') THEN session_id END) AS sessions_week
       FROM memories`
    )
    .first<{ memories: number; projects: number; sessions: number; chars: number; memories_week: number; sessions_week: number }>();
  const byKind = (
    await db.prepare("SELECT kind, COUNT(*) AS count FROM memories GROUP BY kind ORDER BY count DESC").all<{
      kind: string;
      count: number;
    }>()
  ).results;
  const t = total ?? { memories: 0, projects: 0, sessions: 0, chars: 0, memories_week: 0, sessions_week: 0 };
  // ~4 characters per token is a rough rule of thumb for English text
  return { ...t, approx_tokens: Math.round(t.chars / 4), by_kind: byKind };
}

export type SessionRow = {
  session_id: string;
  project: string;
  started_at: string;
  ended_at: string;
  replies: number;
  summary_id: number | null;
  title: string | null;
  status: string | null;
};

// One row per Claude Code session: newest first, titled by its summary (or its first prompt).
export async function listSessions(db: D1Database, limit = 50, offset = 0): Promise<SessionRow[]> {
  const base = (
    await db
      .prepare(
        `SELECT session_id, MIN(project) AS project, MIN(created_at) AS started_at, MAX(created_at) AS ended_at,
                SUM(kind = 'log') AS replies, MAX(CASE WHEN kind = 'summary' THEN id END) AS summary_id, MIN(id) AS first_id
         FROM memories WHERE session_id IS NOT NULL AND session_id != 'unknown'
         GROUP BY session_id ORDER BY ended_at DESC LIMIT ? OFFSET ?`
      )
      .bind(Math.min(Math.max(limit, 1), 200), Math.max(offset, 0))
      .all<Omit<SessionRow, "title" | "status"> & { first_id: number }>()
  ).results;
  if (!base.length) return [];
  const ids = [...new Set(base.flatMap((r) => [r.summary_id, r.first_id]).filter((x): x is number => x != null))];
  const titles = new Map<number, { title: string; status: string | null }>();
  for (const m of await getMemories(db, ids)) titles.set(m.id, { title: m.title, status: m.status });
  return base.map(({ first_id, ...r }) => {
    const t = titles.get(r.summary_id ?? first_id);
    return { ...r, title: t?.title ?? null, status: r.summary_id ? (t?.status ?? null) : null };
  });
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
