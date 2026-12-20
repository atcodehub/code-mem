// code-mem dashboard. Plain JS, no build step. All data is rendered with textContent, never innerHTML.
(() => {
  "use strict";

  // ---------- helpers ----------
  const H = { "X-CodeMem": "1" };
  async function api(path, opts = {}) {
    const r = await fetch(path, {
      ...opts,
      headers: { ...H, ...(opts.body ? { "content-type": "application/json" } : {}) },
    });
    if (r.status === 401) { location.href = "/login"; throw new Error("signed out"); }
    if (!r.ok) throw new Error((await r.text()) || String(r.status));
    return r.status === 204 ? null : r.json();
  }

  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === false || v == null) continue;
      if (k === "class") e.className = v;
      else if (k === "style") e.style.cssText = v;
      else if (k.startsWith("on")) e.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === "value") e.value = v;
      else e.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      e.append(kid.nodeType ? kid : String(kid));
    }
    return e;
  }

  // replaceChildren() would print null/false as text, so filter them out.
  const fill = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false));

  const SVG_NS = "http://www.w3.org/2000/svg";
  // Lucide icons, bundled in /dash/icons.js as [tag, attrs] nodes.
  function icon(name, { size = 18, stroke = "currentColor", width = 2 } = {}) {
    const s = document.createElementNS(SVG_NS, "svg");
    for (const [k, v] of Object.entries({ width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke, "stroke-width": width, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", class: "lucide lucide-" + name })) s.setAttribute(k, v);
    for (const [tag, attrs] of (window.LUCIDE && window.LUCIDE[name]) || []) {
      const el = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      s.append(el);
    }
    return s;
  }
  const ic = (name, size = 16) => icon(name, { size });

  // Dates from D1 are "YYYY-MM-DD HH:MM:SS" in UTC.
  const toDate = (s) => new Date(String(s).replace(" ", "T") + "Z");
  function ago(s) {
    const sec = Math.max(0, (Date.now() - toDate(s).getTime()) / 1000);
    if (sec < 60) return "just now";
    if (sec < 3600) return Math.floor(sec / 60) + " min ago";
    if (sec < 86400) return Math.floor(sec / 3600) + " h ago";
    if (sec < 172800) return "Yesterday";
    if (sec < 7 * 86400) return Math.floor(sec / 86400) + " days ago";
    return toDate(s).toLocaleDateString([], { day: "numeric", month: "short" });
  }
  const clock = (s) => toDate(s).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  function dayLabel(s) {
    const d = toDate(s), now = new Date();
    const key = (x) => x.toDateString();
    const y = new Date(now); y.setDate(now.getDate() - 1);
    if (key(d) === key(now)) return "Today";
    if (key(d) === key(y)) return "Yesterday";
    return d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
  }
  const files = (m) => { try { return m.files ? JSON.parse(m.files) : []; } catch { return []; } };
  const bullets = (text) => String(text || "").split("\n").map((l) => l.trim()).filter((l) => l.startsWith("-")).map((l) => l.replace(/^-\s*/, ""));
  const stripMd = (t) => String(t || "").replace(/\*\*|__|`/g, "");
  const resultOf = (log) => stripMd(((log.content || "").split("\n").find((x) => x.startsWith("Result:")) || "").replace(/^Result:\s*/, ""));
  // Long file lists collapse to the first few, with a toggle for the rest.
  function fileChips(list, n = 8) {
    const wrap = h("div", { style: "display:flex;flex-wrap:wrap;gap:6px;align-items:center" });
    const draw = (all) => fill(wrap, ...(all ? list : list.slice(0, n)).map((x) => h("span", { class: "file" }, x)),
      list.length > n ? h("button", { type: "button", class: "linkish", onclick: () => draw(!all) }, all ? "Show fewer" : "+" + (list.length - n) + " more") : null);
    draw(false);
    return wrap;
  }
  function fileLine(list, n = 4) {
    const wrap = h("div", { class: "mono small muted" });
    const draw = (all) => fill(wrap, (all ? list : list.slice(0, n)).join(" · "),
      list.length > n ? [" ", h("button", { type: "button", class: "linkish", onclick: () => draw(!all) }, all ? "show fewer" : "+" + (list.length - n) + " more files")] : null);
    draw(false);
    return wrap;
  }
  const status = (s) => (s || "").replace("_", " ");
  const statusChip = (s) => s ? h("span", { class: "chip " + ({ done: "ok", in_progress: "warn", blocked: "bad" }[s] || "") }, status(s)) : null;

  const KIND = {
    summary: ["sparkles", "#E8F7CF", "#2E5A0C"], decision: ["scale", "#DDF3EE", "#0F5446"], todo: ["list-todo", "#FFF0D6", "#7A4A06"],
    bug: ["bug", "#FDE2E2", "#8F1D1D"], task: ["square-check", "#E6ECFB", "#23397A"], note: ["sticky-note", "#EEE8FB", "#4A2A8A"], log: ["message-square-text", "#ECEEEA", "#3F4642"],
  };
  const kindBadge = (k) => { const [name, bg, fg] = KIND[k] || KIND.note; return h("span", { class: "kind", style: `background:${bg};color:${fg}`, title: k, role: "img", "aria-label": k }, icon(name, { size: 18 })); };
  const kindChip = (k) => { const [name, bg, fg] = KIND[k] || KIND.note; return h("span", { class: "chip", style: `background:${bg};color:${fg}` }, icon(name, { size: 13, width: 2.4 }), k); };
  const PROJECT_COLORS = ["#111613", "#3D8B5A", "#9BC97B", "#C6F36B", "#7A8C80", "#D7EDB4"];

  function toast(msg) {
    const t = h("div", { class: "toast", role: "status" }, icon("circle-check", { size: 16, stroke: "#C6F36B" }), msg);
    document.body.append(t);
    setTimeout(() => t.remove(), 1800);
  }
  async function copy(text, what = "Copied") {
    try { await navigator.clipboard.writeText(text); toast(what); }
    catch { toast("Couldn't copy. Select the text and copy it yourself."); }
  }
  const codeBlock = (text) => h("div", { class: "code-wrap" }, h("pre", { class: "code" }, text), h("button", { type: "button", class: "btn sm", onclick: () => copy(text) }, ic("copy", 14), "Copy"));

  // ---------- layout ----------
  const app = document.getElementById("app");
  const ORIGIN = location.origin;

  function header(active) {
    const tab = (id, label, name) => h("a", { href: "#/" + (id === "overview" ? "" : id), "aria-current": active === id ? "page" : false }, ic(name), label);
    return h("header", { class: "top" },
      h("div", { class: "top-left" },
        h("a", { class: "brand", href: "#/" }, h("span", { class: "logo" }, icon("lightbulb", { size: 18, stroke: "#C6F36B", width: 2.2 })), "code-mem"),
        h("nav", { class: "tabs", "aria-label": "Main" }, tab("overview", "Overview", "layout-dashboard"), tab("memories", "Memories", "library"), tab("sessions", "Sessions", "history"), tab("apps", "Apps", "plug"))),
      h("a", { class: "icon-btn", href: "#/settings", "aria-label": "Settings", "aria-current": active === "settings" ? "page" : false }, icon("settings")));
  }
  const currentPage = () => location.hash.replace(/^#\/?/, "").split("?")[0].split("/")[0] || "overview";
  function render(active, ...content) {
    // A slower, older page load must not draw over the page the user has moved to.
    if (active !== currentPage()) return;
    fill(app, h("div", { class: "shell" }, header(active), ...content));
    window.scrollTo(0, 0);
  }
  const loading = () => h("p", { class: "muted" }, "Loading…");
  const failed = (e) => h("p", { class: "error" }, "Something went wrong: " + e.message);

  // ---------- Overview ----------
  async function overview() {
    render("overview", loading());
    const [st, projects, grants, latestSummary, latestLog, latestOther] = await Promise.all([
      api("/api/stats"), api("/api/projects"), api("/api/grants"),
      api("/api/list?kind=summary&limit=1"), api("/api/list?kind=log&limit=1"), api("/api/list?exclude=log&limit=1"),
    ]);
    if (!st.memories) return welcome(grants);

    // What to show in the hero: a session still running (newer reply log, no summary yet),
    // else the latest session summary, else the latest saved memory.
    const sum = latestSummary[0], log = latestLog[0];
    const live = log && (!sum || (toDate(log.created_at) > toDate(sum.created_at) && sum.session_id !== log.session_id));
    const top = live ? log : sum || latestOther[0] || log;
    const bs = bullets(top.content);
    const NEXT_RE = /^(next( step)?|left|todo|remaining)\s*:\s*/i;
    const nextIdx = top.status !== "done" ? bs.findIndex((b) => NEXT_RE.test(b)) : -1;
    const next = nextIdx >= 0 ? bs[nextIdx].replace(NEXT_RE, "") : (top.status !== "done" && bs.length > 1 ? bs[bs.length - 1] : null);
    const cap = (x) => (x ? x.charAt(0).toUpperCase() + x.slice(1) : x);
    const done = nextIdx >= 0 ? bs.filter((_, i) => i !== nextIdx) : (next ? bs.slice(0, -1) : bs);
    const fl = files(top);

    const heroTop = (label, name) => h("div", { style: "display:flex;flex-wrap:wrap;gap:10px;align-items:center;font-size:13px" },
      h("span", { class: "chip lime" }, icon(name, { size: 13, width: 2.4 }), label), h("span", { class: "muted" }, top.project + " · " + ago(top.created_at)));
    const openBtn = top.session_id
      ? h("a", { class: "btn light", href: "#/sessions/" + encodeURIComponent(top.session_id) }, "Open session", ic("arrow-right"))
      : h("a", { class: "btn light", href: "#/memories/" + top.id }, "Open memory", ic("arrow-right"));
    const hero = live
      ? h("section", { class: "hero card dark" },
          heroTop("Session in progress", "terminal"),
          h("h1", { class: "clamp-3", title: top.title }, stripMd(top.title)),
          h("div", { style: "display:flex;flex-wrap:wrap;gap:14px" },
            h("div", { class: "box" }, h("div", { class: "label muted" }, "Latest result"), h("div", { class: "clamp-4", style: "color:#E4E8E5" }, resultOf(top) || "No reply text saved.")),
            h("div", { class: "box" }, h("div", { class: "label", style: "color:var(--lime)" }, "Summary"), h("div", { style: "color:#E4E8E5" }, "Saved when this session ends. Every reply until then is logged in Sessions."))),
          h("div", { class: "between" }, h("span", { class: "mono small muted" }, fl.length ? fl.length + (fl.length === 1 ? " file" : " files") + " changed" : ""), openBtn))
      : h("section", { class: "hero card dark" },
      heroTop("Pick up where you left off", "sparkles"),
      h("h1", { class: "clamp-3" }, stripMd(top.title.replace(/^Session:\s*/, ""))),
      bs.length
        ? h("div", { style: "display:flex;flex-wrap:wrap;gap:14px" },
            h("div", { class: "box" }, h("div", { class: "label muted" }, "Done"), ...done.slice(0, 4).map((d) => h("div", { style: "color:#E4E8E5" }, stripMd(d)))),
            next ? h("div", { class: "box" }, h("div", { class: "label", style: "color:var(--lime)" }, "Next step"), h("div", { style: "color:#E4E8E5" }, cap(next))) : null)
        : h("p", { class: "clamp-4", style: "color:#E4E8E5;white-space:pre-line" }, stripMd(top.content)),
      h("div", { class: "between" },
        h("span", { class: "mono small muted" }, fl.slice(0, 2).join(" · ") + (fl.length > 2 ? " · +" + (fl.length - 2) + " files" : "")),
        openBtn));

    const stat = (label, n, note, lime) => h("div", { class: "stat" + (lime ? " lime" : "") },
      h("div", { style: "font-size:13px;font-weight:600;color:var(--ink-2)" }, label),
      h("div", {}, h("div", { class: "n" }, n), h("div", { class: "small", style: "color:var(--muted);margin-top:6px" }, note)));
    const tokens = st.approx_tokens >= 1000 ? (st.approx_tokens / 1000).toFixed(1) + "k" : String(st.approx_tokens);
    const stats = h("div", { class: "stats" },
      stat("Memories", st.memories.toLocaleString(), "+" + st.memories_week + " this week"),
      stat("Sessions", String(st.sessions_week), "this week", true),
      stat("Projects", String(st.projects), "with memory"),
      stat("Stored", tokens, "tokens, approx."));

    // Timeline with kind filter
    const tl = h("div", {});
    let kind = "";
    const pills = h("div", { class: "pills", role: "group", "aria-label": "Filter by kind" });
    const FILTERS = [["", "All"], ["summary", "Summaries"], ["decision", "Decisions"], ["todo", "To-dos"], ["bug", "Bugs"]];
    async function loadTimeline() {
      fill(pills, ...FILTERS.map(([k, l]) => h("button", { type: "button", class: "pill", "aria-pressed": String(kind === k), onclick: () => { kind = k; loadTimeline(); } }, l)));
      const rows = await api("/api/list?limit=8" + (kind ? "&kind=" + kind : "&exclude=log"));
      fill(tl, ...(rows.length ? rows.map((m) => h("a", { class: "timeline-item", href: "#/memories/" + m.id, style: "color:inherit;text-decoration:none" },
        kindBadge(m.kind),
        h("div", { style: "flex:1;min-width:0;display:flex;flex-direction:column;gap:3px" },
          h("div", { style: "display:flex;flex-wrap:wrap;gap:8px;align-items:baseline" }, h("span", { class: "t" }, m.title), h("span", { class: "small muted" }, m.project + " · " + ago(m.created_at))),
          h("div", { style: "color:var(--ink-2);white-space:pre-line;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical" }, stripMd(m.content)),
          files(m).length ? h("div", { class: "mono small muted" }, files(m).slice(0, 3).join(" · ")) : null)))
        : [h("div", { class: "empty" }, "Nothing here yet.")]));
    }
    await loadTimeline();

    const total = projects.reduce((a, p) => a + p.count, 0) || 1;
    const top5 = projects.slice(0, 5);
    const projCard = h("section", { class: "card" },
      h("h2", { class: "title-ic", style: "margin-bottom:14px" }, ic("folder", 18), "Projects"),
      h("div", { class: "bar", role: "img", "aria-label": "Share of memories by project" },
        ...top5.map((p, i) => h("div", { style: `width:${(p.count / total) * 100}%;background:${PROJECT_COLORS[i]}` }))),
      ...top5.map((p, i) => h("a", { href: "#/memories?project=" + encodeURIComponent(p.project), class: "between", style: "padding-top:12px;color:inherit;text-decoration:none" },
        h("span", { style: "display:flex;align-items:center;gap:9px" }, h("span", { class: "dot", style: "background:" + PROJECT_COLORS[i] }), p.project),
        h("span", { class: "mono small muted" }, String(p.count)))));

    const appsCard = await appsMini(grants);

    render("overview",
      h("div", { class: "row stretch" }, hero, stats),
      h("div", { class: "row" },
        h("section", { class: "card grow-2" }, h("div", { class: "between", style: "margin-bottom:6px" }, h("h2", { class: "title-ic", style: "font-size:18px" }, ic("history", 18), "Timeline"), pills), tl,
          h("a", { href: "#/memories", class: "small strong", style: "display:inline-block;margin-top:10px" }, "See all memories", ic("arrow-right", 14))),
        h("div", { class: "col grow-1" }, projCard, appsCard)));
  }

  async function appsMini(grants) {
    const lastLog = (await api("/api/list?kind=log&limit=1"))[0];
    const live = lastLog && Date.now() - toDate(lastLog.created_at).getTime() < 7 * 86400e3;
    return h("section", { class: "card" },
      h("h2", { class: "title-ic", style: "margin-bottom:8px" }, ic("plug", 18), "Connected apps"),
      h("div", { class: "list-row" },
        h("div", {}, h("div", { class: "strong" }, "Claude Code"), h("div", { class: "small muted" }, lastLog ? "Plugin · last save " + ago(lastLog.created_at) : "Plugin not seen yet")),
        h("span", { class: "chip " + (live ? "ok" : "") }, live ? "Live" : "Idle")),
      ...grants.slice(0, 3).map((g) => h("div", { class: "list-row" },
        h("div", {}, h("div", { class: "strong" }, g.client), h("div", { class: "small muted" }, "OAuth · since " + new Date(g.created_at * 1000).toLocaleDateString([], { day: "numeric", month: "short" }))),
        h("a", { class: "btn sm", href: "#/apps" }, "Manage", ic("arrow-right", 14)))),
      grants.length ? null : h("div", { class: "list-row" }, h("span", { class: "small muted" }, "Claude web or desktop not connected"), h("a", { class: "btn sm", href: "#/apps" }, ic("plug", 14), "Connect")));
  }

  // ---------- Welcome (no memories yet) ----------
  function welcome(grants) {
    const webDone = grants.length > 0;
    const doneCount = 1 + (webDone ? 1 : 0);
    const step = (n, title, sub, state, action) => h("div", { class: "step" + (state === "current" ? " current" : "") },
      h("span", { class: "num " + (state === "done" ? "done" : state === "current" ? "on" : "") }, state === "done" ? icon("check", { size: 16, stroke: "#C6F36B", width: 3 }) : String(n)),
      h("div", { style: "flex:1;display:flex;flex-direction:column;gap:8px" },
        h("div", {}, h("div", { class: "strong", style: state === "done" ? "color:var(--muted);text-decoration:line-through" : "" }, title), h("div", { class: "small muted" }, sub)),
        action || null));
    const tile = (k, title, text) => h("div", { class: "card", style: "display:flex;flex-direction:column;gap:10px" }, kindBadge(k), h("div", { class: "strong", style: "font-size:16px" }, title), h("div", { style: "color:var(--ink-2)" }, text));
    render("overview",
      h("div", { class: "row stretch" },
        h("section", { class: "card dark grow-3", style: "padding:36px;display:flex;flex-direction:column;gap:18px;border-radius:28px" },
          h("span", { class: "chip lime", style: "align-self:flex-start" }, "Your server is live"),
          h("h1", { style: "font-size:44px;line-height:1.06;font-weight:800;letter-spacing:-0.035em;max-width:640px" }, "Welcome. Two steps and Claude starts remembering."),
          h("p", { style: "font-size:16px;color:var(--on-dark-2);max-width:600px" }, "Memories show up here after your first Claude Code session ends. Nothing is saved until you connect.")),
        h("section", { class: "card grow-1", style: "flex:2 1 400px;border-radius:28px" },
          h("div", { class: "between", style: "margin-bottom:8px" }, h("h2", { style: "font-size:18px;font-weight:800" }, "Setup"), h("span", { class: "mono small muted" }, doneCount + " of 3 done")),
          h("div", { class: "progress", style: "margin-bottom:8px" }, h("div", { style: `width:${(doneCount / 3) * 100}%` })),
          step(1, "Deploy your server", "Done: you're looking at it", "done"),
          step(2, "Install the Claude Code plugin", "Two commands. Saves every session automatically.", "current", h("a", { class: "btn dark sm", href: "#/apps", style: "align-self:flex-start" }, "Show me how", ic("arrow-right", 14))),
          step(3, "Connect Claude web or desktop · optional", "Same memory, everywhere you use Claude", webDone ? "done" : "todo"))),
      h("h2", { style: "font-size:18px;font-weight:800;margin-top:6px" }, "What gets saved"),
      h("div", { class: "tiles" },
        tile("log", "A log after every reply", "What you asked, what Claude did, which files changed. No AI involved, so it costs zero tokens."),
        tile("summary", "A summary when a session ends", "A few lines written by your own Claude: what's done, key decisions, and the next step."),
        tile("decision", "Decisions Claude flags itself", "When something important is settled mid-task, Claude can save it as a decision or a to-do.")));
  }

  // ---------- Memories ----------
  async function memories(selectedId, query) {
    render("memories", loading());
    const projects = await api("/api/projects");
    const f = { q: "", project: query.get("project") || "", kind: "", offset: 0 };
    let rows = [];
    let sel = selectedId ? Number(selectedId) : null;

    const listBox = h("section", { class: "card tight grow-3", "aria-label": "Memory list", style: "display:flex;flex-direction:column;gap:4px" });
    const detail = h("aside", { class: "card grow-1", "aria-label": "Edit memory", style: "flex:2 1 360px;display:flex;flex-direction:column;gap:14px" });
    const countEl = h("span", { class: "mono small muted" });
    const pills = h("div", { class: "pills", role: "group", "aria-label": "Kind" });
    const FILTERS = [["", "All"], ["summary", "Summaries"], ["decision", "Decisions"], ["todo", "To-dos"], ["bug", "Bugs"], ["task", "Tasks"], ["log", "Logs"]];

    async function load(append) {
      const p = new URLSearchParams({ limit: "50", offset: String(f.offset) });
      if (f.q) p.set("q", f.q); if (f.project) p.set("project", f.project); if (f.kind) p.set("kind", f.kind);
      const got = await api("/api/list?" + p);
      rows = append ? rows.concat(got) : got;
      if (!append && sel == null && rows[0]) sel = rows[0].id;
      drawList(got.length === 50);
      await drawDetail();
    }
    function drawList(more) {
      fill(pills, ...FILTERS.map(([k, l]) => h("button", { type: "button", class: "pill", "aria-pressed": String(f.kind === k), onclick: () => { f.kind = k; f.offset = 0; sel = null; load(); } }, l)));
      countEl.textContent = rows.length + (more ? "+" : "") + " shown";
      if (!rows.length) { fill(listBox, h("div", { class: "empty" }, f.q ? "No matches." : "No memories here yet.")); return; }
      fill(listBox, ...rows.map((m) => h("button", { type: "button", class: "pick", "aria-pressed": String(m.id === sel), onclick: () => { sel = m.id; history.replaceState(null, "", "#/memories/" + m.id); drawList(more); drawDetail(); } },
        kindBadge(m.kind),
        h("span", { style: "flex:1;min-width:0;display:flex;flex-direction:column;gap:2px" },
          h("span", { style: "display:flex;flex-wrap:wrap;gap:8px;align-items:baseline" }, h("span", { class: "strong", style: "font-size:15px" }, m.title), h("span", { class: "small muted" }, m.project + " · " + ago(m.created_at))),
          h("span", { style: "color:var(--ink-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap" }, stripMd(m.content.split("\n")[0]))),
        h("span", { class: "small strong muted", style: "flex:0 0 auto" }, status(m.status)))),
        more ? h("button", { type: "button", class: "btn", style: "margin:6px;border-style:dashed", onclick: () => { f.offset += 50; load(true); } }, ic("chevron-down"), "Load 50 more") : null);
    }
    async function drawDetail() {
      let m = rows.find((r) => r.id === sel);
      if (!m && sel != null) { try { m = await api("/api/memories/" + sel); } catch { m = null; } }
      if (!m) { fill(detail, h("div", { class: "empty" }, "Pick a memory to see and edit it.")); return; }
      const title = h("input", { class: "input", value: m.title, id: "m-title" });
      const content = h("textarea", { class: "textarea", id: "m-content" }); content.value = m.content;
      const kindSel = h("select", { class: "select", id: "m-kind" }, ...["summary", "decision", "task", "todo", "bug", "note", "log"].map((k) => h("option", { value: k, selected: m.kind === k }, k)));
      const stSel = h("select", { class: "select", id: "m-status" }, ...[["", "(none)"], ["in_progress", "in progress"], ["done", "done"], ["blocked", "blocked"]].map(([v, l]) => h("option", { value: v, selected: (m.status || "") === v }, l)));
      const saveBtn = h("button", { type: "button", class: "btn dark", onclick: async () => {
        saveBtn.disabled = true;
        try {
          const patch = { title: title.value, content: content.value, kind: kindSel.value, status: stSel.value || null };
          await api("/api/memories/" + m.id, { method: "PATCH", body: JSON.stringify(patch) });
          Object.assign(m, patch); toast("Saved"); drawList(false);
        } catch (e) { toast("Couldn't save: " + e.message); }
        saveBtn.disabled = false;
      } }, ic("check"), "Save changes");
      const delBtn = h("button", { type: "button", class: "btn danger", onclick: async () => {
        if (!confirm("Delete memory #" + m.id + "? Claude won't see it again.")) return;
        await api("/api/memories/" + m.id, { method: "DELETE" });
        rows = rows.filter((r) => r.id !== m.id); sel = rows[0] ? rows[0].id : null; toast("Deleted"); drawList(false); drawDetail();
      } }, ic("trash-2"), "Delete");
      const fl = files(m);
      fill(detail, 
        h("div", { class: "between" }, kindChip(m.kind), h("span", { class: "mono small muted" }, "#" + m.id + " · " + m.project)),
        h("label", { class: "field", for: "m-title" }, "Title", title),
        h("label", { class: "field", for: "m-content" }, "What Claude should remember", content),
        h("div", { style: "display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px" },
          h("label", { class: "field", for: "m-kind" }, "Kind", kindSel), h("label", { class: "field", for: "m-status" }, "Status", stSel)),
        fl.length ? h("div", { class: "stack" }, h("span", { class: "small strong" }, "Files (" + fl.length + ")"), fileChips(fl)) : null,
        h("p", { class: "small muted" }, "Saved " + ago(m.created_at) + ". ", m.session_id ? h("a", { href: "#/sessions/" + encodeURIComponent(m.session_id) }, "Open its session") : null),
        h("div", { class: "between", style: "padding-top:10px;border-top:1px solid var(--line-2)" }, delBtn, saveBtn));
    }

    let t;
    const search = h("label", { class: "search" }, icon("search", { size: 16, stroke: "#6B7280" }), h("span", { class: "sr-only" }, "Search"),
      h("input", { type: "search", placeholder: "Search titles, content, file names…", oninput: (e) => { clearTimeout(t); t = setTimeout(() => { f.q = e.target.value.trim(); f.offset = 0; sel = null; load(); }, 250); } }));
    const projSel = h("select", { class: "select", style: "width:auto;height:42px", onchange: (e) => { f.project = e.target.value; f.offset = 0; sel = null; load(); } },
      h("option", { value: "" }, "All projects"), ...projects.map((p) => h("option", { value: p.project, selected: f.project === p.project }, p.project)));

    render("memories",
      h("div", { class: "between", style: "align-items:flex-end" },
        h("div", {}, h("h1", { class: "page-title" }, "Memories"), h("p", { class: "page-sub" }, "Everything Claude saved. Fix anything that's wrong, so Claude doesn't repeat it.")), countEl),
      h("div", { class: "toolbar" }, search, h("label", { class: "small muted", style: "display:flex;align-items:center;gap:8px" }, "Project", projSel), pills),
      h("div", { class: "row" }, listBox, detail));
    await load(false);
  }

  // ---------- Sessions ----------
  async function sessions(selectedId) {
    render("sessions", loading());
    const list = await api("/api/sessions?limit=60");
    let sel = selectedId ? decodeURIComponent(selectedId) : list[0] && list[0].session_id;
    const listBox = h("section", { class: "card tight", "aria-label": "Session list", style: "flex:1 1 340px;display:flex;flex-direction:column;gap:4px" });
    const detail = h("div", { class: "col grow-2" });

    function drawList() {
      if (!list.length) { fill(listBox, h("div", { class: "empty" }, "No sessions yet. They appear after the Claude Code plugin saves its first reply.")); return; }
      let last = "";
      const kids = [];
      for (const s of list) {
        const d = dayLabel(s.ended_at);
        if (d !== last) { kids.push(h("div", { class: "day" }, d)); last = d; }
        kids.push(h("button", { type: "button", class: "pick", style: "flex-direction:column;gap:4px", "aria-pressed": String(s.session_id === sel), onclick: () => { sel = s.session_id; history.replaceState(null, "", "#/sessions/" + encodeURIComponent(sel)); drawList(); drawDetail(); } },
          h("span", { class: "between small muted", style: "width:100%" }, h("span", {}, s.project + " · " + clock(s.ended_at)), h("span", { class: "mono" }, s.replies + (s.replies === 1 ? " reply" : " replies"))),
          h("span", { class: "strong clamp-2", style: "font-size:15px" }, stripMd((s.title || "Untitled session").replace(/^Session:\s*/, ""))),
          s.summary_id ? statusChip(s.status) : h("span", { class: "chip" }, "no summary yet")));
      }
      fill(listBox, ...kids);
    }
    async function drawDetail() {
      if (!sel) { fill(detail, ); return; }
      fill(detail, loading());
      const rows = await api("/api/memories?session_id=" + encodeURIComponent(sel));
      const summary = [...rows].reverse().find((r) => r.kind === "summary");
      const logs = rows.filter((r) => r.kind === "log");
      const meta = rows[0] ? rows[0].project + " · " + dayLabel(rows[rows.length - 1].created_at) + ", " + clock(rows[rows.length - 1].created_at) + " · " + logs.length + (logs.length === 1 ? " reply" : " replies") : "";
      const bs = summary ? bullets(summary.content) : [];
      const promptText = summary
        ? "Context from my last session on " + summary.project + ":\n" + summary.title.replace(/^Session:\s*/, "") + "\n" + summary.content
        : "Context from my last session:\n" + logs.map((l) => "- " + l.title).join("\n");
      fill(detail, 
        h("section", { class: "card dark", style: "padding:26px;display:flex;flex-direction:column;gap:14px" },
          h("div", { style: "display:flex;flex-wrap:wrap;gap:10px;align-items:center;font-size:13px" }, h("span", { class: "chip lime" }, "Session summary"), h("span", { class: "muted" }, meta)),
          h("h2", { style: "font-size:26px;line-height:1.2;font-weight:700;letter-spacing:-0.02em" }, summary ? summary.title.replace(/^Session:\s*/, "") : "No summary yet"),
          summary
            ? (bs.length ? h("ul", { style: "margin:0;padding-left:18px;display:flex;flex-direction:column;gap:6px;color:#E4E8E5" }, ...bs.map((b) => h("li", {}, b))) : h("p", { style: "white-space:pre-wrap;color:#E4E8E5" }, summary.content))
            : h("p", { style: "color:var(--on-dark-2)" }, "The summary is written when the session ends. If the session is still open, it will appear later."),
          h("div", { style: "display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end" },
            summary ? h("a", { class: "btn ghost-dark", href: "#/memories/" + summary.id }, ic("pencil"), "Edit summary") : null,
            h("button", { type: "button", class: "btn light", onclick: () => copy(promptText, "Copied: paste it into Claude") }, ic("clipboard-copy"), "Copy as prompt"))),
        h("section", { class: "card", style: "display:flex;flex-direction:column;gap:4px" },
          h("div", { class: "between", style: "margin-bottom:6px;align-items:baseline" }, h("h2", { class: "title-ic" }, ic("message-square-text", 18), "Every reply in this session"), h("span", { class: "small muted" }, "saved by the Stop hook · 0 tokens")),
          ...(logs.length ? logs.map((l) => {
            const result = resultOf(l);
            return h("div", { class: "log" }, h("span", { class: "time" }, clock(l.created_at)),
              h("div", { style: "flex:1;min-width:0;display:flex;flex-direction:column;gap:3px" },
                h("span", { class: "strong clamp-2", title: l.title }, stripMd(l.title)), result ? h("span", { class: "clamp-3", style: "color:var(--ink-2)" }, result) : null,
                files(l).length ? fileLine(files(l)) : null));
          }) : [h("div", { class: "empty" }, "No reply logs in this session.")])));
    }

    render("sessions",
      h("div", {}, h("h1", { class: "page-title" }, "Sessions"), h("p", { class: "page-sub" }, "One Claude Code session each: the end-of-session summary, and every reply logged along the way.")),
      h("div", { class: "row" }, listBox, detail));
    drawList();
    await drawDetail();
  }

  // ---------- Apps ----------
  async function apps() {
    render("apps", loading());
    const [grants, lastLogs] = await Promise.all([api("/api/grants"), api("/api/list?kind=log&limit=1")]);
    const last = lastLogs[0];
    const envJson = '{\n  "env": {\n    "CODE_MEM_URL": "' + ORIGIN + '",\n    "CODE_MEM_TOKEN": "<your MEMORY_TOKEN>"\n  }\n}';
    const cmds = "/plugin marketplace add atcodehub/code-mem\n/plugin install code-mem@code-mem";
    const mcpUrl = ORIGIN + "/mcp";

    const access = h("section", { class: "card", style: "display:flex;flex-direction:column;gap:4px" });
    function drawAccess(list) {
      fill(access, 
        h("div", { class: "between", style: "margin-bottom:6px;align-items:baseline" }, h("h2", { class: "title-ic" }, ic("shield-check", 18), "Who has access"), h("span", { class: "small muted" }, "Revoking takes effect immediately")),
        ...list.map((g) => h("div", { class: "list-row" },
          h("div", {}, h("div", { class: "strong" }, g.client), h("div", { class: "small muted" }, "OAuth · connected " + new Date(g.created_at * 1000).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" }))),
          h("button", { type: "button", class: "btn sm danger", onclick: async () => {
            if (!confirm("Disconnect " + g.client + "? It loses access right away.")) return;
            await api("/api/grants/" + encodeURIComponent(g.id), { method: "DELETE" });
            toast("Disconnected"); drawAccess(await api("/api/grants"));
          } }, ic("unplug", 14), "Revoke"))),
        list.length ? null : h("div", { class: "list-row" }, h("span", { class: "muted" }, "No web or desktop apps connected yet.")),
        h("div", { class: "list-row" },
          h("div", {}, h("div", { class: "strong" }, "Claude Code (plugin + CLI)"), h("div", { class: "small muted" }, "Uses MEMORY_TOKEN directly · to cut it off, change the token")),
          h("a", { class: "btn sm", href: "#/settings" }, ic("key-round", 14), "Change token")));
    }
    drawAccess(grants);

    render("apps",
      h("div", {}, h("h1", { class: "page-title" }, "Apps"), h("p", { class: "page-sub" }, "Connect Claude to your memory, and see who has access.")),
      h("div", { class: "row stretch" },
        h("section", { class: "card", style: "flex:1 1 480px;display:flex;flex-direction:column;gap:14px" },
          h("div", { class: "between" }, h("h2", { class: "title-ic", style: "font-size:19px;font-weight:800" }, ic("terminal", 20), "Claude Code"),
            h("span", { class: "chip " + (last ? "ok" : "") }, last ? "Last save " + ago(last.created_at) : "Not connected yet")),
          h("p", { style: "color:var(--ink-2)" }, "Terminal and desktop. The plugin loads memory at start, logs every reply, and saves a summary at the end."),
          h("div", { class: "stack" }, h("span", { class: "small strong" }, "1 · Add to ~/.claude/settings.json"), codeBlock(envJson)),
          h("div", { class: "stack" }, h("span", { class: "small strong" }, "2 · Run inside Claude Code"), codeBlock(cmds)),
          h("div", { style: "display:flex;flex-wrap:wrap;gap:6px" }, ...["SessionStart · loads memory", "Stop · logs each reply", "SessionEnd · writes summary"].map((x) => h("span", { class: "chip" }, x)))),
        h("section", { class: "card dark", style: "flex:1 1 480px;display:flex;flex-direction:column;gap:14px" },
          h("h2", { class: "title-ic", style: "font-size:19px;font-weight:800" }, ic("globe", 20), "Claude web & desktop app"),
          h("p", { style: "color:var(--on-dark-2)" }, "Add your server as a custom connector. You approve it once with your MEMORY_TOKEN; Claude gets its own key, never your token."),
          h("div", { class: "field" }, h("label", { for: "mcp-url" }, "Connector URL"),
            h("div", { style: "display:flex;gap:8px" },
              h("input", { id: "mcp-url", class: "input mono", readonly: true, value: mcpUrl, style: "background:var(--dark-2);border-color:var(--dark-line);color:var(--on-dark);font-size:13px;height:46px" }),
              h("button", { type: "button", class: "btn lime", style: "height:46px;border-radius:12px", onclick: () => copy(mcpUrl) }, ic("copy"), "Copy"))),
          h("ol", { style: "margin:4px 0 0;padding-left:20px;display:flex;flex-direction:column;gap:8px;color:#E4E8E5" },
            h("li", {}, "In Claude, open Settings › Connectors › Add custom connector."),
            h("li", {}, "Paste the URL above and click Connect."),
            h("li", {}, "Your server's approval page opens. Enter MEMORY_TOKEN and click Allow.")),
          h("p", { class: "small muted", style: "margin-top:auto" }, "Without hooks, Claude saves when the server's instructions tell it to: most of the time, not every time."))),
      access);
  }

  // ---------- Settings ----------
  async function settings() {
    render("settings", loading());
    const info = await api("/api/info");
    const kv = (k, v) => h("div", { class: "list-row", style: "padding:12px 0" }, h("span", { class: "muted" }, k), h("span", { style: "font-size:13px;text-align:right;word-break:break-all" }, v));
    const later = (title, sub) => h("div", { class: "list-row" }, h("div", {}, h("div", { class: "strong" }, title), h("div", { class: "small muted" }, sub)), h("span", { class: "chip warn" }, ic("clock", 12), "Later"));
    render("settings",
      h("h1", { class: "page-title" }, "Settings"),
      h("div", { class: "row" },
        h("div", { class: "col", style: "flex:1 1 520px" },
          h("section", { class: "card" }, h("h2", { class: "title-ic", style: "font-size:18px;font-weight:800;margin-bottom:10px" }, ic("server", 20), "Your server"),
            kv("Address", h("span", { class: "mono" }, location.host)),
            kv("Version", h("span", { class: "mono" }, info.version)),
            kv("Storage", "Cloudflare D1 (memories) · KV (sign-in keys)"),
            kv("Hosting cost", "Your Cloudflare free tier")),
          h("section", { class: "card", style: "display:flex;flex-direction:column;gap:12px" },
            h("h2", { class: "title-ic", style: "font-size:18px;font-weight:800" }, ic("key-round", 20), "MEMORY_TOKEN"),
            h("p", { style: "color:var(--ink-2)" }, "Your one password: the dashboard, the Claude Code plugin and approving connectors all use it. To change it, run this where you deployed, then update CODE_MEM_TOKEN in Claude Code's settings."),
            codeBlock("npx wrangler secret put MEMORY_TOKEN"),
            h("p", { class: "small muted" }, "Changing it signs out this dashboard and stops the plugin. Connected web and desktop apps keep access until you revoke them in ", h("a", { href: "#/apps" }, "Apps"), "."))),
        h("div", { class: "col", style: "flex:1 1 420px" },
          h("section", { class: "card" }, h("h2", { class: "title-ic", style: "font-size:18px;font-weight:800;margin-bottom:10px" }, ic("database", 20), "Your data"),
            later("Export all memories", "One JSON file, for backup or moving servers"),
            later("Clean up old reply logs", "Delete logs older than 30 days; summaries stay"),
            later("Delete a project's memories", "Pick a project and remove everything saved for it")),
          h("section", { class: "card between" },
            h("div", {}, h("div", { class: "strong" }, "Sign out of this browser"), h("div", { class: "small muted" }, "You'll need MEMORY_TOKEN to come back")),
            h("form", { method: "post", action: "/logout" }, h("button", { class: "btn dark" }, ic("log-out"), "Sign out"))))));
  }

  // ---------- router ----------
  async function route() {
    const raw = location.hash.replace(/^#\/?/, "");
    const [path, qs] = raw.split("?");
    const [page, arg] = path.split("/");
    const query = new URLSearchParams(qs || "");
    try {
      if (page === "memories") await memories(arg, query);
      else if (page === "sessions") await sessions(arg);
      else if (page === "apps") await apps();
      else if (page === "settings") await settings();
      else await overview();
      document.title = (page ? page[0].toUpperCase() + page.slice(1) + " · " : "") + "code-mem";
    } catch (e) {
      if (e.message !== "signed out") render(page || "overview", failed(e));
    }
  }
  window.addEventListener("hashchange", route);
  route();
})();
