/* Fluxo 3.1 — Service Worker
   Cache dos arquivos públicos do aplicativo.
   Não armazena respostas financeiras do Supabase. */

const VERSION = '3.1.0';

const SCOPE = self.registration.scope;

const PREFIX = 'fluxo3:' + SCOPE + ':';

const CACHE = PREFIX + VERSION;

// ==========================================
// ARQUIVOS DO APLICATIVO
// ==========================================

const FILES = [

  './',
  './index.html',
  './css/styles.css',
  './js/core.js',
  './js/storage.js',
  './js/icons.js',
  './js/supabase.js',
  './js/app.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/pattern.svg'

];

const ASSETS = new Set(

  FILES.map(file => new URL(file, SCOPE).href)

);

// ==========================================
// INSTALAÇÃO DA NOVA VERSÃO
// ==========================================

self.addEventListener('install', event => {

  event.waitUntil(

    (async () => {

      const cache = await caches.open(CACHE);

      await cache.addAll(

        FILES.map(file =>

          new Request(new URL(file, SCOPE), {

            cache: 'reload'

          })

        )

      );

      await self.skipWaiting();

    })()

  );

});

// ==========================================
// ATIVAÇÃO E LIMPEZA DE CACHES ANTIGOS
// ==========================================

self.addEventListener('activate', event => {

  event.waitUntil(

    (async () => {

      const keys = await caches.keys();

      await Promise.all(

        keys

          .filter(key =>

            key.startsWith(PREFIX) && key !== CACHE

          )

          .map(key => caches.delete(key))

      );

      await self.clients.claim();

    })()

  );

});

// ==========================================
// NAVEGAÇÃO ONLINE E OFFLINE
// ==========================================

async function navigate(request) {

  try {

    return await fetch(request);

  } catch {

    const cache = await caches.open(CACHE);

    const cached = await cache.match(

      new URL('./index.html', SCOPE).href

    );

    return cached || Response.error();

  }

}

// ==========================================
// CACHE DOS ARQUIVOS PÚBLICOS
// ==========================================

async function asset(request) {

  const cache = await caches.open(CACHE);

  const cached = await cache.match(request);

  return cached || fetch(request);

}

// ==========================================
// CONTROLE DE REQUISIÇÕES
// ==========================================

self.addEventListener('fetch', event => {

  const request = event.request;

  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  const scope = new URL(SCOPE);

  // Não intercepta requisições externas,
  // autenticação ou APIs do Supabase.

  if (

    url.origin !== scope.origin ||

    !url.pathname.startsWith(scope.pathname)

  ) {

    return;

  }

  if (request.mode === 'navigate') {

    event.respondWith(navigate(request));

    return;

  }

  if (ASSETS.has(url.href)) {

    event.respondWith(asset(request));

  }

});
