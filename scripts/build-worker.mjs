// Builds the single-file Worker bundle: API (functions/api/[[path]].js)
// + embedded static assets + subpath router. Output: /tmp/planup-worker.js
// public/welcome.mp4 (first-login jingle video) is NOT embedded in the
// Worker bundle (upload size limits): production serves it from the D1
// static_assets table (see README "Welcome jingle"); absent there =
// frontend falls back to the WebAudio jingle.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const api = readFileSync("functions/api/[[path]].js", "utf8");
const assets = {
  "/index.html": [readFileSync("public/index.html", "utf8"), "text/html; charset=utf-8"],
  "/styles.css": [readFileSync("public/styles.css", "utf8"), "text/css; charset=utf-8"],
  "/js/app.js": [readFileSync("public/js/app.js", "utf8"), "text/javascript; charset=utf-8"],
  "/manifest.webmanifest": [readFileSync("public/manifest.webmanifest", "utf8"), "application/manifest+json; charset=utf-8"],
  "/sw.js": [readFileSync("public/sw.js", "utf8"), "text/javascript; charset=utf-8"],
  "/favicon.svg": [readFileSync("public/favicon.svg", "utf8"), "image/svg+xml"],
};
const binaryAssets = {};
for (const name of ["icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png"]) {
  binaryAssets["/icons/" + name] = [readFileSync("public/icons/" + name).toString("base64"), "image/png"];
}
if (existsSync("public/welcome.mp4")) {
  console.log("welcome.mp4 present, bytes", readFileSync("public/welcome.mp4").length,
    "— served from D1 static_assets in production, not embedded");
} else {
  console.log("welcome.mp4 absent — WebAudio jingle fallback will serve");
}
const tail = `
const ASSETS = ${JSON.stringify(assets)};
const BINARY_ASSETS = ${JSON.stringify(binaryAssets)};
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    let path = url.pathname;
    if (path === "/planup") return Response.redirect(url.origin + "/planup/", 308);
    if (path.startsWith("/planup/")) path = path.slice("/planup".length) || "/";
    if (path.startsWith("/media/")) path = "/api/images/" + path.slice("/media/".length);
    if (path.startsWith("/api/")) {
      const rewritten = new Request(url.origin + path + url.search, request);
      try { return await handle(rewritten, env); }
      catch (e) { return new Response(JSON.stringify({error:"Server error"}),{status:500,headers:{"content-type":"application/json"}}); }
    }
    const bin = BINARY_ASSETS[path];
    if (bin && ["GET","HEAD"].includes(request.method)) {
      const raw = atob(bin[0]);
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      const range = request.headers.get("range");
      const m = range && range.match(/bytes=(\\d+)-(\\d*)/);
      if (m && request.method === "GET") {
        const start = Number(m[1]);
        const end = m[2] ? Math.min(Number(m[2]), bytes.length - 1) : bytes.length - 1;
        if (start <= end) return new Response(bytes.slice(start, end + 1), {status: 206, headers: {
          "content-type": bin[1], "accept-ranges": "bytes",
          "content-range": "bytes " + start + "-" + end + "/" + bytes.length,
          "content-length": String(end - start + 1), "cache-control": "public, max-age=86400"}});
      }
      return new Response(request.method === "HEAD" ? null : bytes, {headers: {
        "content-type": bin[1], "accept-ranges": "bytes",
        "content-length": String(bytes.length), "cache-control": "public, max-age=86400"}});
    }
    if (path === "/welcome.mp4" && ["GET","HEAD"].includes(request.method) && env.DB) {
      try {
        const cache = caches.default;
        const cacheKey = new Request(url.origin + "/planup/welcome.mp4?v=grey2");
        let bytes = null;
        const hit = await cache.match(cacheKey);
        if (hit) bytes = new Uint8Array(await hit.arrayBuffer());
        if (!bytes) {
          const rows = await env.DB.prepare(
            "SELECT b64 FROM static_asset_chunks WHERE name = ? ORDER BY idx")
            .bind("welcome.mp4").all();
          if (rows.results && rows.results.length) {
            const raw = atob(rows.results.map(r => r.b64).join(""));
            bytes = new Uint8Array(raw.length);
            for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
            await cache.put(cacheKey, new Response(bytes, {headers: {
              "content-type": "video/mp4", "cache-control": "public, max-age=86400"}}));
          }
        }
        if (bytes) {
          const range = request.headers.get("range");
          const m = range && range.match(/bytes=(\d+)-(\d*)/);
          if (m && request.method === "GET") {
            const start = Number(m[1]);
            const end = m[2] ? Math.min(Number(m[2]), bytes.length - 1) : bytes.length - 1;
            if (start <= end) return new Response(bytes.slice(start, end + 1), {status: 206, headers: {
              "content-type": "video/mp4", "accept-ranges": "bytes",
              "content-range": "bytes " + start + "-" + end + "/" + bytes.length,
              "content-length": String(end - start + 1), "cache-control": "public, max-age=86400"}});
          }
          return new Response(request.method === "HEAD" ? null : bytes, {headers: {
            "content-type": "video/mp4", "accept-ranges": "bytes",
            "content-length": String(bytes.length), "cache-control": "public, max-age=86400"}});
        }
      } catch (e) { /* fall through to 404 -> frontend WebAudio fallback */ }
    }
    const asset = ASSETS[path === "/" ? "/index.html" : path];
    if (asset && ["GET","HEAD"].includes(request.method)) {
      return new Response(request.method==="HEAD"?null:asset[0], {headers:{"content-type":asset[1],"cache-control":"no-cache"}});
    }
    return new Response("Not found", {status:404});
  }
};
`;
writeFileSync("/tmp/planup-worker.js", api + tail);
console.log("bundle bytes", (api + tail).length);
