// ============================================================
//  zonas.js — las delimitaciones de dentro del coto.
//   zona: { id, nombre, contornos: [[[lon,lat]…]…], refs: [parcelas del SIGPAC que la forman; vacío si se dibujó a mano],
//           partes?: [{ nombre, contornos, refs }] }     ← lo que había antes de juntar, para poder separarlo
// ============================================================
import { areaHa, dentroDe, unirContornos } from './geo.js';

export const haDe = z => z.contornos.reduce((s, c) => s + areaHa(c), 0);
const parte = ({ nombre, contornos, refs }) => ({ nombre, contornos, refs });

/** Junta varias zonas en una. Se acuerda de las que eran. */
export function juntarZonas(zonas, nombre) {
  const partes = zonas.flatMap(z => z.partes || [parte(z)]);
  return { nombre, contornos: unirContornos(partes.flatMap(p => p.contornos)).contornos, refs: partes.flatMap(p => p.refs), partes };
}

/** La zona de un punto; si hay varias una encima de otra, la más pequeña. */
export const zonaEn = (zonas, p) => zonas.filter(z => z.contornos.some(c => dentroDe(p, c))).sort((a, b) => haDe(a) - haDe(b))[0];

/**
 * Pone las zonas de acuerdo con las parcelas de las lindes: una zona nueva por cada parcela que no tenga,
 * y fuera las parcelas que ya no están en el coto. Las dibujadas a mano y los nombres no se tocan.
 * Devuelve { guardar: [zona…], borrar: [id…] }.
 */
export function ponerAlDia(lindes, zonas) {
  const parcelas = new Map(lindes.flatMap(l => l.parcelas || []).map(p => [p.ref, p])), vistas = new Set(), guardar = [], borrar = [];
  for (const z of zonas) {
    z.refs.forEach(r => vistas.add(r));
    if (z.refs.every(r => parcelas.has(r))) continue;
    const quedan = (z.partes || [parte(z)]).filter(p => p.refs.every(r => parcelas.has(r)));
    if (!quedan.length) { borrar.push(z.id); continue; }
    const nueva = { ...z, ...juntarZonas(quedan, z.nombre) };
    if (quedan.length === 1) delete nueva.partes;
    guardar.push(nueva);
  }
  for (const p of parcelas.values()) if (!vistas.has(p.ref)) guardar.push({ nombre: `Pol. ${p.poligono} parc. ${p.parcela}`, contornos: p.contornos, refs: [p.ref] });
  return { guardar, borrar };
}
