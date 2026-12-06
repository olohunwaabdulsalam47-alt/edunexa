"use strict";

const CACHE_NAME = "edunexa-pwa-v8";
const APP_SHELL = [
  "./",
  "./index.html",
  "./school-registration.html",
  "./school-login.html",
  "./school-auth.js?v=20261206-offline1",
  "./school-dashboard.html",
  "./school-dashboard.js?v=20261206-offline2",
  "./administrator-dashboard.html",
  "./student-portal.html",
  "./parent-portal.html",
  "./staff-dashboard.html",
  "./super-admin.html",
  "./manifest.json",
  "./app-install.js",
  "./edunexa-global.js",
  "./edunexa-mark.svg",
  "./edunexa-192.png",
  "./edunexa-512.png",
  "./edunexa-logo.svg",
  "./favicon.svg"
];

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Cache each resource independently so one missing optional item does not
    // prevent the service worker from installing.
    await Promise.all(APP_SHELL.map(async path => {
      try { await cache.add(path); }
      catch (error) { console.warn("EDUNEXA cache skipped:", path, error); }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);

  // Firebase browser modules are hosted on gstatic. Cache each module after
  // its first successful online load so the authenticated attendance shell
  // can start offline on a device that has already signed in.
  if (url.origin === "https://www.gstatic.com" && url.pathname.startsWith("/firebasejs/13.2.0/")) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        const response = await fetch(request);
        if (response && response.ok) cache.put(request, response.clone()).catch(() => {});
        return response;
      } catch (_) {
        return (await cache.match(request)) || new Response("Firebase module is not available offline. Reconnect and open EDUNEXA once.", {
          status: 503,
          headers: { "Content-Type": "text/plain; charset=utf-8" }
        });
      }
    })());
    return;
  }

  if (url.origin !== self.location.origin) return;

  // HTML navigation: prefer the network, then use the requested cached page,
  // finally fall back to the cached home page.
  if (request.mode === "navigate") {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response && response.ok) {
          const cache = await caches.open(CACHE_NAME);
          cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      } catch (_) {
        return (await caches.match(request)) || (await caches.match("./index.html"));
      }
    })());
    return;
  }

  // JavaScript modules: prefer the network so dashboard fixes are not trapped in a stale cache.
  if (url.pathname.endsWith(".js")) {
    event.respondWith((async () => {
      try {
        const response = await fetch(request, { cache: "no-store" });
        if (response && response.ok) {
          const cache = await caches.open(CACHE_NAME);
          cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      } catch (_) {
        return (await caches.match(request)) || new Response("EDUNEXA script is unavailable offline.", {
          status: 503,
          headers: { "Content-Type": "text/plain; charset=utf-8" }
        });
      }
    })());
    return;
  }

  // Other same-origin assets: cache first, then network and update the cache.
  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;
    try {
      const response = await fetch(request);
      if (response && response.ok) {
        const cache = await caches.open(CACHE_NAME);
        cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    } catch (error) {
      return new Response("EDUNEXA resource is unavailable offline.", {
        status: 503,
        headers: { "Content-Type": "text/plain; charset=utf-8" }
      });
    }
  })());
});
