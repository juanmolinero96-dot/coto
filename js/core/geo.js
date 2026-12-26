// ============================================================
//  geo.js — cálculos geográficos.
//
//  Turf.js se usa para superficies y distancias.
// ============================================================

/** Proyección local: [lon,lat] ⇄ [x,y] en metros alrededor de un punto. */
export function proyeccion(lon0, lat0) {
  const f = lat0 * Math.PI / 180;
  const kx = 111412.84 * Math.cos(f) - 93.5 * Math.cos(3 * f);          // metros por grado de longitud
  const ky = 111132.92 - 559.82 * Math.cos(2 * f) + 1.175 * Math.cos(4 * f); // metros por grado de latitud
  return {
    xy: ([lon, lat]) => [(lon - lon0) * kx, (lat - lat0) * ky],
    ll: ([x, y]) => [lon0 + x / kx, lat0 + y / ky],
  };
}

/** Centro aproximado (media de los vértices). */
export function centro(coords) {
  const n = coords.length;
  return [coords.reduce((s, c) => s + c[0], 0) / n, coords.reduce((s, c) => s + c[1], 0) / n];
}

/** Anillo cerrado (repite el primer punto al final), como lo pide GeoJSON. */
export function anillo(coords) {
  return [...coords, coords[0]];
}

/** Superficie de un polígono en hectáreas. */
export function areaHa(coords) {
  if (!coords || coords.length < 3) return 0;
  return turf.area(turf.polygon([anillo(coords)])) / 10000;
}

/** Distancia en metros entre dos puntos [lon,lat]. */
export function distanciaM(a, b) {
  return turf.distance(a, b, { units: 'kilometers' }) * 1000;
}

/** Caja que contiene todos los puntos: [[oeste,sur],[este,norte]]. */
export function caja(puntos) {
  const xs = puntos.map(p => p[0]), ys = puntos.map(p => p[1]);
  return [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]];
}

/** Si un punto [lon,lat] está dentro de un contorno. */
export function dentroDe(punto, coords) {
  return turf.booleanPointInPolygon(turf.point(punto), turf.polygon([anillo(coords)]));
}

/** Menos puntos (cambia menos de medio metro) si el contorno tiene muchísimos, para poder corregirlo a mano. */
export function aligerar(coords) {
  if (coords.length <= 60) return coords;
  const s = turf.simplify(turf.polygon([anillo(coords)]), { tolerance: 0.000004, highQuality: true }).geometry.coordinates[0].slice(0, -1);
  return s.length >= 3 ? s : coords;
}

/**
 * Junta contornos vecinos en uno solo. Se ensanchan un poco (JUNTAS) antes de unirlos y se vuelven a
 * encoger, para cerrar las rendijas de centímetros que deja el redondeo entre dos lindes iguales.
 * Devuelve { contornos, huecos }: más de un contorno si alguno no toca a los demás.
 */
const JUNTAS = [0.3, 0.33, 0.37, 0.45, 0.6];   // m
export const unirContornos = lista => (lista.length === 1 ? { contornos: [lista[0]], huecos: false } : insistir(m => unirCon(lista, m), JUNTAS));

/** La unión de Turf falla a veces con lindes casi iguales: se repite con un margen un poco distinto. */
function insistir(fn, margenes) {
  let fallo;
  for (const m of margenes) try { return fn(m); } catch (e) { fallo = e; }
  throw fallo;
}

function unirCon(lista, JUNTA) {
  const ancho = (g, m) => turf.buffer(g, m, { units: 'meters', steps: 4 });
  let u = ancho(turf.union(turf.featureCollection(lista.map(c => turf.truncate(ancho(turf.polygon([anillo(c)]), JUNTA), { precision: 7 })))), -JUNTA);
  u = turf.simplify(u, { tolerance: 0.000002, highQuality: true });   // quita los puntos de más que deja el ensanche
  const partes = u.geometry.type === 'MultiPolygon' ? u.geometry.coordinates : [u.geometry.coordinates];
  return { contornos: partes.map(p => p[0].slice(0, -1).map(q => [q[0], q[1]])),
    huecos: partes.some(p => p.slice(1).some(h => areaHa(h) > 0.001)) };
}

/** Inserta un vértice nuevo en el lado del polígono más cercano al punto tocado. */
export function insertarVertice(coords, punto) {
  const c = centro(coords);
  const p = proyeccion(c[0], c[1]);
  const q = p.xy(punto);
  const xy = coords.map(p.xy);
  let mejor = 0, dmin = Infinity;
  for (let k = 0; k < xy.length; k++) {
    const a = xy[k], b = xy[(k + 1) % xy.length];
    const ab = [b[0] - a[0], b[1] - a[1]];
    const l2 = ab[0] ** 2 + ab[1] ** 2 || 1;
    const t = Math.max(0, Math.min(1, ((q[0] - a[0]) * ab[0] + (q[1] - a[1]) * ab[1]) / l2));
    const dist = Math.hypot(a[0] + ab[0] * t - q[0], a[1] + ab[1] * t - q[1]);
    if (dist < dmin) { dmin = dist; mejor = k; }
  }
  const nuevo = [...coords];
  nuevo.splice(mejor + 1, 0, punto);
  return nuevo;
}
