// Shared helpers for code-mem hooks. No dependencies: Node 18+ only.
import { execFileSync } from "node:child_process";
import { openSync, readSync, fstatSync, closeSync } from "node:fs";
import { basename, join } from "node:path";
import { tmpdir } from "node:os";
import { mkdirSync, writeFileSync } from "node:fs";

export const BASE = (process.env.CODE_MEM_URL || "").replace(/\/+$/, "");
export const TOKEN = process.env.CODE_MEM_TOKEN || "";

// Hooks must never break the user's session: exit quietly when unconfigured,
// and when we are the child `claude -p` process started by the summarizer.
export function guard() {
  if (!BASE || !TOKEN || process.env.CODE_MEM_CHILD) process.exit(0);
}

export async function readStdin() {
  let data = "";
  for await (const chunk of process.stdin) data += chunk;
  try {
    return JSON.parse(data || "{}");
  } catch {
    return {};
  }
}

export async function api(path, { method = "GET", body, timeoutMs = 4000 } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`code-mem ${method} ${path}: ${res.status}`);
  return res;
}

function git(cwd, args) {
  try {
    return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

// Project name: CODE_MEM_PROJECT > git remote repo name > git root folder > cwd folder.
export function projectName(cwd) {
  if (process.env.CODE_MEM_PROJECT) return process.env.CODE_MEM_PROJECT;
  const remote = git(cwd, ["remote", "get-url", "origin"]);
  if (remote) return basename(remote).replace(/\.git$/, "");
  const top = git(cwd, ["rev-parse", "--show-toplevel"]);
  return basename(top || cwd);
}

// Uncommitted changes as "M src/a.ts" style lines.
export function gitStatus(cwd) {
  const out = git(cwd, ["status", "--porcelain", "--untracked-files=all"]);
  return out ? out.split("\n").map((l) => l.trim()).filter(Boolean) : [];
}

// Read only the tail of a (possibly huge) transcript JSONL file.
export function readTranscriptTail(path, maxBytes = 2_000_000) {
  if (!path) return [];
  try {
    const fd = openSync(path, "r");
    const size = fstatSync(fd).size;
    const start = Math.max(0, size - maxBytes);
    const buf = Buffer.alloc(size - start);
    readSync(fd, buf, 0, buf.length, start);
    closeSync(fd);
    const lines = buf.toString("utf8").split("\n");
    if (start > 0) lines.shift(); // first line is probably cut
    const entries = [];
    for (const l of lines) {
      if (!l.trim()) continue;
      try {
        entries.push(JSON.parse(l));
      } catch {}
    }
    return entries;
  } catch {
    return [];
  }
}

// Plain text typed by the user (skips tool results, meta entries and slash-command wrappers).
export function userText(entry) {
  if (entry?.type !== "user" || entry.isMeta) return "";
  const c = entry.message?.content;
  let t = "";
  if (typeof c === "string") t = c;
  else if (Array.isArray(c)) t = c.filter((b) => b?.type === "text").map((b) => b.text).join("\n");
  t = t.trim();
  if (!t || t.startsWith("<command-") || t.startsWith("<local-command") || t.startsWith("<system-reminder>")) return "";
  return t;
}

export function assistantText(entry) {
  if (entry?.type !== "assistant") return "";
  const c = entry.message?.content;
  if (!Array.isArray(c)) return "";
  return c.filter((b) => b?.type === "text").map((b) => b.text).join("\n").trim();
}

export const oneLine = (s, n) => {
  const t = String(s || "").replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
};

// Per-session snapshot of `git status`, so each reply records only what changed since the last one.
export function statePath(sessionId) {
  return join(process.env.CLAUDE_PLUGIN_DATA || tmpdir(), "code-mem", `${String(sessionId || "unknown").replace(/[^\w-]/g, "")}.json`);
}
export function saveGitSnapshot(sessionId, status) {
  try {
    const f = statePath(sessionId);
    mkdirSync(join(f, ".."), { recursive: true });
    writeFileSync(f, JSON.stringify({ status }));
  } catch {}
}

// Plain text from a markdown-ish reply: drop emphasis and code markers.
export const plain = (s) => String(s || "").replace(/\*\*|__|`/g, "");
