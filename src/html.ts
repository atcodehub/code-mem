// HTML helpers shared by the sign-in, connect and dashboard pages.
// The look lives in public/dash/app.css (served as a static asset).
import { VERSION } from "./version";

export const esc = (v: string) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const HEAD = `<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500&display=swap">
<link rel="icon" href="/dash/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/dash/app.css?v=${VERSION}">`;

export const BULB_SVG = (stroke: string, size = 17) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0-6 6c0 2.2 1.2 3.6 2.5 4.6V17h7v-3.4C16.8 12.6 18 11.2 18 9a6 6 0 0 0-6-6z"></path><path d="M9.5 21h5"></path></svg>`;

function wrap(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head>${HEAD}<title>${esc(title)}</title></head><body>${body}</body></html>`;
}

const SECURITY_HEADERS: Record<string, string> = {
  "Content-Type": "text/html; charset=utf-8",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "frame-ancestors 'none'",
  "Cache-Control": "no-store",
};

export function page(title: string, body: string, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(wrap(title, body), { status, headers: { ...SECURITY_HEADERS, ...extra } });
}
page.wrap = wrap;
