// VENDRA PRODUCTION SERVICE WORKER (OFFLINE-FIRST PWA)
const CACHE_NAME = "vendra-cache-v6";
const USER_PAGE_CACHE_NAME = "vendra-user-pages-v6";

const PRECACHE_ASSETS = [
  "/",
  "/offline",
  "/manifest.webmanifest",
  "/favicon.svg",
  "/vendra-logo.svg",
  "/vendra-icon.svg",
  "/storefront.jpg",
  "/auth-image.webp",
];

const EMBEDDED_OFFLINE_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Offline | Vendra</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f9fafb; margin: 0; display: flex; align-items: center; justify-content: center; min-height: 100vh; padding: 20px; box-sizing: border-box; color: #111827; }
    .card { background: #fff; max-width: 420px; width: 100%; border-radius: 20px; padding: 36px 28px; box-shadow: 0 10px 25px -5px rgba(0,0,0,0.06), 0 8px 10px -6px rgba(0,0,0,0.04); border: 1px solid #e5e7eb; text-align: center; }
    h1 { font-size: 20px; font-weight: 700; margin: 0 0 8px; color: #111827; }
    p { font-size: 13px; color: #4b5563; line-height: 1.5; margin: 0 0 24px; }
    .btn { display: inline-flex; align-items: center; justify-content: center; width: 100%; padding: 12px; border-radius: 12px; background: #2616a3; color: #fff; font-size: 13px; font-weight: 600; border: none; cursor: pointer; box-sizing: border-box; }
    .btn:hover { background: #1e1185; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Working Offline</h1>
    <p>Your device is currently disconnected from the internet. Any offline changes are queued locally and will sync automatically once reconnected.</p>
    <button class="btn" onclick="window.location.reload()">Retry Connection</button>
  </div>
</body>
</html>`;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.allSettled(
        PRECACHE_ASSETS.map(async (url) => {
          try {
            const res = await fetch(url, { cache: "no-cache" });
            if (res.ok && !res.redirected) {
              await cache.put(url, res);
            }
          } catch {}
        })
      );
    })
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) =>
      Promise.all(
        cacheNames
          .filter((name) => name !== CACHE_NAME && name !== USER_PAGE_CACHE_NAME)
          .map((name) => caches.delete(name))
      )
    )
  );
  self.clients.claim();
});

// Purge user-scoped cached pages on logout / 401 / account switch
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "CLEAR_USER_CACHES") {
    event.waitUntil(caches.delete(USER_PAGE_CACHE_NAME));
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (request.method !== "GET") return;
  if (!url.protocol.startsWith("http")) return;

  // 1. Next.js static chunks -> Cache-First
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        cache.match(request).then((cached) => {
          if (cached) return cached;
          return fetch(request)
            .then((response) => {
              if (response && response.status === 200) {
                cache.put(request, response.clone());
              }
              return response;
            })
            .catch(() => new Response("/* Chunk unavailable offline */", {
              status: 503,
              headers: { "Content-Type": "application/javascript" },
            }));
        })
      )
    );
    return;
  }

  // 2. Images, SVGs, Web Fonts -> Stale-While-Revalidate (never resolves undefined)
  if (
    url.pathname.match(/\.(png|jpg|jpeg|svg|webp|gif|ico|woff2?|ttf|eot)$/) ||
    url.pathname.startsWith("/_next/image") ||
    url.hostname.includes("cloudinary.com")
  ) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        const networkFetch = fetch(request)
          .then((response) => {
            if (response && response.status === 200) {
              cache.put(request, response.clone());
            }
            return response;
          })
          .catch(() => cached || Response.error());

        return cached || networkFetch;
      })
    );
    return;
  }

  // 3. API Requests (/api/*) -> NEVER cache in SW CacheStorage (prevents cross-user leaks & offline ghost login)
  if (url.pathname.startsWith("/api/")) {
    event.respondWith(
      fetch(request).catch(
        () =>
          new Response(
            JSON.stringify({
              success: false,
              message: "Network connection unavailable. Working offline.",
              isOffline: true,
            }),
            { status: 503, headers: { "Content-Type": "application/json" } }
          )
      )
    );
    return;
  }

  // 4. Next.js RSC Prefetches & Page Data
  const isRSC = url.searchParams.has("_rsc") || request.headers.get("RSC") === "1";
  if (isRSC) {
    if (url.pathname.startsWith("/admin")) return;
    const targetCache = url.pathname.startsWith("/dashboard")
      ? USER_PAGE_CACHE_NAME
      : CACHE_NAME;

    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.status === 200 && !response.redirected) {
            const c1 = response.clone();
            const c2 = response.clone();
            caches
              .open(targetCache)
              .then((cache) => {
                cache.put(request, c1);
                cache.put(url.origin + url.pathname + "__rsc__", c2);
              })
              .catch(() => {});
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(targetCache);
          const cached = await cache.match(request);
          if (cached) return cached;

          const byPath = await cache.match(url.origin + url.pathname + "__rsc__");
          if (byPath) return byPath;

          return new Response("RSC offline", {
            status: 503,
            headers: { "Content-Type": "text/plain" },
          });
        })
    );
    return;
  }

  // 5. Full HTML Navigations -> Network-First, never cache redirected responses (prevents /login poisoning /dashboard)
  if (request.mode === "navigate") {
    if (url.pathname.startsWith("/admin")) return;
    const targetCache = url.pathname.startsWith("/dashboard")
      ? USER_PAGE_CACHE_NAME
      : CACHE_NAME;

    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.status === 200 && !response.redirected) {
            const c1 = response.clone();
            const c2 = response.clone();
            caches
              .open(targetCache)
              .then((cache) => {
                cache.put(request, c1);
                cache.put(url.pathname, c2);
              })
              .catch(() => {});
          }
          return response;
        })
        .catch(async () => {
          const userCache = await caches.open(targetCache);
          const cachedReq = await userCache.match(request);
          if (cachedReq) return cachedReq;

          const cachedPath = await userCache.match(url.pathname);
          if (cachedPath) return cachedPath;

          const publicCache = await caches.open(CACHE_NAME);
          const cachedOffline = await publicCache.match("/offline");
          if (cachedOffline) return cachedOffline;

          return new Response(EMBEDDED_OFFLINE_HTML, {
            headers: { "Content-Type": "text/html" },
          });
        })
    );
    return;
  }

  // 6. All other GET requests
  event.respondWith(
    fetch(request).catch(async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request);
      return cached || new Response("Network unavailable", { status: 503 });
    })
  );
});
