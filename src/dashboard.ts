import { page } from "./html";

const DASH_CSS = `
header{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:18px}
header form{margin:0}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:22px}
.tile{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px}
.tile b{display:block;font-size:22px;font-variant-numeric:tabular-nums}
.tile span{color:var(--muted);font-size:13px}
.layout{display:grid;grid-template-columns:220px 1fr;gap:22px}
@media (max-width:760px){.layout{grid-template-columns:1fr}}
.projects button{display:flex;justify-content:space-between;width:100%;background:transparent;color:var(--fg);font-weight:500;padding:7px 10px;text-align:left}
.projects button.active{background:var(--chip)}
.projects small{color:var(--muted);font-variant-numeric:tabular-nums}
.filters{display:grid;grid-template-columns:1fr 160px;gap:8px;margin-bottom:14px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px;margin-bottom:10px}
.card .meta{display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:12px;color:var(--muted);margin-bottom:4px}
.chip{background:var(--chip);border-radius:999px;padding:1px 8px;font-size:12px;color:var(--fg)}
.chip.summary{background:var(--accent);color:var(--accent-fg)}
.card h3{margin:2px 0 6px;font-size:15px}
.card pre{white-space:pre-wrap;word-break:break-word;margin:0;font:13px/1.5 ui-monospace,Menlo,monospace;color:var(--fg)}
.card .files{font-size:12px;color:var(--muted);margin-top:6px;word-break:break-all}
.card .actions{display:flex;gap:6px;margin-top:10px}
.card .actions button{padding:5px 12px;font-size:13px}
.connect{margin-top:26px;font-size:13px}
.grant{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--line)}
.grant button{padding:5px 12px;font-size:13px}
.empty{color:var(--muted);padding:30px 0;text-align:center}
`;

const DASH_JS = `
const H = { "X-CodeMem": "1" };
const state = { project: "", kind: "", q: "", offset: 0 };
const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); for (const k of kids) e.append(k); return e; };

async function api(path, opts = {}) {
  const r = await fetch(path, { ...opts, headers: { ...H, ...(opts.body ? { "content-type": "application/json" } : {}) } });
  if (r.status === 401) { location.href = "/login"; throw new Error("signed out"); }
  if (!r.ok) throw new Error((await r.text()) || r.status);
  return r.status === 204 ? null : r.json();
}

async function loadStats() {
  const s = await api("/api/stats");
  const tiles = [["Memories", s.memories], ["Projects", s.projects], ["Sessions", s.sessions], ["Stored size", "~" + s.approx_tokens.toLocaleString() + " tokens"]];
  $("#tiles").replaceChildren(...tiles.map(([k, v]) => el("div", { className: "tile" }, el("b", { textContent: String(v) }), el("span", { textContent: k }))));
}

async function loadProjects() {
  const ps = await api("/api/projects");
  const total = ps.reduce((a, p) => a + p.count, 0);
  const mk = (name, label, count) => {
    const b = el("button", { className: state.project === name ? "active" : "" }, el("span", { textContent: label }), el("small", { textContent: String(count) }));
    b.onclick = () => { state.project = name; state.offset = 0; loadProjects(); loadList(); };
    return b;
  };
  $("#projects").replaceChildren(mk("", "All projects", total), ...ps.map((p) => mk(p.project, p.project, p.count)));
}

function card(m) {
  const files = m.files ? JSON.parse(m.files) : [];
  const c = el("div", { className: "card" });
  const view = () => {
    c.replaceChildren(
      el("div", { className: "meta" },
        el("span", { className: "chip " + m.kind, textContent: m.kind }),
        m.status ? el("span", { className: "chip", textContent: m.status }) : "",
        el("span", { textContent: m.project }),
        el("span", { textContent: "#" + m.id + " · " + new Date(m.created_at.replace(" ", "T") + "Z").toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) })),
      el("h3", { textContent: m.title }),
      el("pre", { textContent: m.content }),
      files.length ? el("div", { className: "files", textContent: "Files: " + files.join(", ") }) : "",
      el("div", { className: "actions" },
        Object.assign(el("button", { className: "secondary", textContent: "Edit" }), { onclick: edit }),
        Object.assign(el("button", { className: "danger", textContent: "Delete" }), { onclick: del })));
  };
  const edit = () => {
    const title = el("input", { value: m.title });
    const content = el("textarea", { value: m.content });
    const status = el("select", {}, ...["", "done", "in_progress", "blocked"].map((s) => el("option", { value: s, textContent: s || "(no status)", selected: (m.status || "") === s })));
    const save = el("button", { textContent: "Save" });
    save.onclick = async () => {
      const patch = { title: title.value, content: content.value, status: status.value || null };
      await api("/api/memories/" + m.id, { method: "PATCH", body: JSON.stringify(patch) });
      Object.assign(m, patch); view();
    };
    const cancel = Object.assign(el("button", { className: "secondary", textContent: "Cancel" }), { onclick: view });
    c.replaceChildren(title, content, status, el("div", { className: "actions" }, save, cancel));
  };
  const del = async () => {
    if (!confirm("Delete memory #" + m.id + "?")) return;
    await api("/api/memories/" + m.id, { method: "DELETE" });
    c.remove(); loadStats(); loadProjects();
  };
  view();
  return c;
}

async function loadList(append = false) {
  const p = new URLSearchParams({ limit: "50", offset: String(state.offset) });
  for (const k of ["project", "kind", "q"]) if (state[k]) p.set(k, state[k]);
  const rows = await api("/api/list?" + p);
  const list = $("#list");
  if (!append) list.replaceChildren();
  if (!rows.length && !append) list.append(el("div", { className: "empty", textContent: state.q ? "No matches." : "No memories yet. They appear here as you work with Claude Code." }));
  for (const m of rows) list.append(card(m));
  $("#more").hidden = rows.length < 50;
}

async function loadGrants() {
  const gs = await api("/api/grants");
  const box = $("#grants");
  if (!gs.length) { box.replaceChildren(el("p", { className: "muted", textContent: "No apps connected yet." })); return; }
  box.replaceChildren(...gs.map((g) => {
    const revoke = el("button", { className: "danger", textContent: "Revoke" });
    revoke.onclick = async () => {
      if (!confirm("Disconnect " + g.client + "? It will lose access right away.")) return;
      await api("/api/grants/" + encodeURIComponent(g.id), { method: "DELETE" });
      loadGrants();
    };
    return el("div", { className: "grant" },
      el("span", {}, el("b", { textContent: g.client }), el("small", { className: "muted", textContent: " · connected " + new Date(g.created_at * 1000).toLocaleDateString() })),
      revoke);
  }));
}

let t;
$("#q").oninput = (e) => { clearTimeout(t); t = setTimeout(() => { state.q = e.target.value.trim(); state.offset = 0; loadList(); }, 250); };
$("#kind").onchange = (e) => { state.kind = e.target.value; state.offset = 0; loadList(); };
$("#more").onclick = () => { state.offset += 50; loadList(true); };
$("#mcp-url").textContent = location.origin + "/mcp";
loadStats(); loadProjects(); loadList(); loadGrants();
`;

export function dashboardPage(): Response {
  const kinds = ["", "summary", "task", "decision", "bug", "todo", "note", "log"];
  return page(
    "code-mem",
    `<style>${DASH_CSS}</style>
<main>
  <header>
    <h1>code-mem</h1>
    <form method="post" action="/logout"><button class="secondary">Sign out</button></form>
  </header>
  <div class="tiles" id="tiles"></div>
  <div class="layout">
    <aside><h2>Projects</h2><div class="projects" id="projects"></div></aside>
    <section>
      <div class="filters">
        <input id="q" type="search" placeholder="Search memories…">
        <select id="kind">${kinds.map((k) => `<option value="${k}">${k || "All kinds"}</option>`).join("")}</select>
      </div>
      <div id="list"></div>
      <button id="more" class="secondary" hidden>Load more</button>
      <div class="connect muted">
        <h2>Connect</h2>
        Claude web or desktop: add a custom connector with the URL <code id="mcp-url"></code>, then approve it with your MEMORY_TOKEN.
        For Claude Code, see the README.
        <h2 style="margin-top:20px">Connected apps</h2>
        <div id="grants"></div>
      </div>
    </section>
  </div>
</main>
<script>${DASH_JS}</script>`
  );
}
