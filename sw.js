"use strict";
/* Офлайн-копія «Мого Акорду»: сторінка, стилі й код лежать у памʼяті телефона,
   тож програма відкривається одразу, навіть без інтернету.
   VERSION ставить .claude/tools/build.sh — відбиток файлів. Змінився він —
   браузер сам бере новий sw.js, той докачує нову версію й прибирає стару. */
const VERSION = "2ae04b44";
const APP = "akkord-" + VERSION, FONTS = "akkord-fonts";
const FILES = ["./", "styles.css?v=" + VERSION, "app.js?v=" + VERSION];

self.addEventListener("install", e => {
  e.waitUntil((async () => {
    /* Повз кеш браузера: там сторінка може бути ще старою. */
    const res = await Promise.all(FILES.map(u => fetch(new Request(u, {cache:"reload"}))));
    if(res.some(r => !r.ok)) throw new Error("файли не докачались");
    /* Сторінка мусить посилатися саме на цю версію коду — інакше сайт ще
       не оновився до кінця, і краще спробувати наступного разу. */
    if(!(await res[0].clone().text()).includes("app.js?v=" + VERSION)) throw new Error("стара сторінка");
    const c = await caches.open(APP);
    await Promise.all(FILES.map((u, i) => c.put(u, res[i])));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    for(const k of await caches.keys()) if(k !== APP && k !== FONTS) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", e => {
  const r = e.request;
  if(r.method !== "GET") return;
  const u = new URL(r.url);
  if(u.origin === location.origin){
    const hit = r.mode === "navigate" ? "./" : r;
    e.respondWith(caches.open(APP).then(c => c.match(hit)).then(m => m || fetch(r)));
  } else if(u.hostname === "fonts.googleapis.com" || u.hostname === "fonts.gstatic.com"){
    /* Шрифти не змінюються — що раз докачали, те й беремо. */
    e.respondWith(caches.open(FONTS).then(c => c.match(r).then(m => m || fetch(r).then(n => {
      if(n.ok) c.put(r, n.clone());
      return n;
    }))));
  }
});
