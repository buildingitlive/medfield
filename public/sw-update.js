// Part of the service worker (see workbox.importScripts in vite.config.ts).
//
// A returning visitor first sees the copy of the app saved on their device,
// while the new version installs in the background. Copies saved before
// December 2026 use a database that no longer exists, so nothing in them
// works. This reloads those pages once, as soon as the new version is ready.
const DONE = 'medfield-moved-database';
const PENDING = 'medfield-moved-database-pending';

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      if (await caches.has(DONE)) return;
      // An active worker means this is an update, not a first visit
      await caches.open(self.registration.active ? PENDING : DONE);
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      if (!(await caches.has(PENDING))) return;
      await caches.open(DONE);
      await caches.delete(PENDING);
      await self.clients.claim();
      const pages = await self.clients.matchAll({ type: 'window' });
      // Not awaited: a reload waits for activation, which waits for this
      pages.forEach((page) => page.navigate(page.url).catch(() => {}));
    })()
  );
});
