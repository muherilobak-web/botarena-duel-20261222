// Tiny static file server for local playtest and screenshots.
// Serves game/ on http://localhost:8322 (override with PORT env).
// Run with: bun run serve.ts

import { join, normalize } from "node:path";

const root = join(import.meta.dir, "game");
const port = Number(process.env.PORT || 8322);

const contentTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

function contentTypeFor(path: string): string {
  const dot = path.lastIndexOf(".");
  const ext = dot >= 0 ? path.slice(dot) : "";
  return contentTypes[ext] || "application/octet-stream";
}

Bun.serve({
  port,
  async fetch(request) {
    const url = new URL(request.url);
    let pathname = decodeURIComponent(url.pathname);
    if (pathname === "/") pathname = "/index.html";
    const safePath = normalize(pathname).replace(/^(\.\.[/\\])+/, "");
    const file = Bun.file(join(root, safePath));
    if (!(await file.exists())) {
      return new Response("Not found: " + pathname, { status: 404 });
    }
    return new Response(file, {
      headers: { "content-type": contentTypeFor(safePath), "cache-control": "no-store" },
    });
  },
});

console.log("BotArena serving game/ at http://localhost:" + port + "/");
