# code-mem

Universal memory for Claude Code. Your memory lives on your own Cloudflare account (Workers + D1), so every Claude client can reach the same memory: the CLI, the desktop app and the web.

Claude doesn't have to reread an old chat. When a session starts, it gets a compact index of past work. During the session, every reply is logged automatically, and when the session ends a short summary is saved.

- **Free and self-hosted.** It runs on your own Cloudflare free tier, and your data stays in your account.
- **Low on tokens.** Claude reads a short index first and fetches full details only when it needs them. Per-reply logs use no AI at all.
- **Doesn't depend on Claude remembering to save.** In Claude Code, hooks handle the saving every time.

## 1. Deploy your server (one click)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/atcodehub/code-mem)

Cloudflare copies this repo to your GitHub, creates the D1 database and a KV namespace (for OAuth), runs the migrations and deploys the Worker. On the setup page you'll be asked for one value:

- `MEMORY_TOKEN`: any long random string. This is your password, so keep it safe and never paste it into a chat.

When it's done, you have a URL like `https://code-mem.<you>.workers.dev`.

## 2. Install the Claude Code plugin

First, tell Claude Code where your server is. Add this to `~/.claude/settings.json`:

```json
{
  "env": {
    "CODE_MEM_URL": "https://code-mem.<you>.workers.dev",
    "CODE_MEM_TOKEN": "<your MEMORY_TOKEN>"
  }
}
```

Then, inside Claude Code:

```
/plugin marketplace add atcodehub/code-mem
/plugin install code-mem@code-mem
```

Installing the plugin sets up both the MCP connection and the hooks:

| Hook | When | What it does | Tokens |
|---|---|---|---|
| SessionStart | session starts | adds the project's recent memory to Claude's context | ~200 |
| Stop | after every reply | saves what you asked, the start of Claude's answer, and the files changed | 0 |
| SessionEnd | session ends | in the background, writes a short summary with your own Claude (Haiku) | small |

The project name is taken from the git remote (or the folder name). To override it, set `CODE_MEM_PROJECT`.

## 3. Claude on the web and desktop (OAuth)

In Claude, add a custom connector with the URL `https://code-mem.<you>.workers.dev/mcp`. Claude opens your server's approval page. Enter your `MEMORY_TOKEN` there and click **Allow**. Your token never goes to Claude: the connector gets its own OAuth token. To disconnect it, use **Connected apps** in the dashboard.

Clients without hooks get instructions from the server when they connect, telling them to load context and save after each meaningful step. This works most of the time, but it isn't guaranteed. To make it more reliable, add this to your repo's `CLAUDE.md`:

```md
## Memory (code-mem)
- At session start, call `recent_context` for this project unless memory was already provided.
- After each meaningful step, call `save_memory` with a 2-5 line summary: what changed, which files, what is left.
```

## 4. Dashboard

Open `https://code-mem.<you>.workers.dev` and sign in with your `MEMORY_TOKEN`.

| Screen | What it does |
|---|---|
| Overview | Picks up where you left off: the latest session summary with its next step, weekly stats, a timeline, projects and connected apps |
| Memories | Search and filter by project or kind; click one to edit its title, content, kind or status, or delete it |
| Sessions | Every Claude Code session, with its summary and every reply logged along the way; "Copy as prompt" to paste context into a new chat |
| Apps | Copy-paste setup for Claude Code and for Claude web/desktop, and who has access (revoke OAuth apps here) |
| Settings | Server info, how to change `MEMORY_TOKEN`, sign out |

On a new server with no memories yet, the Overview shows a setup checklist instead.

## How sign-in works

There is a single owner and a single secret, `MEMORY_TOKEN`:

| Who | How |
|---|---|
| Claude Code hooks + CLI MCP | `Authorization: Bearer <MEMORY_TOKEN>` |
| Claude web / desktop connector | OAuth 2.1 (dynamic client registration + PKCE); you approve with `MEMORY_TOKEN` |
| Dashboard | signs in with `MEMORY_TOKEN`; uses a signed, HttpOnly, SameSite=Strict cookie for 7 days |

Changing `MEMORY_TOKEN` (`npx wrangler secret put MEMORY_TOKEN`) signs out the dashboard and stops the hooks until you update them. It does **not** disconnect OAuth apps; revoke those under Connected apps. Use a long random value, because it's also your password.

## MCP tools

| Tool | What it does |
|---|---|
| `recent_context` | Latest memories for a project, one line each |
| `search_memory` | Full-text search; returns ids and titles |
| `get_memory` | Full content for the ids you pick |
| `save_memory` | Saves a short summary of a step |
| `update_memory` | Corrects a memory |
| `delete_memory` | Removes wrong or outdated memories |

## Local development

```bash
npm install
cp .dev.vars.example .dev.vars
npm run db:migrate:local
npm run dev        # http://localhost:8787/mcp
```

## Roadmap

- [x] Remote MCP server on Workers + D1, with full-text search
- [x] Claude Code plugin: SessionStart, Stop and SessionEnd hooks
- [x] One-click Deploy to Cloudflare
- [x] OAuth login (for Claude web and desktop connectors)
- [x] Web dashboard: overview, memories, sessions, apps, settings, first-run checklist
- [ ] Export to JSON · clean up old logs · delete a project's memories
- [ ] Later: team mode, plans

## License

Apache License 2.0. See [LICENSE](LICENSE).

Icons: [Lucide](https://lucide.dev) (ISC License), bundled in `public/dash/icons.js` and `src/icons.ts`.
