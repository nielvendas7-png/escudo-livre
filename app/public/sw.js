const CACHE_NAME = 'escudo-livre-v12';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Limpa todos os caches antigos
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));

      // Em localhost, desregistra o Service Worker para nunca causar tela branca no Edge/Chrome
      if (self.location.hostname === 'localhost' || self.location.hostname === '127.0.0.1') {
        await self.registration.unregister();
      }
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.pathname.startsWith('/api/')) {
    return; // Deixa o navegador buscar direto do servidor local sem interferir
  }
  event.respondWith(
    fetch(event.request).catch(async () => {
      const cached = await caches.match(event.request);
      if (cached) return cached;
      return new Response(
        '<!DOCTYPE html><html lang="pt-BR"><meta charset="utf-8"><meta http-equiv="refresh" content="2"><body style="font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;background:#eef2ef;color:#132420;"><h3>Conectando ao Escudo Livre...</h3></body></html>',
        { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
      );
    })
  );
});
