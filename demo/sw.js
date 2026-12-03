const CACHE='restoos-shell-v3';
self.addEventListener('install', event=>event.waitUntil(caches.open(CACHE).then(c=>c.addAll(['./index.html','./style.css','./domain.browser.js','./qr.js','./app.js','./manifest.webmanifest','./icon-192.png','./icon-512.png'])).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('restoos-shell-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  if(event.request.method!=='GET'||url.origin!==location.origin||!url.pathname.startsWith(new URL(self.registration.scope).pathname))return;
  if(event.request.mode==='navigate'){
    event.respondWith(fetch(event.request).catch(()=>caches.match('./index.html')));
    return;
  }
  if(!['script','style','image','manifest'].includes(event.request.destination))return;
  event.respondWith(caches.match(event.request).then(saved=>saved||fetch(event.request)));
});
