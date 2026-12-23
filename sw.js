/* يفتح التطبيق حتى لو انقطع الإنترنت: الشبكة أولًا، والنسخة المحفوظة عند الانقطاع فقط.
   ملفات الصفحة فقط؛ لا يمر من هنا أي طلب بيانات. */
const CACHE = 'crm-shell';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE), key = u.origin + u.pathname;
    try {
      const r = await fetch(u.href, { cache: 'no-cache' });     // نسأل دائمًا عن نسخة أحدث، فتظهر التحديثات عند الفتح
      if (r.ok) e.waitUntil(c.put(key, r.clone()));
      return r;
    } catch (x) { const hit = await c.match(key); if (hit) return hit; throw x; }
  })());
});
