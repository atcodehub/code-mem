// Owner authentication for a self-hosted, single-user server.
// The owner's password is MEMORY_TOKEN. It is used three ways:
//   1. as a static bearer token by Claude Code hooks and the CLI MCP connection,
//   2. to sign in to the dashboard (a signed session cookie),
//   3. to approve an OAuth connection from Claude web / desktop connectors.
import { AuthorizationError, CimdFetchError, type ConsentDescription } from "@cloudflare/workers-oauth-provider";
import type { Env } from "./env";
import { page, esc } from "./html";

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

export function loginPage(error = ""): Response {
  return page(
    "Sign in · code-mem",
    `<main class="narrow">
      <h1>code-mem</h1>
      <p class="muted">Sign in with your <code>MEMORY_TOKEN</code>.</p>
      ${error ? `<p class="error">${esc(error)}</p>` : ""}
      <form method="post" action="/login">
        <input type="password" name="password" placeholder="MEMORY_TOKEN" autocomplete="current-password" required autofocus>
        <button type="submit">Sign in</button>
      </form>
    </main>`,
    error ? 401 : 200
  );
}

// ---------- OAuth approval page (/authorize) ----------

function consentHtml(d: ConsentDescription, handle: string, signedIn: boolean, error = ""): string {
  const origin = d.clientDomain
    ? `Published by <strong>${esc(d.clientDomain)}</strong>.`
    : `This app registered itself, so its name is not verified.`;
  return `<main class="narrow">
    <h1>Connect ${esc(d.clientName)}?</h1>
    <p>${origin} It will be able to read, save, edit and delete your memories.</p>
    <p>Access will be sent to <strong>${esc(d.redirectHost)}</strong>.</p>
    ${d.redirectIsLoopback ? `<p class="warn">This sends access to an app on your computer. Continue only if you just started connecting from it.</p>` : ""}
    ${error ? `<p class="error">${esc(error)}</p>` : ""}
    <form method="post" action="/authorize">
      <input type="hidden" name="handle" value="${esc(handle)}">
      ${signedIn ? "" : `<input type="password" name="password" placeholder="MEMORY_TOKEN" autocomplete="current-password" autofocus>`}
      <p class="row">
        <button name="decision" value="approve">Allow</button>
        <button name="decision" value="deny" class="secondary">Deny</button>
      </p>
    </form>
  </main>`;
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
        return page("Connect · code-mem", `<main class="narrow"><h1>Wrong password</h1>
          <p>Go back and try again, or start connecting again from Claude.</p></main>`, 401);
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
      return page("Connect · code-mem", `<main class="narrow"><h1>Can't connect</h1><p>${esc(msg ?? "")}</p></main>`, 400);
    }
    throw error;
  }
}
