/* منظومة تراخيص الآبار بالخارجة — service worker (offline app shell) */
const VERSION = '94f1d9746d';const SHELL='wells-shell-'+VERSION;const RT='wells-rt-v1';
const CORE=['./','./index.html','./manifest.webmanifest','./icon-192.png','./icon-512.png','./icon-maskable-192.png','./icon-maskable-512.png','./apple-touch-icon.png','./favicon.png','./fonts/cairo-ar.woff2','./fonts/cairo-lat.woff2','./fonts/cairo-latx.woff2','./fonts/cairo-sym.woff2'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(SHELL).then(c=>c.addAll(CORE)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('wells-shell-')&&k!==SHELL).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
const CDN=/^https:\/\/(fonts\.googleapis\.com|fonts\.gstatic\.com|cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net)\//;
function timeout(ms,p){return new Promise((res,rej)=>{const t=setTimeout(()=>rej(new Error('timeout')),ms);p.then(v=>{clearTimeout(t);res(v)},e=>{clearTimeout(t);rej(e)})})}
self.addEventListener('fetch',e=>{const req=e.request;if(req.method!=='GET')return;const url=new URL(req.url);
  if(req.mode==='navigate'&&url.origin===location.origin){
    const isApp=/\/(index\.html)?$/.test(url.pathname)&&!/\/dev\/(index\.html)?$/.test(url.pathname);/* فتح فوري: التطبيق يفتح من النسخة المحفوظة على الجهاز في أقل من ثانية، والتحديث يتنزل في الخلفية */
    if(isApp){e.respondWith((async()=>{const c=await caches.open(SHELL);const hit=(await c.match('./index.html'))||(await c.match('./'));const net=fetch(req).then(r=>{if(r&&r.ok)c.put('./index.html',r.clone());return r});if(hit){e.waitUntil(net.then(()=>{},()=>{}));return hit}try{return await net}catch(_){return Response.error()}})());return}
    e.respondWith((async()=>{const c=await caches.open(SHELL);try{const r=await timeout(4000,fetch(req));if(r&&r.ok){c.put(isApp?'./index.html':url.pathname,r.clone())}return r}catch(_){return (isApp?null:await c.match(url.pathname))||(isApp?(await c.match('./index.html'))||(await c.match('./')):null)||Response.error()}})());return}
  if(/^\/(rest|auth|storage|functions)\/v1\//.test(url.pathname))return;
  if(/\/dl\/|\.(exe|apk)$|\/download\.html$/.test(url.pathname))return; /* ملفات التحميل وبياناتها: من الشبكة دايماً (آخر إصدار) */
  if(url.origin===location.origin){e.respondWith(caches.match(req,{ignoreSearch:true}).then(m=>m||fetch(req).then(r=>{if(r&&r.ok){const cp=r.clone();caches.open(SHELL).then(c=>c.put(req,cp))}return r})));return}
  if(CDN.test(req.url)){e.respondWith(caches.open(RT).then(async c=>{const m=await c.match(req);const net=fetch(req).then(r=>{if(r&&(r.ok||r.type==='opaque'))c.put(req,r.clone());return r}).catch(()=>m);return m||net}));return}
  /* Supabase, maps, WhatsApp and everything else: always network */
});
self.addEventListener('message',e=>{if(e.data==='skip')self.skipWaiting()});

/* إشعارات الموبايل (تصل حتى والتطبيق مغلق) */
self.addEventListener('push',e=>{let d={};try{d=e.data?e.data.json():{}}catch(_){d={body:e.data&&e.data.text()}}
  e.waitUntil(self.registration.showNotification(d.title||'منظومة تراخيص الآبار',{body:d.body||'',icon:'./icon-192.png',badge:'./favicon.png',dir:'rtl',lang:'ar',tag:d.tag||undefined,data:{url:d.url||''}}))});
self.addEventListener('notificationclick',e=>{e.notification.close();const u=new URL('./'+((e.notification.data&&e.notification.data.url)||''),self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(L=>{for(const c of L){if(c.url.startsWith(self.registration.scope)){c.focus();if(e.notification.data&&e.notification.data.url)c.navigate(u).catch(()=>{});return}}return self.clients.openWindow(u)}))});
