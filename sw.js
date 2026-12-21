// 電波がなくても開けるように、ソフトのファイルをしまっておく（旅行中モードのため）。
// いつもはネットから新しい物を取り、つながらないときだけ、しまった物を使う（古い版が残らないように）。
// 版を上げたら CACHE の数も上げる。
const CACHE = 'eikaiwa-28';
const FILES = ['./', './index.html', './style.css?v=28', './course.js?v=28', './app.js?v=28', './icon.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const mine = url.origin === location.origin, sdk = url.hostname === 'cdn.jsdelivr.net';
  if (!mine && !sdk) return;   // Azure との通信などは、そのまま通す
  // 自分のファイルは、手元に残った古い物（公開先は10分残す）を使わず、毎回新しいか確かめる（版21）
  e.respondWith((mine ? fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }) : fetch(req)).then((res) => {
    if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req).then((r) => r || caches.match(req, { ignoreSearch: true }))));
});
