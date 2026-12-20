import { McpAgent } from "agents/mcp";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

export interface Env {
  DB: D1Database;
  MEMORY_TOKEN: string;
  MCP_OBJECT: DurableObjectNamespace;
}

type MemoryRow = {
  id: number;
  project: string;
  kind: string;
  title: string;
  content: string;
  files: string | null;
  status: string | null;
  created_at: string;
};

const KINDS = ["task", "decision", "note", "bug", "todo"] as const;

// Turn free text into a safe FTS5 query: every word becomes a quoted prefix term.
function toFtsQuery(input: string): string {
  const terms = input
    .split(/\s+/)
    .map((t) => t.replace(/"/g, "").trim())
    .filter(Boolean);
  return terms.map((t) => `"${t}"*`).join(" OR ");
}

const text = (s: string) => ({ content: [{ type: "text" as const, text: s }] });

export class MemoryMCP extends McpAgent<Env> {
  server = new McpServer({ name: "code-mem", version: "0.1.0" });

  async init() {
    const db = this.env.DB;

    // 1) Write a short memory after a task. Keep it a summary, not a transcript.
    this.server.tool(
      "save_memory",
      "Save a short summary of work done (what changed, which files, what is left). Call at the end of a task.",
      {
        project: z.string().describe("Project or repo name, e.g. 'atcode-in'"),
        kind: z.enum(KINDS).default("task"),
        title: z.string().max(200),
        content: z.string().max(4000).describe("Concise summary, a few lines"),
        files: z.array(z.string()).optional(),
        status: z.enum(["done", "in_progress", "blocked"]).optional(),
      },
      async ({ project, kind, title, content, files, status }) => {
        const res = await db
          .prepare(
            "INSERT INTO memories (project, kind, title, content, files, status) VALUES (?, ?, ?, ?, ?, ?)"
          )
          .bind(project, kind, title, content, files ? JSON.stringify(files) : null, status ?? null)
          .run();
        return text(`Saved memory #${res.meta.last_row_id}`);
      }
    );

    // 2) Start-of-session context: a compact index only, to keep tokens low.
    this.server.tool(
      "recent_context",
      "Get a compact list of the latest memories for a project. Call at the start of a session.",
      {
        project: z.string(),
        limit: z.number().int().min(1).max(50).default(15),
      },
      async ({ project, limit }) => {
        const { results } = await db
          .prepare(
            "SELECT id, kind, title, status, created_at FROM memories WHERE project = ? ORDER BY id DESC LIMIT ?"
          )
          .bind(project, limit)
          .all<Pick<MemoryRow, "id" | "kind" | "title" | "status" | "created_at">>();
        if (!results.length) return text(`No memories yet for "${project}".`);
        const lines = results.map(
          (r) => `#${r.id} [${r.kind}${r.status ? "/" + r.status : ""}] ${r.title} (${r.created_at.slice(0, 10)})`
        );
        return text(lines.join("\n") + "\n\nUse get_memory with ids for details.");
      }
    );

    // 3) Keyword search, returns an index first (ids + titles), not full content.
    this.server.tool(
      "search_memory",
      "Full-text search across memories. Returns ids and titles; fetch details with get_memory.",
      {
        query: z.string().min(1),
        project: z.string().optional(),
        limit: z.number().int().min(1).max(50).default(10),
      },
      async ({ query, project, limit }) => {
        const fts = toFtsQuery(query);
        if (!fts) return text("Empty query.");
        const sql = project
          ? `SELECT m.id, m.project, m.kind, m.title, m.created_at FROM memories_fts f
             JOIN memories m ON m.id = f.rowid
             WHERE memories_fts MATCH ? AND m.project = ? ORDER BY rank LIMIT ?`
          : `SELECT m.id, m.project, m.kind, m.title, m.created_at FROM memories_fts f
             JOIN memories m ON m.id = f.rowid
             WHERE memories_fts MATCH ? ORDER BY rank LIMIT ?`;
        const stmt = project ? db.prepare(sql).bind(fts, project, limit) : db.prepare(sql).bind(fts, limit);
        const { results } = await stmt.all<Pick<MemoryRow, "id" | "project" | "kind" | "title" | "created_at">>();
        if (!results.length) return text("No matches.");
        return text(
          results
            .map((r) => `#${r.id} ${r.project} [${r.kind}] ${r.title} (${r.created_at.slice(0, 10)})`)
            .join("\n")
        );
      }
    );

    // 4) Full details for chosen ids only.
    this.server.tool(
      "get_memory",
      "Get full content of specific memories by id.",
      { ids: z.array(z.number().int()).min(1).max(20) },
      async ({ ids }) => {
        const placeholders = ids.map(() => "?").join(",");
        const { results } = await db
          .prepare(`SELECT * FROM memories WHERE id IN (${placeholders}) ORDER BY id`)
          .bind(...ids)
          .all<MemoryRow>();
        if (!results.length) return text("Not found.");
        return text(
          results
            .map((r) => {
              const files = r.files ? `\nFiles: ${(JSON.parse(r.files) as string[]).join(", ")}` : "";
              return `#${r.id} ${r.project} [${r.kind}${r.status ? "/" + r.status : ""}] ${r.title}\n${r.content}${files}`;
            })
            .join("\n\n---\n\n")
        );
      }
    );
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/health") return new Response("ok");

    // Simple bearer-token auth for self-hosted single-user use.
    const auth = request.headers.get("Authorization") ?? "";
    if (!env.MEMORY_TOKEN || auth !== `Bearer ${env.MEMORY_TOKEN}`) {
      return new Response("Unauthorized", { status: 401 });
    }

    if (url.pathname === "/mcp" || url.pathname.startsWith("/mcp/")) {
      return MemoryMCP.serve("/mcp").fetch(request, env, ctx);
    }

    return new Response("Not found", { status: 404 });
  },
};
