/* Plan Up service worker v4.
   Strategy: app shell cache-first-ish (stale-while-revalidate), navigations
   network-first with cached-shell fallback, /api/ and welcome.mp4 are
   network-only (auth, live data and Range video must never be cached). */
const CACHE = "planup-shell-v4";
const SHELL = [
  "./", "index.html", "styles.css", "js/app.js",
  "manifest.webmanifest", "favicon.svg",
  "icons/icon-192.png", "icons/icon-512.png",
  "icons/icon-maskable-512.png", "icons/apple-touch-icon.png",
];
self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  // Live data + auth + video: straight to network, never cached.
  if (url.pathname.includes("/api/") || url.pathname.endsWith("welcome.mp4")) return;
  if (e.request.mode === "navigate") {
    e.respondWith(fetch(e.request)
      .then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put("index.html", copy));
        return res;
      })
      .catch(() => caches.match("index.html", { ignoreSearch: true })
        .then(hit => hit || new Response(
          "<h1>Plan Up is offline</h1><p>Reconnect and your plans will be right here.</p>",
          { headers: { "content-type": "text/html; charset=utf-8" } }))));
    return;
  }
  if (url.origin === location.origin) {
    e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => {
      const refresh = fetch(e.request).then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
        return res;
      }).catch(() => hit);
      return hit || refresh;
    }));
  }
});
