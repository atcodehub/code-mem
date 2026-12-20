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
import type { Env } from "./env";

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

