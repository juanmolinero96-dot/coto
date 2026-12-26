// ============================================================
//  visorsigpac.js — dibujos del SIGPAC (FEGA, CC BY 4.0) para verlos en el mapa.
//   - Salen por cuadros: las parcelas, del visor del Ministerio; los recintos, del servicio público del FEGA.
//     Si el visor no contesta, en vez de las parcelas se dibujan los recintos, que las contienen.
//   - Cada cuadro que se baja queda guardado en este aparato: después se ve sin internet.
//   - parcelaEnPunto / parcelaPorNumero dan el contorno de una parcela; terrenoEn dice qué hay en un punto.
//  El visor no está documentado y puede cambiar: si falla, la app sigue igual, sin estas capas.
// ============================================================
import { unirContornos, areaHa } from './geo.js';

const VISOR = 'https://sigpac.mapa.gob.es/vectorsdg/vector/';
const FEGA = 'https://sigpac-hubcloud.es/';
const CONSULTA = FEGA + 'servicioconsultassigpac/query/';
const CACHE = 'coto-sigpac';
const ESPERA = 20000;
const VIEJO = 30 * 86400000;    // ms: pasado este tiempo se vuelve a pedir, si hay internet
const RADIO = 6378137;
const R = Math.PI * RADIO;

/** Nivel de los cuadros de cada capa. */
export const NIVEL = { parcela: 15, recinto: 15 };
const USOS = {
  AG: 'corrientes y superficies de agua', CA: 'viales', CI: 'cítricos', ED: 'edificaciones', FO: 'forestal', FY: 'frutales', FS: 'frutos secos', FL: 'frutos secos y olivar',
  FV: 'frutos secos y viñedo', IM: 'improductivo', IV: 'invernaderos', OV: 'olivar', OF: 'olivar y frutal', OC: 'olivar y cítricos', PA: 'pasto con arbolado', PR: 'pasto arbustivo', PS: 'pastizal',
  TA: 'tierra arable', TH: 'huerta', VI: 'viñedo', VF: 'viñedo y frutal', VO: 'viñedo y olivar', ZU: 'zona urbana', ZC: 'zona concentrada', ZV: 'zona censurada', EP: 'elemento del paisaje',
};
export const nombreUso = u => USOS[u] || u || '';

const grados = ([x, y]) => [+(x / R * 180).toFixed(7), +(Math.atan(Math.sinh(y / RADIO)) * 180 / Math.PI).toFixed(7)];
const recorrer = c => (typeof c[0] === 'number' ? grados(c) : c.map(recorrer));

/** Cuadros de una capa que hacen falta para una caja [[o,s],[e,n]]: ['z/x/y'…]. */
export function cuadros(capa, [[o, s], [e, n]]) {
  const z = NIVEL[capa], N = 2 ** z, X = lon => Math.floor((lon + 180) / 360 * N);
  const Y = lat => Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * N), v = [];
  for (let x = X(o); x <= X(e); x++) for (let y = Y(n); y <= Y(s); y++) v.push(`${z}/${x}/${y}`);
  return v;
}

const vivos = new Map();        // capa/z/x/y → Promise<[feature…]>
const TOPE = 60;                // cuadros que se tienen a la vez en memoria

async function pedir(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ESPERA), cache: 'no-store' });
  if (r.status === 404) return { features: [] };      // cuadro vacío
  if (!r.ok) throw new Error('SIGPAC: respuesta ' + r.status);
  const d = await r.json();
  if (!Array.isArray(d?.features)) throw new Error('SIGPAC: respuesta no válida');
  return d;
}

async function traer(capa, cuadro) {
  if (capa === 'recinto') return bajar(`${FEGA}mvt/recinto@3857@geojson/${cuadro}.geojson`);
  const [z, x, y] = cuadro.split('/').map(Number);
  try { return await bajar(`${VISOR}${capa}@3857/${z}.${x}.${2 ** z - 1 - y}.geojson`); } catch (e) {
    console.warn('Visor del SIGPAC:', e);
    return dibujos('recinto', cuadro);
  }
}

async function bajar(url) {
  const cache = await globalThis.caches?.open(CACHE).catch(() => null), hay = await cache?.match(url).catch(() => null);
  if (hay && (navigator.onLine === false || Date.now() - Number(hay.headers.get('X-Fecha')) < VIEJO)) return hay.json();
  try {
    const d = await pedir(url);
    const features = d.features.filter(f => f.geometry).map(f => {
      const c = recorrer(f.geometry.coordinates), t = JSON.stringify(c);
      return { type: 'Feature', id: f.id, k: `${f.id}/${t.length}/${t.slice(0, 40)}`, properties: f.properties || {}, geometry: { type: f.geometry.type, coordinates: c } };   // k: para no repetirlo si viene en dos cuadros
    });
    await cache?.put(url, new Response(JSON.stringify(features), { headers: { 'Content-Type': 'application/json', 'X-Fecha': String(Date.now()) } })).catch(() => {});
    return features;
  } catch (e) {
    if (hay) return hay.json();
    throw e;
  }
}

/** Dibujos de un cuadro. Lo que falla no se recuerda: se vuelve a intentar la próxima vez. */
export function dibujos(capa, cuadro) {
  const k = `${capa}/${cuadro}`;
  let p = vivos.get(k);
  if (p) vivos.delete(k);
  else { p = traer(capa, cuadro); p.catch(() => { if (vivos.get(k) === p) vivos.delete(k); }); }
  vivos.set(k, p);              // el último usado, al final: se olvidan los que hace más que no se miran
  while (vivos.size > TOPE) vivos.delete(vivos.keys().next().value);
  return p;
}

/** Junta los dibujos de varios cuadros. Un recinto que coge dos cuadros viene en los dos: sale una vez. */
export function juntar(listas) {
  const v = new Map();
  for (const l of listas) for (const f of l) { v.set(f.k, f); }
  return [...v.values()];
}

// ---------- Linde de un recinto o de una parcela ----------
async function preguntar(ruta) {
  let r;
  try { r = await fetch(CONSULTA + ruta, { signal: AbortSignal.timeout(ESPERA), cache: 'no-store' }); } catch (e) {
    console.warn('SIGPAC:', e);
    throw new Error(navigator.onLine === false ? 'Sin conexión a internet: para coger la linde del SIGPAC hace falta.' : 'El SIGPAC no contesta ahora mismo. Prueba dentro de un rato.');
  }
  if (r.status === 404) return [];
  if (!r.ok) throw new Error('El SIGPAC no contesta ahora mismo. Prueba dentro de un rato.');
  const d = await r.json();
  return Array.isArray(d) ? d : [];
}
/** Contornos de fuera de un WKT (POLYGON o MULTIPOLYGON), sin repetir el primer punto. Los huecos no se usan. */
export function leerWkt(wkt) {
  const t = String(wkt || '').trim(), partes = /^MULTI/i.test(t) ? t.split(/\)\s*\)\s*,\s*\(\s*\(/) : [t];
  return partes.map(p => p.replace(/^[A-Z\s]*\(+/i, '').split(')')[0].split(',').map(q => q.trim().split(/\s+/).slice(0, 2).map(Number)))
    .map(c => { const a = c[0], b = c[c.length - 1]; return c.length > 1 && a[0] === b[0] && a[1] === b[1] ? c.slice(0, -1) : c; })
    .filter(c => c.length >= 3 && c.every(q => q.length === 2 && q.every(Number.isFinite)));
}
const codigo = r => ['SIGPAC', r.provincia, r.municipio, r.agregado, r.zona, r.poligono, r.parcela].join('-');

/** Parcela entera (todos sus recintos juntos): { ref, provincia, municipio, agregado, zona, poligono, parcela, usos, contornos, ha }. */
async function parcelaDe({ provincia, municipio, agregado = 0, zona = 0, poligono, parcela }) {
  const rs = await preguntar(`recinfoparc/${[provincia, municipio, agregado, zona, poligono, parcela].join('/')}.json`);
  const trozos = rs.flatMap(r => leerWkt(r.wkt));
  if (!trozos.length) return null;
  const { contornos } = unirContornos(trozos);
  return { ref: codigo(rs[0]), provincia, municipio, agregado, zona, poligono, parcela, usos: [...new Set(rs.map(r => nombreUso(r.uso_sigpac)))].join(', '),
    contornos, ha: contornos.reduce((s, c) => s + areaHa(c), 0) };
}

/** Parcela que hay en un punto [lon,lat]. */
export async function parcelaEnPunto([lon, lat]) {
  const [r] = await preguntar(`recinfobypoint/4258/${lon.toFixed(7)}/${lat.toFixed(7)}.json`);
  const p = r && await parcelaDe(r);
  if (!p) throw new Error('El SIGPAC no tiene ninguna parcela en ese punto.');
  return p;
}
/** Parcela por sus números, o null si no existe. */
export const parcelaPorNumero = datos => parcelaDe(datos);

/** Caminos, carreteras, arroyos…: llevan números de parcela del 9000 en adelante, o uso de vial o de agua. */
export const esPublica = p => Number(p.parcela) >= 9000 || ['CA', 'AG'].includes(p.uso_sigpac);

/** Recinto que hay en un punto, sacado de los cuadros: { ref, poligono, parcela, uso_sigpac } o null si no hay nada. */
export async function terrenoEn(p) {
  const [q] = cuadros('recinto', [p, p]), f = (await dibujos('recinto', q)).find(x => turf.booleanPointInPolygon(p, x));
  return f ? { ...f.properties, ref: codigo(f.properties) } : null;
}

/** Listas del SIGPAC: provincias, y municipios de una provincia: [{ codigo, descripcion }]. */
const listas = new Map();
function lista(nombre) {
  if (!listas.has(nombre)) {
    const p = fetch(`${FEGA}codigossigpac/${nombre}.json`, { signal: AbortSignal.timeout(ESPERA) }).then(async r => {
      if (!r.ok) throw new Error('El SIGPAC no da la lista ahora mismo.');
      return (await r.json()).codigos;
    });
    p.catch(() => listas.delete(nombre));
    listas.set(nombre, p);
  }
  return listas.get(nombre);
}
export const provincias = () => lista('provincia');
export const municipios = provincia => lista('municipio' + provincia);
