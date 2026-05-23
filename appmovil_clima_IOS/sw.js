importScripts('./alerts.js');

const CACHE = 'clima-zitacuaro-v2';
const ASSETS = ['./', './index.html', './app.js', './alerts.js', './manifest.json'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.hostname.includes('open-meteo.com')) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const clone = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, clone));
          return response;
        })
        .catch(() => caches.match(request))
    );
    return;
  }

  event.respondWith(caches.match(request).then((cached) => cached || fetch(request)));
});

/** Comprobación en segundo plano (equivalente a WorkManager cada 30 min) */
self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'weather-alerts') {
    event.waitUntil(WeatherAlerts.runBackgroundCheck(self.registration));
  }
});

self.addEventListener('sync', (event) => {
  if (event.tag === 'weather-alerts-sync') {
    event.waitUntil(WeatherAlerts.runBackgroundCheck(self.registration));
  }
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'CHECK_ALERTS') {
    event.waitUntil(WeatherAlerts.runBackgroundCheck(self.registration));
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      if (clients.length > 0) return clients[0].focus();
      return self.clients.openWindow(event.notification.data?.url || './index.html');
    })
  );
});
