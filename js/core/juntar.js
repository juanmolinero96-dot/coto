// ============================================================
//  juntar.js — de muchas parcelas sueltas a la linde del coto.
//   1. Junta las parcelas que se tocan.
//   2. Rellena los caminos, carreteras y arroyos que las separan, si el SIGPAC
//      dice que son públicos. Lo que sea de otro no se toca: se avisa.
//   3. Dice qué huecos quedan dentro sin elegir (enclavados).
// ============================================================
import { anillo, areaHa } from './geo.js';

const JUNTA = 0.3;                      // m que se ensancha cada parcela para cerrar rendijas de centímetros
const ANCHOS = [5, 10, 20, 40, 80];     // m de camino, arroyo o cañada que se rellenan
const PEGADO = 0.85;                    // parte del borde de una franja que tiene que tocar al coto, si no separa dos trozos
const HUECO_MINIMO = 0.02;              // ha

const m = (g, metros, pasos = 4) => turf.buffer(g, metros, { units: 'meters', steps: pasos });
const partes = g => (g ? turf.flatten(g).features : []);
/** La unión de Turf falla a veces con bordes casi iguales: se repite con un margen un poco distinto. */
function insistir(fn, margenes) {
  let fallo;
  for (const x of margenes) try { return fn(x); } catch (e) { fallo = e; }
  throw fallo;
}
/** Los puntos se redondean a 1 cm: con bordes que casi coinciden, la unión de Turf falla si llevan más decimales. */
const unir = lista => insistir(j => {
  const v = lista.map(p => turf.truncate(m(p, j), { precision: 7 })), u = v.length > 1 ? turf.union(turf.featureCollection(v)) : v[0];
  return partes(turf.simplify(m(u, -j), { tolerance: 0.000002, highQuality: true }));
}, [JUNTA, 0.33, 0.37, 0.45, 0.6]);

function puntosDe(franja) {
  const g = turf.pointGrid(turf.bbox(franja), 4, { units: 'meters', mask: franja }).features, n = Math.min(10, g.length);
  return n ? Array.from({ length: n }, (_, k) => g[Math.floor((k + 0.5) * g.length / n)].geometry.coordinates) : [turf.pointOnFeature(franja).geometry.coordinates];
}
function pegado(franja, cerca) {
  const borde = turf.polygonToLine(turf.polygon([franja.geometry.coordinates[0]])), largo = turf.length(borde, { units: 'meters' }), n = Math.min(80, Math.max(12, Math.ceil(largo / 5)));
  let si = 0;
  for (let k = 0; k < n; k++) { const p = turf.along(borde, largo * k / n, { units: 'meters' }); if (cerca.some(t => turf.booleanPointInPolygon(p, t))) si++; }
  return si / n;
}

/**
 * parcelas: [{ ref, contornos }]. terrenoEn(p) → { ref, poligono, parcela } o null; esPublica(d) → sí/no.
 * Devuelve { trozos: [{ coords, huecos: [{ coords, ha }] }], ajenas: [texto…], sinComprobar }.
 */
export async function juntarParcelas(parcelas, { terrenoEn, esPublica }) {
  const mias = new Set(parcelas.map(p => p.ref)), ajenas = new Set();
  const sueltas = unir(parcelas.flatMap(p => p.contornos.map(c => turf.polygon([anillo(c)]))));
  const relleno = [];
  let ahora = sueltas, sinComprobar = false, deMas = 0;       // deMas: anchos probados después de quedar todo en un trozo
  for (const ancho of ANCHOS) {
    await new Promise(r => setTimeout(r));                    // deja respirar a la pantalla
    if (ahora.length === 1) deMas++;
    let franjas = [];
    try {
      franjas = insistir(margen => {
        const juntos = turf.multiPolygon(sueltas.map(s => s.geometry.coordinates));
        const resto = turf.difference(turf.featureCollection([m(m(juntos, ancho / 2, 8), -ancho / 2, 8), m(juntos, margen)]));
        return partes(resto);
      }, [0.1, 0.13, 0.17]).filter(f => turf.area(f) > 1);
    } catch (e) { console.warn('No se ha podido rellenar a', ancho, 'm:', e); continue; }
    const cerca = sueltas.map(s => m(s, 0.4));
    for (const f of franjas) {
      const separa = deMas < 2 && cerca.filter(t => turf.booleanIntersects(t, f)).length > 1;
      if (!separa && pegado(f, cerca) < PEGADO) continue;
      const hay = await Promise.all(puntosDe(f).map(p => terrenoEn(p).catch(() => { sinComprobar = true; return null; })));
      const otros = hay.filter(d => d && !mias.has(d.ref) && !esPublica(d));
      if (otros.length) { if (separa) otros.forEach(d => ajenas.add(`Pol. ${d.poligono} parc. ${d.parcela}`)); } else relleno.push(f);
    }
    if (relleno.length) ahora = unir([...sueltas, ...relleno]);
  }
  const abierto = c => c.slice(0, -1).map(p => [p[0], p[1]]);
  const trozos = ahora.map(t => {
    const [fuera, ...dentro] = t.geometry.coordinates.map(abierto);
    return { coords: fuera, huecos: dentro.map(coords => ({ coords, ha: areaHa(coords) })).filter(h => h.ha >= HUECO_MINIMO) };
  }).sort((a, b) => areaHa(b.coords) - areaHa(a.coords));
  return { trozos, ajenas: trozos.length > 1 ? [...ajenas] : [], sinComprobar };
}
