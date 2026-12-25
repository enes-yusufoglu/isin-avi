// Önce ağ, ağ yoksa önbellek: güncellemeler hemen gelir, uygulama yine de açılır.
const CACHE = 'isinavi-v11';
const MODELS = 'isinavi-models-1'; // insan tanıma dosyaları bir kez indirilir
const FILES = ['./', 'style.css', 'manifest.webmanifest', 'icons/icon-192.png',
  'vendor/peerjs.min.js', 'vendor/qrcode.js', 'vendor/cv.js', 'vendor/aruco.js', 'vendor/aruco_mip_25h7.js',
  'js/game.js', 'js/aim.js', 'js/relay.js', 'js/net.js', 'js/device.js', 'js/train.js', 'js/body.js', 'js/tracker.js', 'js/vision.js', 'js/scope.js', 'js/fx.js', 'js/avatar.js', 'theme.css', 'js/app.js'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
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
  const fresh = fetch(e.request, { cache: 'no-cache' }).then((res) => {
    if (res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy));
    }
    return res;
  });
  const saved = () => caches.match(e.request, { ignoreSearch: true });
  // Zayıf bağlantıda açılış takılmasın: 4 sn içinde yanıt yoksa önbellek verilir.
  const slow = new Promise((resolve) => setTimeout(resolve, 4000)).then(saved).then((hit) => hit || fresh);
  e.respondWith(Promise.race([fresh, slow]).catch(() => saved()));
});
