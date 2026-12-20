import { McpAgent } from "agents/mcp";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  KINDS,
  saveMemory,
  recentContext,
  searchMemories,
  getMemories,
  updateMemory,
  deleteMemories,
  formatIndex,
  formatFull,
  type Kind,
} from "./store";

export interface Env {
  DB: D1Database;
  MEMORY_TOKEN: string;
  MCP_OBJECT: DurableObjectNamespace;
}

// Sent to every MCP client on connect. This is what nudges clients without hooks (e.g. Claude web) to save.
const INSTRUCTIONS = `code-mem is the user's long-term memory for coding work, shared across Claude Code CLI, desktop and web.
- At the start of a session, call recent_context with the project name (the repo or folder name) unless memory context was already provided.
- Before redoing or re-investigating something, check search_memory.
- After you finish a meaningful step (a feature, a fix, a decision), call save_memory with a 2-5 line summary: what changed, which files, what is left.
- If you learn a stored memory is wrong or outdated, fix it with update_memory or remove it with delete_memory.
Keep memories short. Never store secrets, tokens or passwords.`;

const text = (s: string) => ({ content: [{ type: "text" as const, text: s }] });
const SAVE_KINDS = KINDS.filter((k) => k !== "log") as [Kind, ...Kind[]];

export class MemoryMCP extends McpAgent<Env> {
  server = new McpServer({ name: "code-mem", version: "0.2.0" }, { instructions: INSTRUCTIONS });

  async init() {
    const db = this.env.DB;

    this.server.tool(
      "save_memory",
      "Save a short summary of work done (what changed, which files, what is left). Call after each meaningful step.",
      {
        project: z.string().describe("Project or repo name"),
        kind: z.enum(SAVE_KINDS).default("task"),
        title: z.string().max(200),
        content: z.string().max(4000).describe("Concise summary, a few lines"),
        files: z.array(z.string()).optional(),
        status: z.enum(["done", "in_progress", "blocked"]).optional(),
      },
      async (args) => text(`Saved memory #${await saveMemory(db, args)}`)
    );

    this.server.tool(
      "recent_context",
      "Compact list of the latest memories for a project. Call at the start of a session.",
      { project: z.string(), limit: z.number().int().min(1).max(50).default(15) },
      async ({ project, limit }) => text(await recentContext(db, project, limit))
    );

    this.server.tool(
      "search_memory",
      "Full-text search across memories. Returns ids and titles; fetch details with get_memory.",
      {
        query: z.string().min(1),
        project: z.string().optional(),
        limit: z.number().int().min(1).max(50).default(10),
      },
      async ({ query, project, limit }) => {
        const rows = await searchMemories(db, query, project, limit);
        return text(rows.length ? formatIndex(rows) : "No matches.");
      }
    );

    this.server.tool(
      "get_memory",
      "Get full content of specific memories by id.",
      { ids: z.array(z.number().int()).min(1).max(20) },
      async ({ ids }) => {
        const rows = await getMemories(db, ids);
        return text(rows.length ? formatFull(rows) : "Not found.");
      }
    );

    this.server.tool(
      "update_memory",
      "Correct a stored memory (title, content, status or kind).",
      {
        id: z.number().int(),
        title: z.string().max(200).optional(),
        content: z.string().max(4000).optional(),
        status: z.enum(["done", "in_progress", "blocked"]).optional(),
        kind: z.enum(SAVE_KINDS).optional(),
      },
      async ({ id, ...patch }) =>
        text((await updateMemory(db, id, patch)) ? `Updated #${id}` : `Nothing updated for #${id}`)
    );

    this.server.tool(
      "delete_memory",
      "Delete memories that are wrong or no longer useful.",
      { ids: z.array(z.number().int()).min(1).max(50) },
      async ({ ids }) => text(`Deleted ${await deleteMemories(db, ids)} memories`)
    );
  }
}

// ---------- REST API (used by Claude Code hooks; later by the dashboard) ----------

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

async function handleApi(request: Request, env: Env, url: URL): Promise<Response> {
  const db = env.DB;

  // GET /api/context?project=x  -> plain text for SessionStart hook
  if (url.pathname === "/api/context" && request.method === "GET") {
    const project = url.searchParams.get("project");
    if (!project) return json({ error: "project is required" }, 400);
    return new Response(await recentContext(db, project), { headers: { "content-type": "text/plain" } });
  }

  // POST /api/memories  -> save one memory (Stop / SessionEnd hooks)
  if (url.pathname === "/api/memories" && request.method === "POST") {
    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return json({ error: "invalid JSON" }, 400);
    }
    const kind = (KINDS as readonly string[]).includes(String(body.kind)) ? (body.kind as Kind) : "log";
    if (typeof body.project !== "string" || typeof body.title !== "string" || typeof body.content !== "string")
      return json({ error: "project, title and content are required strings" }, 400);
    const id = await saveMemory(db, {
      project: body.project,
      kind,
      title: body.title,
      content: body.content,
      files: Array.isArray(body.files) ? body.files.map(String) : undefined,
      status: typeof body.status === "string" ? body.status : null,
      session_id: typeof body.session_id === "string" ? body.session_id : null,
    });
    return json({ id }, 201);
  }

  // GET /api/memories?session_id=x  -> logs of one session (used to build the end-of-session summary)
  if (url.pathname === "/api/memories" && request.method === "GET") {
    const sid = url.searchParams.get("session_id");
    if (!sid) return json({ error: "session_id is required" }, 400);
    const { results } = await db
      .prepare("SELECT * FROM memories WHERE session_id = ? ORDER BY id LIMIT 200")
      .bind(sid)
      .all();
    return json(results);
  }

  return json({ error: "not found" }, 404);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/health") return new Response("ok");

    // Simple bearer-token auth for self-hosted single-user use. (OAuth comes next, for Claude web + dashboard.)
    const auth = request.headers.get("Authorization") ?? "";
    if (!env.MEMORY_TOKEN || auth !== `Bearer ${env.MEMORY_TOKEN}`) {
      return new Response("Unauthorized", { status: 401 });
    }

    if (url.pathname === "/mcp" || url.pathname.startsWith("/mcp/")) {
      return MemoryMCP.serve("/mcp").fetch(request, env, ctx);
    }
    if (url.pathname.startsWith("/api/")) return handleApi(request, env, url);

    return new Response("Not found", { status: 404 });
  },
};
