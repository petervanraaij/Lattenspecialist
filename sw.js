const CACHE_NAME = 'lattenspecialist-v201-compacte-extra-blokken';
const APP_SHELL = [
  '/package-extras.css?v=20261216-2',
  '/public-spacing.css?v=20261216-2',
  '/',
  '/hotwax-promo.css?v=20261216-4',
  '/index.html',
  '/afspraak.html',
  '/quick-booking.css?v=20261216-6',
  '/waxstick-offer.js?v=20261109-1',
  '/waxstick-offer.css?v=20261109-1',
  '/onderhoud-kiezen.html',
  '/treatment-overview.js?v=20261216-extra-blokken',
  '/treatment-overview.css?v=20261101-gold-3',
  '/webshop.html',
  '/homepage.css?v=20261216-extra-blokken',
  '/wax-comparison.css?v=20261214-1',
  '/homepage.js?v=3',
  '/maintenance-selection.js?v=20261216-extra-blokken',
  '/manual-maintenance.js?v=20261216-extra-blokken',
  '/maintenance-guide-ui.js?v=20261101-gold-3',
  '/maintenance-guide.css?v=20261030-materials-3',
  '/work-instructions.js?v=20261030-premium-1',
  '/package-choice.js?v=20261216-wax-per-regel',
  '/snow-temperature.js?v=20261210-pakketten',
  '/website-metrics.js?v=1',
  '/app.html',
  '/beheer.html',
  '/ervaring.html',
  '/privacy.html',
  '/service.html',
  '/styles.css?v=20',
  '/images/pierfinity-digital.png',
  '/script.js?v=10',
  '/booking-config.js?v=2',
  '/booking.js?v=20261216-extra-blokken',
  '/service-options.js?v=20261216-woensdag',
  '/test-reservation-modal.js?v=20261101-gold-3',
  '/images/holmenkol-natural-skiwax-stick.png',
  '/customer-booking.css?v=1',
  '/customer-booking.js?v=20261216-extra-blokken',
  '/customer-app.css?v=1',
  '/customer-status.css',
  '/customer-app.js?v=20261210-opslagwax-1',
  '/pwa-install.js?v=1',
  '/beheer.js?v=20261216-extra-blokken',
  '/admin-team.js?v=1',
  '/team.css?v=1',
  '/admin-metrics.css?v=1',
  '/admin-operations.js?v=20261216-extra-blokken',
  '/admin-operations.css?v=20261111-header-tabs',
  '/admin-operations-extra.css?v=1',
  '/vendor/qrcode.js',
  '/vendor/html5-qrcode.min.js',
  '/review.js?v=9',
  '/manifest.webmanifest',
  '/beheer.webmanifest',
  '/images/badge.webp',
  '/images/logo-main.webp',
  '/images/stock-workshop.webp',
  '/images/hero-luxe-atelier.png',
  '/images/rental-complete-set.webp',
  '/images/rental-skis-stokken.webp',
  '/images/app-icon-192.png',
  '/images/app-icon-512.png',
  '/images/family-ready.webp'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('lattenspecialist-v') && key !== CACHE_NAME).map(key => caches.delete(key)))));
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  // Live prices, availability and customer status must not silently use cached data.
  if (event.request.cache === 'no-store' || url.pathname.startsWith('/data/') || url.pathname.startsWith('/api/')) {
    event.respondWith(fetch(event.request));
    return;
  }
  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).then(response => {
      if (response.ok) {
        const copy = response.clone();
        event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy)));
      }
      return response;
    }).catch(async () => {
      // Never load the app itself into its booking iframe, which could recurse offline.
      if (url.searchParams.get('app') !== 'klant') {
        const cached = await caches.match(event.request) || (url.pathname === '/app.html' ? await caches.match('/app.html') : null);
        if (cached) return cached;
      }
      return new Response('<!doctype html><html lang="nl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Geen verbinding</title><h1>Geen internetverbinding</h1><p>Voor het aanvraagformulier is internet nodig. Controleer je verbinding en laad het formulier opnieuw.</p></html>', {status:503,headers:{'Content-Type':'text/html; charset=utf-8'}});
    }));
    return;
  }
  event.respondWith(caches.match(event.request).then(cached => cached || fetch(event.request).then(response => {
    if (response.ok) {
      const copy = response.clone();
      event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy)));
    }
    return response;
  })));
});
