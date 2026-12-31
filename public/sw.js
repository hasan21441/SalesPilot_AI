const STATIC_CACHE = 'salespilot-static-v1';
const FONT_CACHE = 'salespilot-fonts-v1';
const RUNTIME_CACHE = 'salespilot-runtime-v1';
const ACTIVE_CACHES = new Set([STATIC_CACHE, FONT_CACHE, RUNTIME_CACHE]);

const BYPASS_HOST_PATTERNS = [
  'firestore.googleapis.com',
  'identitytoolkit.googleapis.com',
  'securetoken.googleapis.com',
  'firebaseio.com',
  'firebaseinstallations.googleapis.com',
  'api.groq.com',
  'api.openai.com',
  'graph.facebook.com',
];

function shouldBypassRequest(request, url) {
  if (request.method !== 'GET') return true;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;
  if (request.headers.has('authorization')) return true;

  // Never cache backend API routes or webhooks
  if (url.origin === self.location.origin && url.pathname.startsWith('/api/')) {
    return true;
  }

  // Never cache live Firebase, AI, or Meta API calls
  const host = url.hostname.toLowerCase();
  if (BYPASS_HOST_PATTERNS.some((pattern) => host === pattern || host.endsWith(`.${pattern}`))) {
    return true;
  }

  return false;
}

function isGoogleFontRequest(url) {
  const host = url.hostname.toLowerCase();
  return host === 'fonts.googleapis.com' || host === 'fonts.gstatic.com';
}

function isHashedAsset(url) {
  return url.origin === self.location.origin && url.pathname.startsWith('/assets/');
}

function isStaticMediaOrFont(url) {
  if (url.origin !== self.location.origin) return false;
  if (url.pathname.startsWith('/src/assets/')) return true;
  return /\.(png|jpg|jpeg|webp|gif|svg|ico|woff|woff2)$/i.test(url.pathname);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(['/index.html']).catch(() => undefined))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('salespilot-') && !ACTIVE_CACHES.has(key))
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (shouldBypassRequest(request, url)) return;

  // 1. Google Fonts: Cache-First (fonts rarely change)
  if (isGoogleFontRequest(url)) {
    event.respondWith(
      caches.open(FONT_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response && (response.ok || response.type === 'opaque')) {
          cache.put(request, response.clone()).catch(() => undefined);
        }
        return response;
      })
    );
    return;
  }

  // 2. Vite content-hashed JS/CSS bundles: Cache-First (immutable)
  if (isHashedAsset(url)) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response && response.ok) {
          cache.put(request, response.clone()).catch(() => undefined);
        }
        return response;
      })
    );
    return;
  }

  // 3. Images, icons & local fonts: Stale-While-Revalidate
  if (isStaticMediaOrFont(url)) {
    event.respondWith(
      caches.open(RUNTIME_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then((response) => {
            if (response && response.ok) {
              cache.put(request, response.clone()).catch(() => undefined);
            }
            return response;
          })
          .catch(() => cached);
        return cached || networkPromise;
      })
    );
    return;
  }

  // 4. HTML navigations: Network-First so new deploys appear immediately, with cached shell fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            caches
              .open(STATIC_CACHE)
              .then((cache) => cache.put('/index.html', response.clone()))
              .catch(() => undefined);
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(STATIC_CACHE);
          return (await cache.match('/index.html')) || Response.error();
        })
    );
  }
});
