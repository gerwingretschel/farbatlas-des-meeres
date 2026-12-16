/* Farbatlas: kleine App-Grundlage für vorbereitete Offline-Bibliotheken */
const CACHE = 'farbatlas-app-shell-v14-dataset-transfer-large-export-v1-farbatlas-students-p1-2026-12-15-students-p2-2026-12-16-mobile-ui-v1-2026-12-16';
const SHELL = [
  '/icons/farbatlas-512.png',
  '/icons/farbatlas-192.png',
  '/manifest.webmanifest',
  '/mobile-app.js',
  '/mobile-app.css',
  '/',
  '/index.html',
  '/menu-icons.js',
  '/v10-client.js',
  '/course-leader-client.js',
  '/excursions-client.js',
  '/student-workspace.js',
  '/vendor/farbatlas-qr.js',
  '/image-compression-client.js',
  '/learning-materials-viewer.js',
  '/learning-materials-client.js',
  '/large-dataset-export-client.js',
  '/dataset-transfer-client.js',
  '/learning-materials.css',
  '/vendor/pdfjs/pdf.mjs',
  '/vendor/pdfjs/pdf.worker.mjs',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('farbatlas-app-shell-') && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put('/index.html', copy));
          return response;
        })
        .catch(() => caches.match('/index.html'))
    );
    return;
  }

  const isApplicationCode = ['/excursions-client.js', '/student-workspace.js', '/vendor/farbatlas-qr.js', '/menu-icons.js', '/v10-client.js', '/course-leader-client.js', '/image-compression-client.js', '/learning-materials-viewer.js', '/learning-materials-client.js', '/dataset-transfer-client.js', '/learning-materials.css', '/vendor/pdfjs/pdf.mjs', '/vendor/pdfjs/pdf.worker.mjs', '/farbatlas-sw.js'].includes(url.pathname);
  if (isApplicationCode) {
    event.respondWith(
      fetch(request, { cache: 'no-store' }).then((response) => {
        if (response.ok) caches.open(CACHE).then((cache) => cache.put(request, response.clone()));
        return response;
      }).catch(() => caches.match(request))
    );
    return;
  }

  event.respondWith(caches.match(request).then((cached) => cached || fetch(request).then((response) => {
    if (response.ok) caches.open(CACHE).then((cache) => cache.put(request, response.clone()));
    return response;
  })));
});
