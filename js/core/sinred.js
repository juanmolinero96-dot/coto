// ============================================================
//  sinred.js — baja al móvil las fotos preparadas de mapas/, para que el mapa se vea sin cobertura.
//   Empieza sola al abrir la app con internet y sigue por donde iba si se corta.
//   Van a la misma caché que usa sw.js para las fotos (CACHE_TESELAS).
// ============================================================
import { $ } from './util.js';

const CACHE = 'coto-teselas';
const A_LA_VEZ = 8;
let bajando = false;

/** Qué hay guardado: { total, faltan: [direcciones], tanto (%) }, o null si aquí no se puede guardar. */
export async function mapasGuardados(meta) {
  if (!globalThis.caches || !navigator.serviceWorker || !meta.zonas?.length) return null;
  try {
    const c = await caches.open(CACHE), hay = new Set((await c.keys()).map(r => r.url)), todas = [];
    for (const z of meta.zonas) {
      const lista = await (await fetch(`mapas/${z.id}/lista.json`)).json();
      todas.push(...lista.map(([n, x, y]) => new URL(`mapas/${z.id}/foto/${n}/${x}/${y}.jpg`, location.href).href));
    }
    const faltan = todas.filter(u => !hay.has(u));
    return { total: todas.length, faltan, tanto: porcentaje(todas.length - faltan.length, todas.length) };
  } catch (e) { console.warn(e); return null; }
}
const porcentaje = (n, total) => Math.floor(n / total * 100);

export async function guardarMapas(meta) {
  if (bajando) return;
  bajando = true;
  const chip = $('#infoMapa'), decir = t => { chip.textContent = t; chip.classList.toggle('oculto', !t); };
  try {
    const estado = await mapasGuardados(meta);
    if (!estado?.faltan.length) return;
    const c = await caches.open(CACHE), cola = [...estado.faltan];
    let hechas = estado.total - cola.length, fallos = 0;
    const seguir = async () => {
      while (cola.length && fallos < A_LA_VEZ) {
        const u = cola.shift();
        try {
          const r = await fetch(u);
          if (!r.ok) throw new Error(r.status);
          await c.put(u, r);
          hechas++; fallos = 0;
          decir(`Guardando el mapa: ${porcentaje(hechas, estado.total)} %`);
        } catch { fallos++; cola.push(u); }
      }
    };
    if (navigator.onLine !== false) await Promise.all(Array.from({ length: A_LA_VEZ }, seguir));
    if (cola.length) return decir(`Mapa a medias (${porcentaje(hechas, estado.total)} %): abre la app con internet`);
    decir('✓ Mapa guardado: ya funciona sin cobertura');
    setTimeout(() => decir(''), 8000);
  } finally {
    bajando = false;
    addEventListener('online', () => guardarMapas(meta), { once: true });
  }
}
