const CACHE = "gx-vibe-v4";

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE).then(cache =>
      cache.addAll([
        "/",
        "/styles.css",
        "/app.js",
        "/manifest.webmanifest",
        "/offline.html",
        "/icon-192.png",
        "/icon-512.png"
      ])
    )
  );

  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys.filter(key => key !== CACHE)
          .map(key => caches.delete(key))
      )
    )
  );

  self.clients.claim();
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;

  const url = new URL(event.request.url);

  // Leave external requests, including Cloudinary video streams, alone.
  if (url.origin !== self.location.origin) return;

  // For page navigation, show the cached offline page if the network fails.
  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request).catch(async () => {
        return await caches.match("/offline.html");
      })
    );
    return;
  }

  // Other same-origin GET requests use the network, then the cache as fallback.
  event.respondWith(
    fetch(event.request).catch(() =>
      caches.match(event.request)
    )
  );
});