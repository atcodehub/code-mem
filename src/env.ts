import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";

export interface Env {
  DB: D1Database;
  OAUTH_KV: KVNamespace;
  MCP_OBJECT: DurableObjectNamespace;
  /** The owner's password: used by hooks/CLI as a bearer token, and to sign in to the dashboard and approve OAuth. */
  MEMORY_TOKEN: string;
  /** Injected by OAuthProvider into the default handler. */
  OAUTH_PROVIDER?: OAuthHelpers;
}
