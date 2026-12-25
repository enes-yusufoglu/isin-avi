// Önce ağ, ağ yoksa önbellek: güncellemeler hemen gelir, uygulama yine de açılır.
const CACHE = 'isinavi-v6';
const MODELS = 'isinavi-models-1'; // insan tanıma dosyaları bir kez indirilir
const FILES = ['./', 'style.css', 'manifest.webmanifest', 'icons/icon-192.png',
  'vendor/peerjs.min.js', 'vendor/qrcode.js', 'vendor/cv.js', 'vendor/aruco.js', 'vendor/aruco_mip_25h7.js',
  'js/game.js', 'js/aim.js', 'js/net.js', 'js/device.js', 'js/train.js', 'js/body.js', 'js/vision.js', 'js/scope.js', 'js/fx.js', 'js/avatar.js', 'theme.css', 'js/app.js'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== MODELS).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.href.includes('@mediapipe/') || url.pathname.startsWith('/mediapipe-models/')) {
    e.respondWith(caches.open(MODELS).then((c) => c.match(e.request).then((hit) => hit || fetch(e.request).then((res) => {
      if (res.ok) c.put(e.request, res.clone());
      return res;
    }))));
    return;
  }
  if (url.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((res) => {
    if (res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy));
    }
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
