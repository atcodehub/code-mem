import { OAuthProvider, getOAuthApi, type OAuthProviderOptions } from "@cloudflare/workers-oauth-provider";
import type { Env } from "./env";
import { MemoryMCP } from "./mcp";
import { handleApi } from "./api";
import { dashboardPage } from "./dashboard";
import {
  hasBearer,
  hasSession,
  checkPassword,
  sessionCookie,
  clearSessionCookie,
  loginPage,
  handleAuthorize,
} from "./auth";

export { MemoryMCP };

const mcpHandler = MemoryMCP.serve("/mcp");

// Every self-hosted deploy has its own URL, so the OAuth settings are built per origin
// (the resource and issuer must be this server's own address). Cached per isolate.
const optionsCache = new Map<string, OAuthProviderOptions<Env>>();
function optionsFor(origin: string): OAuthProviderOptions<Env> {
  let o = optionsCache.get(origin);
  if (!o) {
    o = {
      apiRoute: "/mcp",
      apiHandler: mcpHandler as ExportedHandler<Env> & { fetch: NonNullable<ExportedHandler<Env>["fetch"]> },
      defaultHandler: { fetch: (req, env) => defaultHandler(req as Request, env as Env) },
      authorizeEndpoint: "/authorize",
      tokenEndpoint: "/oauth/token",
      clientRegistrationEndpoint: "/oauth/register",
      clientIdMetadataDocumentEnabled: true,
      scopesSupported: ["memory"],
      requiredScopes: ["memory"],
      resourceMetadata: { resource: `${origin}/mcp`, authorization_servers: [origin], resource_name: "code-mem" },
    };
    optionsCache.set(origin, o);
  }
  return o;
}
const providers = new Map<string, OAuthProvider<Env>>();
function providerFor(origin: string): OAuthProvider<Env> {
  let p = providers.get(origin);
  if (!p) providers.set(origin, (p = new OAuthProvider<Env>(optionsFor(origin))));
  return p;
}

// Everything the OAuth library doesn't handle itself: approval page, dashboard, login.
async function defaultHandler(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  switch (url.pathname) {
    case "/authorize":
      return handleAuthorize(request, env);

    case "/":
      return Response.redirect(`${url.origin}/dashboard`, 302);

    case "/login":
      if (request.method === "POST") {
        const form = await request.formData();
        if (!(await checkPassword(env, String(form.get("password") ?? "")))) return loginPage("Wrong password.");
        return new Response(null, {
          status: 303,
          headers: { Location: "/dashboard", "Set-Cookie": await sessionCookie(env) },
        });
      }
      return loginPage();

    case "/logout":
      return new Response(null, { status: 303, headers: { Location: "/login", "Set-Cookie": clearSessionCookie } });

    case "/dashboard":
      return (await hasSession(request, env)) ? dashboardPage() : Response.redirect(`${url.origin}/login`, 302);

    default:
      return new Response("Not found", { status: 404 });
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/health") return new Response("ok");

    // REST API: hooks use the bearer token; the dashboard uses its session cookie
    // plus a custom header, which a cross-site form or image can't send (CSRF guard).
    if (url.pathname.startsWith("/api/")) {
      const viaBearer = await hasBearer(request, env);
      const viaSession = !viaBearer && request.headers.get("X-CodeMem") === "1" && (await hasSession(request, env));
      if (!viaBearer && !viaSession) return new Response("Unauthorized", { status: 401 });
      return handleApi(request, env, url, () => getOAuthApi(optionsFor(url.origin), env));
    }

    // Claude Code CLI connects to /mcp with the static token; skip OAuth for it.
    if ((url.pathname === "/mcp" || url.pathname.startsWith("/mcp/")) && (await hasBearer(request, env))) {
      return mcpHandler.fetch(request, env, ctx);
    }

    // OAuth (Claude web/desktop connectors), discovery metadata, and the pages.
    return providerFor(url.origin).fetch(request, env, ctx);
  },
};
