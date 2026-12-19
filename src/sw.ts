/// <reference lib="webworker" />
import { createHandlerBoundToURL, matchPrecache, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkFirst } from 'workbox-strategies';
import { createPartialResponse } from 'workbox-range-requests';
import { ExpirationPlugin } from 'workbox-expiration';
import { CacheableResponsePlugin } from 'workbox-cacheable-response';

declare let self: ServiceWorkerGlobalScope;

// ─── Workbox Precaching ─────────────────────────────
// iOS media requests byte ranges even for locally cached MP3 files.
registerRoute(({ url }) => url.origin === self.location.origin && (
    (url.pathname.startsWith('/audio/adhan/') && url.pathname.endsWith('.mp3'))
    || (url.pathname.startsWith('/coach-audio/fr/') && url.pathname.endsWith('.m4a'))
), async ({request}) => {
    const cached = await matchPrecache(request.url);
    if (!cached) return fetch(request);
    return request.headers.has('range') ? createPartialResponse(request, cached) : cached;
});
precacheAndRoute(self.__WB_MANIFEST);
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/api\//, /^\/tilawa\//] }));

// Fetch the large reference editions by sourate and keep recently consulted texts offline.
registerRoute(({url}) => url.origin === self.location.origin && /^\/tafsirs\/safha\/\d+\.(ar|en)\.json$/.test(url.pathname),
    new NetworkFirst({cacheName:'quran-coach-safha-sources', networkTimeoutSeconds:3, plugins:[
        new CacheableResponsePlugin({statuses:[200]}), new ExpirationPlugin({maxEntries:24})
    ]}));
// Local Tajweed annotations are versioned and kept after the first practice of a chapter.
registerRoute(({url}) => url.origin === self.location.origin && /^\/data\/quranlab-phonetics-v1\/\d+\.json$/.test(url.pathname),
    new CacheFirst({cacheName:'quran-coach-quranlab-phonetics-v1', plugins:[new CacheableResponsePlugin({statuses:[200]})]}));
// Optional packs: only explicitly downloaded files are stored in these caches.
registerRoute(({url}) => url.origin === self.location.origin && url.pathname.startsWith('/tilawa/v1/'), async ({request}) => (await (await caches.open('quran-coach-tilawa-v1')).match(request)) || fetch(request));
registerRoute(({url}) => url.origin === self.location.origin && url.pathname.startsWith('/tilawa/v5/'),
    new CacheFirst({cacheName:'quran-coach-hifdh-v5-2.5.1', plugins:[new CacheableResponsePlugin({statuses:[200]})]}));
// The engine verifies and caches model/reference bytes itself. Keep the small reading
// texts and the version-matched runtime available on subsequent offline sessions.
registerRoute(({url}) => url.origin === self.location.origin && (
    /^\/tilawa\/v2\/reference\/surah-\d+\.json$/.test(url.pathname)
    || url.pathname.startsWith('/tilawa/v2/runtime/')
), new CacheFirst({cacheName:'quran-coach-hifdh-v2-runtime'}));
registerRoute(({url}) => url.origin === 'https://api.alquran.cloud', async ({request,event}) => {
    const packed = await (await caches.open('quran-coach-journeys-v1')).match(request) || await (await caches.open('quran-coach-content-v1')).match(request);
    if (packed) return packed;
    return new CacheFirst({cacheName:'quran-api-cache',plugins:[new ExpirationPlugin({maxEntries:500,maxAgeSeconds:365*24*60*60}),new CacheableResponsePlugin({statuses:[200]})]}).handle({request,event});
});
registerRoute(({url}) => url.origin === 'https://quranenc.com', async ({request}) => (await (await caches.open('quran-coach-journeys-v1')).match(request)) || fetch(request));
registerRoute(({url}) => /\.(mp3|wav)$/i.test(url.pathname), async ({request}) => {
    const packed = await (await caches.open('quran-coach-audio-library-v1')).match(request.url) || await (await caches.open('quran-coach-journeys-v1')).match(request.url) || await (await caches.open('quran-coach-audio-v1')).match(request.url);
    if (!packed) return fetch(request);
    return request.headers.has('range') ? createPartialResponse(request, packed) : packed;
});

registerRoute(
    ({ url }) => url.origin === 'https://api.quran.com' && url.searchParams.get('mushaf') !== '19',
    new CacheFirst({
        cacheName: 'qurancom-api-cache',
        plugins: [
            new ExpirationPlugin({ maxEntries: 500, maxAgeSeconds: 365 * 24 * 60 * 60 }),
            new CacheableResponsePlugin({ statuses: [200] }),
        ],
    })
);

registerRoute(
    ({ url }) => url.pathname.endsWith('/reciterFingerprints.json'),
    new CacheFirst({
        cacheName: 'fingerprint-db-cache',
        plugins: [
            new ExpirationPlugin({ maxEntries: 1, maxAgeSeconds: 365 * 24 * 60 * 60 }),
            new CacheableResponsePlugin({ statuses: [0, 200] }),
        ],
    })
);

// ─── Push Notifications ─────────────────────────────
self.addEventListener('push', (event) => {
    if (!event.data) return;

    let data: { title?: string; body?: string; icon?: string; url?: string; tag?: string };
    try {
        data = event.data.json();
    } catch {
        data = { title: 'Quran Coach', body: event.data.text() };
    }

    const title = data.title || 'Quran Coach';
    const options: NotificationOptions = {
        body: data.body || '',
        icon: data.icon || '/icon-192.png',
        badge: '/icon-192.png',
        tag: data.tag || 'default',
        data: { url: data.url || '/' },
    };

    event.waitUntil(
        self.registration.showNotification(title, options)
    );
});

// ─── Notification Click → Open app ──────────────────
self.addEventListener('notificationclick', (event) => {
    event.notification.close();

    // Validate URL to prevent open redirect (only allow internal paths)
    const rawUrl = (event.notification.data?.url as string) || '/';
    const targetUrl = rawUrl.startsWith('/') || rawUrl.startsWith(self.registration.scope)
        ? rawUrl : '/';

    event.waitUntil(
        self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
            // If a window is already open, focus it
            for (const client of clientList) {
                if (client.url.includes(self.registration.scope) && 'focus' in client) {
                    client.navigate(targetUrl);
                    return client.focus();
                }
            }
            // Otherwise, open a new window
            return self.clients.openWindow(targetUrl);
        })
    );
});

// Updates stay waiting until a client explicitly requests activation.

// ─── Activate: claim clients immediately ────────────
self.addEventListener('activate', (event) => {
    event.waitUntil(self.clients.claim());
});

// ─── Message handler: allow app to trigger skipWaiting ──
self.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
});
