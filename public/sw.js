// Service worker：介面檔案先用網路、失敗用快取；衣物圖片檔名不會變，快取優先（離線也看得到衣櫃）。
const SHELL_CACHE = 'cabine-shell-v30';
const IMG_CACHE = 'cabine-images-v1';
const SHARE_CACHE = 'cabine-share';
const SHELL = [
  './', 'index.html', 'styles.css', 'styles-classic.css', 'sprite.svg', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png',
  'js/main.js', 'js/api.js', 'js/ui.js', 'js/state.js', 'js/editor.js', 'js/tryon.js', 'js/fix.js', 'js/i18n.js', 'js/i18n/en.js', 'js/insights.js', 'js/notify.js', 'js/install.js', 'js/share.js', 'js/photo-sets.js', 'js/outfit-limits.js', 'js/demo.js',
  'js/views/closet.js', 'js/views/add.js', 'js/views/outfits.js', 'js/views/journal.js', 'js/views/settings.js', 'js/views/trip.js', 'js/views/week.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => ![SHELL_CACHE, IMG_CACHE, SHARE_CACHE].includes(k)).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // 路徑以 service worker 所在的資料夾為準（線上試用版放在 /cabine/ 底下）
  const base = new URL('./', self.registration.scope).pathname;
  const rel = url.pathname.startsWith(base) ? url.pathname.slice(base.length) : url.pathname;
  // 從其他 App「分享」到 Cabine（Android）：照片和連結先放進快取，再打開新增頁去讀
  if (e.request.method === 'POST' && url.origin === location.origin && rel === 'share') {
    e.respondWith((async () => {
      const form = await e.request.formData();
      const c = await caches.open(SHARE_CACHE);
      for (const k of await c.keys()) await c.delete(k);
      const files = form.getAll('photos').filter((f) => f && f.size);
      await Promise.all(files.slice(0, 10).map((f, i) => c.put(`share/${i}`, new Response(f, { headers: { 'content-type': f.type || 'image/jpeg' } }))));
      const meta = { title: form.get('title') || '', text: form.get('text') || '', url: form.get('url') || '', files: Math.min(files.length, 10) };
      await c.put('share/meta', new Response(JSON.stringify(meta), { headers: { 'content-type': 'application/json' } }));
      return Response.redirect(new URL('./#/add?shared=1', self.registration.scope).href, 303);
    })());
    return;
  }
  if (e.request.method !== 'GET' || url.origin !== location.origin || rel.startsWith('api/')) return;

  if (rel.startsWith('images/') || rel.startsWith('vendor/')) {
    e.respondWith(caches.open(IMG_CACHE).then(async (c) => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) c.put(e.request, res.clone());
      return res;
    }));
    return;
  }

  e.respondWith(fetch(e.request)
    .then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(SHELL_CACHE).then((c) => c.put(e.request, copy)); }
      return res;
    })
    .catch(() => caches.match(e.request).then((r) => r || caches.match('index.html'))));
});

// 每日穿搭通知（伺服器用 Web Push 送來）
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: e.data?.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Cabine', {
    body: d.body || '', tag: d.tag || 'cabine', icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', data: { url: d.url || './' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || './', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const win = list.find((c) => c.url.startsWith(self.location.origin));
    return win ? win.focus().then((w) => w.navigate(url)) : self.clients.openWindow(url);
  }));
});
