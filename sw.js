// ============================================================
//  sw.js — "service worker": hace que la app funcione sin internet.
//   - Guarda los archivos de la app al instalarla.
//   - Las teselas del mapa se guardan en su propia caché
//  Al publicar cambios en la app, sube el número de VERSION.
// ============================================================
const VERSION = '0.4.0'; // sube con cada versión publicada (igual que VERSION_APP)
const CACHE_APP = 'coto-app-' + VERSION;
const CACHE_TESELAS = 'coto-teselas';

const ARCHIVOS = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'lib/maplibre-gl.js', 'lib/maplibre-gl.css', 'lib/turf.min.js', 'lib/xlsx.full.min.js',
  'js/main.js', 'js/datosiniciales.js', 'js/hidrografiadatos.js', 'js/core/app.js', 'js/core/db.js', 'js/core/exportar.js', 'js/core/geo.js', 'js/core/gps.js',
  'js/core/juntar.js', 'js/core/mapa.js', 'js/core/sinred.js', 'js/core/util.js', 'js/core/version.js', 'js/core/visorsigpac.js', 'js/core/zonas.js',
  'js/modulos/ajustes.js', 'js/modulos/capassigpac.js', 'js/modulos/hidrografia.js', 'js/modulos/lindes.js',
  'mapas/mapas.json', 'mapas/coto/lista.json', 'iconos/icono-192.png', 'iconos/icono-512.png',
];

self.addEventListener('install', e => {
  // cache:'reload' → pedir siempre la versión nueva, no la que tenga guardada el navegador
  e.waitUntil(caches.open(CACHE_APP)
    .then(c => c.addAll(ARCHIVOS.map(a => new Request(a, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k.startsWith('coto-app-') && k !== CACHE_APP).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;

  // Archivos de los mapas preparados (teselas, curvas y LiDAR): primero la caché; si no está, de internet y se guarda
  if (/\/mapas\/.+\.(jpg|png|geojson|bin)$/.test(new URL(req.url).pathname)) {
    e.respondWith(caches.open(CACHE_TESELAS).then(async c => {
      const guardada = await c.match(req);
      if (guardada) return guardada;
      const r = await fetch(req);
      if (r.ok) c.put(req, r.clone());
      return r;
    }));
    return;
  }

  // Resto: responde con lo guardado y actualiza por detrás si hay internet
  e.respondWith(caches.open(CACHE_APP).then(async c => {
    const guardada = await c.match(req, { ignoreSearch: true }) ||
      (req.mode === 'navigate' ? await c.match('index.html') : null);
    const red = fetch(req, { cache: 'no-cache' }).then(r => { if (r.ok) c.put(req, r.clone()); return r; }).catch(() => null);
    return guardada || (await red) || new Response('Sin conexión', { status: 503 });
  }));
});
