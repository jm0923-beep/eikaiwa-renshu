// 電波がなくても開けるように、ソフトのファイルをしまっておく（旅行中モードのため）。
// いつもはネットから新しい物を取り、つながらないときだけ、しまった物を使う（古い版が残らないように）。
// 版を上げたら CACHE の数も上げる。
const CACHE = 'eikaiwa-47';
const FILES = ['./', './index.html', './style.css?v=47', './course.js?v=47', './sounds.js?v=47', './app.js?v=47', './icon.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  // 同じ公開先（jm0923-beep.github.io）のほかのソフトがしまった物は消さない（版29）
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('eikaiwa-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const mine = url.origin === location.origin, sdk = url.hostname === 'cdn.jsdelivr.net';
  if (!mine && !sdk) return;   // Azure との通信などは、そのまま通す
  if (mine && url.searchParams.has('check')) return;   // 新しい版が出たかを見るだけの物は、しまわない（開くたびにたまっていた。版29）
  const keep = (res) => { if (res && res.ok) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(req, copy))); } return res; };
  // 音声の部品は版が決まっていて中身が変わらないので、しまった物を先に使う（電波が弱くても開くのを待たせない。版29）
  if (sdk) { e.respondWith(caches.match(req).then((r) => r || fetch(req).then(keep))); return; }
  // 自分のファイルは、手元に残った古い物（公開先は10分残す）を使わず、毎回新しいか確かめる（版21）
  e.respondWith(fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }).then(keep).catch(() => caches.match(req).then((r) => r || caches.match(req, { ignoreSearch: true }))));
});
