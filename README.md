# code-mem

Universal memory for Claude Code. One remote MCP server on Cloudflare (Workers + D1) that every Claude client can reach: the CLI, the desktop app and the web. Claude saves a short summary after each task and reads a compact index at the start of the next session, so it doesn't need to reread a whole old chat.

Self-hosted: each user deploys it to their own Cloudflare account. On the free tier, that costs nothing for one developer.

## Tools

| Tool | What it does |
|---|---|
| `save_memory` | Save a short summary of a task: title, a few lines, files touched, status |
| `recent_context` | Latest memories for a project, as one line each (call at session start) |
| `search_memory` | Full-text search, returns ids + titles only |
| `get_memory` | Full content for chosen ids |

Search returns a short index first and details only on request, to keep token use low.

## Deploy

```bash
npm install
npx wrangler login
npx wrangler d1 create code-mem        # copy the database_id into wrangler.jsonc
npm run db:init                        # create tables
npx wrangler secret put MEMORY_TOKEN   # pick a long random token
npm run deploy
```

Your server is now at `https://code-mem.<your-subdomain>.workers.dev/mcp`.

## Connect Claude Code (CLI)

```bash
claude mcp add --transport http code-mem https://code-mem.<your-subdomain>.workers.dev/mcp \
  --header "Authorization: Bearer <MEMORY_TOKEN>"
```

Then add this to your project's `CLAUDE.md` so Claude uses it on its own:

```md
## Memory (code-mem)
- At the start of a session, call `recent_context` with project "<project-name>".
- Before redoing past work, check `search_memory`.
- When you finish a task, call `save_memory` with a 2-5 line summary: what changed, which files, what is left.
```

## Local development

```bash
echo 'MEMORY_TOKEN=test123' > .dev.vars
npm run db:init:local
npm run dev        # http://localhost:8787/mcp
```

## Roadmap

- [ ] OAuth login (needed for Claude web / claude.ai custom connectors, which don't take a static bearer header)
- [ ] Claude Code hook that saves a summary automatically at session end
- [ ] Update / delete tools, project list
- [ ] Team mode: shared projects with per-user access
- [ ] One-click "Deploy to Cloudflare" button
