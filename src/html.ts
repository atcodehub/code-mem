// HTML helpers shared by the sign-in, connect and dashboard pages.
// The look lives in public/dash/app.css (served as a static asset).
import { VERSION } from "./version";
import { lucide } from "./icons";

export const esc = (v: string) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const HEAD = `<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500&display=swap">
<link rel="icon" href="/dash/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/dash/app.css?v=${VERSION}">`;

export const BULB_SVG = (stroke: string, size = 17) => lucide("lightbulb", { size, stroke, width: 2.2 });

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
