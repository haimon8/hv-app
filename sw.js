// שומר את קבצי האפליקציה במכשיר כדי שתיפתח מיד וגם בלי רשת. הנתונים עצמם נשמרים בנפרד על ידי האפליקציה.
const SHELL = 'fh-shell-1797073362723';
const FILES = ['./', 'index.html', 'app.js', 'style.css', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('fh-shell-') && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.includes('/data/')) return; // הנתונים תמיד מהרשת; העותק השמור מנוהל באפליקציה
  if (url.pathname.includes('/api/')) return; // פקודות לשרת המקומי במחשב: ישירות, עם הכותרות שלהן
  // רשת קודם לקבצי האפליקציה (כדי לקבל עדכונים), ומטמון כשאין רשת
  // no-cache: בודק מול השרת בכל פעם, כדי שגרסה חדשה תגיע מיד ולא אחרי שהמטמון של הדפדפן פג
  e.respondWith(
    fetch(new Request(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }))
      .then((r) => { const copy = r.clone(); caches.open(SHELL).then((c) => c.put(e.request, copy)); return r; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html')))
  );
});
