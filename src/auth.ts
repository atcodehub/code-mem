// Owner authentication for a self-hosted, single-user server.
// The owner's password is MEMORY_TOKEN. It is used three ways:
//   1. as a static bearer token by Claude Code hooks and the CLI MCP connection,
//   2. to sign in to the dashboard (a signed session cookie),
//   3. to approve an OAuth connection from Claude web / desktop connectors.
import { AuthorizationError, CimdFetchError, type ConsentDescription } from "@cloudflare/workers-oauth-provider";
import type { Env } from "./env";
import { page, esc, BULB_SVG } from "./html";

const enc = new TextEncoder();
const SESSION_COOKIE = "cm_session";
const SESSION_DAYS = 7;

async function sha256(s: string): Promise<ArrayBuffer> {
  return crypto.subtle.digest("SHA-256", enc.encode(s));
}

/** Constant-time password check (hash first so lengths always match). */
export async function checkPassword(env: Env, given: string | null | undefined): Promise<boolean> {
  if (!env.MEMORY_TOKEN || !given) return false;
  const [a, b] = await Promise.all([sha256(given), sha256(env.MEMORY_TOKEN)]);
  return crypto.subtle.timingSafeEqual(a, b);
}

export async function hasBearer(request: Request, env: Env): Promise<boolean> {
  const h = request.headers.get("Authorization") ?? "";
  return h.startsWith("Bearer ") && checkPassword(env, h.slice(7));
}

const b64url = (buf: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function sign(data: string, env: Env): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode("code-mem-session:" + env.MEMORY_TOKEN),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}

function getCookie(request: Request, name: string): string | null {
  const m = (request.headers.get("Cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? m[1] : null;
}

export async function sessionCookie(env: Env): Promise<string> {
  const exp = String(Date.now() + SESSION_DAYS * 86400_000);
  return `${SESSION_COOKIE}=${exp}.${await sign(exp, env)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_DAYS * 86400}`;
}

export const clearSessionCookie = `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;

/** Valid dashboard session? Changing MEMORY_TOKEN signs everyone out. */
export async function hasSession(request: Request, env: Env): Promise<boolean> {
  const v = getCookie(request, SESSION_COOKIE);
  if (!v || !env.MEMORY_TOKEN) return false;
  const [exp, sig] = v.split(".");
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const expected = await sign(exp, env);
  const [a, b] = await Promise.all([sha256(sig), sha256(expected)]);
  return crypto.subtle.timingSafeEqual(a, b);
}

// ---------- Login page (dashboard) ----------

const LOGO = (bg: string, stroke: string, size = 36) =>
  `<span class="logo" style="width:${size}px;height:${size}px;border-radius:${Math.round(size / 3.2)}px;background:${bg}">${BULB_SVG(stroke, Math.round(size * 0.52))}</span>`;

export function loginPage(error = ""): Response {
  return page(
    "Sign in · code-mem",
    `<div class="auth-split">
  <section class="auth-panel">
    <div class="brand" style="color:var(--on-dark);font-size:19px">${LOGO("var(--lime)", "#111613")}code-mem</div>
    <div style="display:flex;flex-direction:column;gap:18px;max-width:560px">
      <h1>Claude's memory, on <span style="color:var(--lime)">your own</span> server.</h1>
      <p style="font-size:17px;color:var(--on-dark-2)">Every session picks up where the last one stopped, in the terminal, the desktop app or the web.</p>
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:10px">
      <span class="tag">Free on Cloudflare</span><span class="tag">Your data stays in your account</span><span class="tag">Open source · Apache 2.0</span>
    </div>
  </section>
  <section class="auth-form-wrap">
    <form class="auth-form" method="post" action="/login">
      <h2 style="font-size:30px;font-weight:800;letter-spacing:-0.025em">Sign in</h2>
      <p class="muted">This server has one owner. Use the MEMORY_TOKEN you set when you deployed it.</p>
      ${error ? `<p class="error" role="alert">${esc(error)}</p>` : ""}
      <label class="field" for="password">MEMORY_TOKEN
        <input class="input" id="password" type="password" name="password" placeholder="Paste your token" autocomplete="current-password" required autofocus></label>
      <button class="btn dark" type="submit">Sign in</button>
      <p class="small muted">Lost it? Set a new one with <code>npx wrangler secret put MEMORY_TOKEN</code>.</p>
    </form>
  </section>
</div>`,
    error ? 401 : 200
  );
}

// ---------- OAuth approval page (/authorize) ----------

const TICK = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#1F7A3A" stroke-width="2.4" stroke-linecap="round" aria-hidden="true" style="flex:0 0 auto;margin-top:1px"><path d="m5 12 5 5L20 7"></path></svg>`;
const CROSS = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#8F1D1D" stroke-width="2.4" stroke-linecap="round" aria-hidden="true" style="flex:0 0 auto;margin-top:1px"><path d="M6 6l12 12M18 6 6 18"></path></svg>`;

function messagePage(title: string, text: string, status: number): Response {
  return page(`${title} · code-mem`, `<div class="auth-center"><div class="consent">
    ${LOGO("var(--dark)", "#C6F36B", 48)}
    <h1>${esc(title)}</h1><p class="muted">${esc(text)}</p></div></div>`, status);
}

function consentHtml(d: ConsentDescription, handle: string, signedIn: boolean): string {
  const name = esc(d.clientName);
  const origin = d.clientDomain
    ? `Published by <strong>${esc(d.clientDomain)}</strong>.`
    : `${name} registered itself, so its name isn't verified.`;
  return `<div class="auth-center"><form class="consent" method="post" action="/authorize">
    <div style="display:flex;align-items:center;gap:12px">
      ${LOGO("var(--dark)", "#C6F36B", 48)}
      <svg width="28" height="14" viewBox="0 0 28 14" fill="none" stroke="#9AA19C" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M2 7h24M20 2l6 5-6 5"></path></svg>
      <span style="width:48px;height:48px;border-radius:14px;background:var(--bg);border:1px solid var(--line);display:flex;align-items:center;justify-content:center;font-weight:800;font-size:18px" aria-hidden="true">${esc((d.clientName || "?").slice(0, 1).toUpperCase())}</span>
    </div>
    <div>
      <h1>Connect ${name} to your memory?</h1>
      <p style="margin-top:8px;color:var(--ink-2)">${origin} Access will be sent to <strong>${esc(d.redirectHost)}</strong>.</p>
    </div>
    ${d.redirectIsLoopback ? `<p class="warn-box">This sends access to an app on your computer. Continue only if you just started connecting from it.</p>` : ""}
    <div class="perm">
      <span class="small strong">It will be able to</span>
      <div>${TICK}<span>Read and search all your memories</span></div>
      <div>${TICK}<span>Save, edit and delete memories</span></div>
      <div>${CROSS}<span>It never sees your MEMORY_TOKEN</span></div>
    </div>
    <input type="hidden" name="handle" value="${esc(handle)}">
    ${signedIn ? `<p class="small muted">You're signed in to the dashboard, so no token is needed.</p>` : `<label class="field" for="password">Confirm it's you
      <input class="input" id="password" type="password" name="password" placeholder="MEMORY_TOKEN" autocomplete="current-password" autofocus style="height:52px;border-radius:14px;font-size:15px"></label>`}
    <div style="display:flex;gap:10px">
      <button class="btn" name="decision" value="deny" style="flex:1;height:52px;font-size:15px">Deny</button>
      <button class="btn dark" name="decision" value="approve" style="flex:2;height:52px;font-size:15px">Allow access</button>
    </div>
    <p class="small muted" style="text-align:center">You can disconnect it any time from Apps in your dashboard.</p>
  </form></div>`;
}

function htmlWith(headers: Headers, html: string, status = 200): Response {
  headers.set("Content-Type", "text/html; charset=utf-8");
  return new Response(html, { status, headers });
}

export async function handleAuthorize(request: Request, env: Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER!;
  const signedIn = await hasSession(request, env);
  try {
    if (request.method === "GET") {
      const authReq = await oauth.parseAuthRequest(request);
      const details = await oauth.describeConsent(authReq);
      const consent = await oauth.beginConsent(authReq);
      return htmlWith(consent.headers, page.wrap("Connect · code-mem", consentHtml(details, consent.handle, signedIn)));
    }

    if (request.method === "POST") {
      const form = await request.formData();
      const handle = String(form.get("handle") ?? "");
      if (form.get("decision") !== "approve") {
        const denied = await oauth.denyConsent(request, handle);
        return new Response(null, { status: 302, headers: denied.headers });
      }
      if (!signedIn && !(await checkPassword(env, String(form.get("password") ?? "")))) {
        // The handle is single-use only once approved/denied, so the same page can be retried.
        return messagePage("Wrong token", "Go back and try again, or start connecting again from Claude.", 401);
      }
      const approved = await oauth.approveConsent(request, handle);
      const client = await oauth.lookupClient(approved.request.clientId);
      const { redirectTo } = await oauth.completeAuthorization({
        request: approved.request,
        userId: "owner",
        metadata: { clientName: client?.clientName || approved.request.clientId },
        scope: approved.request.scope,
        props: { userId: "owner" },
      });
      approved.headers.set("Location", redirectTo);
      return new Response(null, { status: 302, headers: approved.headers });
    }
    return new Response("Method not allowed", { status: 405 });
  } catch (error) {
    if (error instanceof AuthorizationError && error.redirectTo) return Response.redirect(error.redirectTo, 302);
    if (error instanceof AuthorizationError || error instanceof CimdFetchError) {
      const msg = error instanceof AuthorizationError ? error.description : "This app could not be verified.";
      return messagePage("Can't connect", msg ?? "This request isn't valid.", 400);
    }
    throw error;
  }
}
