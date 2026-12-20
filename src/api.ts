// REST API. Used by Claude Code hooks (bearer token) and by the dashboard (session cookie).
import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import type { Env } from "./env";
import { VERSION } from "./version";
import {
  KINDS,
  saveMemory,
  recentContext,
  updateMemory,
  deleteMemories,
  listProjects,
  listMemories,
  stats,
  listSessions,
  getMemories,
  type Kind,
} from "./store";

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

async function body(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const b = await request.json();
    return b && typeof b === "object" ? (b as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const STATUSES = ["done", "in_progress", "blocked"];

export async function handleApi(
  request: Request,
  env: Env,
  url: URL,
  oauth: () => OAuthHelpers
): Promise<Response> {
  const db = env.DB;
  const path = url.pathname;
  const q = url.searchParams;

  // ----- used by hooks -----

  if (path === "/api/context" && request.method === "GET") {
    const project = q.get("project");
    if (!project) return json({ error: "project is required" }, 400);
    return new Response(await recentContext(db, project), { headers: { "content-type": "text/plain" } });
  }

  if (path === "/api/memories" && request.method === "POST") {
    const b = await body(request);
    if (!b || typeof b.project !== "string" || typeof b.title !== "string" || typeof b.content !== "string")
      return json({ error: "project, title and content are required strings" }, 400);
    const kind = (KINDS as readonly string[]).includes(String(b.kind)) ? (b.kind as Kind) : "log";
    const id = await saveMemory(db, {
      project: b.project,
      kind,
      title: b.title,
      content: b.content,
      files: Array.isArray(b.files) ? b.files.map(String) : undefined,
      status: typeof b.status === "string" && STATUSES.includes(b.status) ? b.status : null,
      session_id: typeof b.session_id === "string" ? b.session_id : null,
    });
    return json({ id }, 201);
  }

  if (path === "/api/memories" && request.method === "GET") {
    const sid = q.get("session_id");
    if (!sid) return json({ error: "session_id is required" }, 400);
    const { results } = await db
      .prepare("SELECT * FROM memories WHERE session_id = ? ORDER BY id LIMIT 200")
      .bind(sid)
      .all();
    return json(results);
  }

  // ----- used by the dashboard -----

  if (path === "/api/projects" && request.method === "GET") return json(await listProjects(db));
  if (path === "/api/stats" && request.method === "GET") return json(await stats(db));

  if (path === "/api/list" && request.method === "GET") {
    return json(
      await listMemories(db, {
        project: q.get("project") || undefined,
        kind: q.get("kind") || undefined,
        exclude: q.get("exclude") || undefined,
        q: q.get("q") || undefined,
        limit: Number(q.get("limit")) || 50,
        offset: Number(q.get("offset")) || 0,
      })
    );
  }

  if (path === "/api/sessions" && request.method === "GET") {
    return json(await listSessions(db, Number(q.get("limit")) || 50, Number(q.get("offset")) || 0));
  }

  if (path === "/api/info" && request.method === "GET") return json({ version: VERSION });

  // Connected apps (OAuth grants), so the owner can cut off a connector
  if (path === "/api/grants" && request.method === "GET") {
    const { items } = await oauth().listUserGrants("owner");
    return json(
      items.map((g) => ({
        id: g.id,
        client: g.metadata?.clientName ?? g.clientId,
        created_at: g.createdAt,
        expires_at: g.expiresAt ?? null,
      }))
    );
  }
  const g = path.match(/^\/api\/grants\/([\w:-]+)$/);
  if (g && request.method === "DELETE") {
    await oauth().revokeGrant(g[1], "owner");
    return new Response(null, { status: 204 });
  }

  const m = path.match(/^\/api\/memories\/(\d+)$/);
  if (m) {
    const id = Number(m[1]);
    if (request.method === "GET") {
      const [row] = await getMemories(db, [id]);
      return row ? json(row) : json({ error: "not found" }, 404);
    }
    if (request.method === "DELETE") {
      return (await deleteMemories(db, [id])) ? new Response(null, { status: 204 }) : json({ error: "not found" }, 404);
    }
    if (request.method === "PATCH") {
      const b = await body(request);
      if (!b) return json({ error: "invalid JSON" }, 400);
      const patch: Parameters<typeof updateMemory>[2] = {};
      if (typeof b.title === "string" && b.title.trim()) patch.title = b.title;
      if (typeof b.content === "string") patch.content = b.content;
      if (b.status === null || (typeof b.status === "string" && STATUSES.includes(b.status)))
        patch.status = b.status as string | null;
      if (typeof b.kind === "string" && (KINDS as readonly string[]).includes(b.kind)) patch.kind = b.kind as Kind;
      return (await updateMemory(db, id, patch)) ? json({ ok: true }) : json({ error: "not found or nothing to update" }, 404);
    }
  }

  return json({ error: "not found" }, 404);
}
