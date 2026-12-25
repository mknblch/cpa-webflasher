const SHELL_CACHE_NAME = "cpa-shell-v3";
const FIRMWARE_CACHE_NAME = "cpa-firmware-v1";

const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./manifest.webmanifest",
  "./js/app.js",
  "./js/usb-serial.js",
  "./js/esp-image.js",
  "./vendor/esptool-js-0.7.1.bundle.js",
  "./icons/icon.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== SHELL_CACHE_NAME && key !== FIRMWARE_CACHE_NAME)
          .map((key) => caches.delete(key)),
      ),
    ),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Network-first for firmware manifest so new builds appear promptly when online.
  if (url.pathname.endsWith("/firmware/manifest.json")) {
    event.respondWith(
      fetch(request)
        .then((resp) => {
          if (resp.ok) {
            const copy = resp.clone();
            caches.open(FIRMWARE_CACHE_NAME).then((cache) => cache.put(request, copy));
            return resp;
          }
          return caches.match(request).then((cached) => cached || resp);
        })
        .catch(() => caches.match(request)),
    );
    return;
  }

  // Firmware binaries are served from cpa-firmware-v1 when cached offline, else network.
  if (url.pathname.includes("/firmware/") && url.pathname.endsWith(".bin")) {
    event.respondWith(
      caches.open(FIRMWARE_CACHE_NAME).then((cache) =>
        cache.match(request).then((cached) => cached || fetch(request)),
      ),
    );
    return;
  }

  // Network-first with cache fallback for app shell assets so updates apply promptly while staying offline-capable.
  event.respondWith(
    fetch(request)
      .then((resp) => {
        if (resp.ok) {
          const copy = resp.clone();
          caches.open(SHELL_CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return resp;
      })
      .catch(() =>
        caches.open(SHELL_CACHE_NAME).then((cache) =>
          cache.match(request, { ignoreSearch: true }),
        ),
      ),
  );
});
