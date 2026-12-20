import { page } from "./html";
import { VERSION } from "./version";

// The dashboard is a small client app (public/dash/app.js) that talks to /api/* with the session cookie.
export function dashboardPage(): Response {
  return page(
    "code-mem",
    `<div id="app"><div class="shell"><p class="muted">Loading…</p></div></div>
<noscript><div class="shell"><p>The dashboard needs JavaScript.</p></div></noscript>
<script src="/dash/icons.js?v=${VERSION}" defer></script>
<script src="/dash/app.js?v=${VERSION}" defer></script>`
  );
}
