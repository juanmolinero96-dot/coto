// ============================================================
//  exportar.js — sacar los datos del móvil SIN servidor:
//   - Excel (.xlsx) con una hoja por tipo de dato (SheetJS, en local)
//   - Geometría en GeoJSON o KML (para QGIS o Google Earth)
//   - Copia de seguridad completa en JSON (y restaurarla)
//
//  Cada módulo aporta sus hojas con hojas():
//   { id, nombre, conFecha, columnas:[{ t:'Título', tipo:'texto'|'num'|'entero'|'fecha', dec }],
//     filas: async ({ desde, hasta }) => [[valor, valor…]…] }
// ============================================================
import { db } from './db.js';
import { VERSION_APP, ESQUEMA } from './version.js';
import { dialogo, guardarArchivo, esc, aviso, fechaISO, confirmar, elegirArchivo } from './util.js';

const sello = () => fechaISO().replaceAll('-', '');


/** Diálogo para elegir hojas y fechas, y genera el Excel. */
export async function exportarExcel(app, soloModulo = null) {
  const hojas = app.modulos.flatMap(m => (m.hojas?.() || []).map(h => ({ ...h, modulo: m.id })));
  if (!hojas.length) { aviso('No hay datos para exportar'); return; }
  const r = await dialogo({
    titulo: 'Exportar a Excel',
    cuerpo: `
      <p class="dato">Elige qué hojas incluir:</p>
      ${hojas.map(h => `<label class="fila" style="display:flex;gap:10px;align-items:center">
        <input type="checkbox" name="h_${h.id}" ${!soloModulo || h.modulo === soloModulo || h.id.startsWith(soloModulo) ? 'checked' : ''}> ${esc(h.nombre)}</label>`).join('')}
      <p class="dato">Rango de fechas (opcional, solo afecta a las hojas con fecha):</p>
      <div class="grid2"><label>Desde<input type="date" name="desde"></label><label>Hasta<input type="date" name="hasta"></label></div>`,
    botones: [{ texto: 'Cancelar', valor: 'cancelar' }, { texto: 'Generar Excel', valor: 'ok', clase: 'prim' }],
  });
  if (r.boton !== 'ok') return;
  const elegidas = hojas.filter(h => r.valores['h_' + h.id]);
  if (!elegidas.length) { aviso('No has elegido ninguna hoja'); return; }
  const rango = {
    desde: r.valores.desde ? new Date(r.valores.desde + 'T00:00:00') : null,
    hasta: r.valores.hasta ? new Date(r.valores.hasta + 'T23:59:59') : null,
  };

  const libro = XLSX.utils.book_new();
  for (const h of elegidas) {
    const filas = await h.filas(rango);
    const hoja = XLSX.utils.aoa_to_sheet([h.columnas.map(c => c.t), ...filas], { cellDates: true });
    // Formato de cada columna: fechas dd/mm/aaaa, números como números
    filas.forEach((fila, i) => h.columnas.forEach((c, j) => {
      const celda = hoja[XLSX.utils.encode_cell({ r: i + 1, c: j })];
      if (!celda) return;
      if (c.tipo === 'fecha') celda.z = 'dd/mm/yyyy';
      else if (c.tipo === 'fechahora') celda.z = 'dd/mm/yyyy hh:mm';
      else if (c.tipo === 'num') celda.z = c.dec === 0 ? '0' : '0.' + '0'.repeat(c.dec ?? 2);
      else if (c.tipo === 'entero') celda.z = '0';
    }));
    // Ancho de columnas ajustado al contenido
    hoja['!cols'] = h.columnas.map((c, j) => ({
      wch: Math.min(50, Math.max(c.t.length, ...filas.map(f => String(f[j] instanceof Date ? '00/00/0000 00:00' : f[j] ?? '').length)) + 2),
    }));
    if (hoja['!ref']) hoja['!autofilter'] = { ref: hoja['!ref'] };
    XLSX.utils.book_append_sheet(libro, hoja, h.nombre.slice(0, 31));
  }
  const datos = XLSX.write(libro, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([datos], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  if (await guardarArchivo(blob, `coto_${sello()}.xlsx`)) await db.fijarAjuste('ultimaCopia', Date.now());
}

/** Reúne la geometría de todos los módulos. */
function geometria(app) {
  return { type: 'FeatureCollection', features: app.modulos.flatMap(m => m.geojson?.() || []) };
}

export async function exportarGeoJSON(app) {
  const fc = geometria(app);
  if (!fc.features.length) { aviso('No hay geometría que exportar'); return; }
  const blob = new Blob([JSON.stringify(fc, null, 1)], { type: 'application/geo+json' });
  await guardarArchivo(blob, `coto_${sello()}.geojson`);
}

export async function exportarKML(app) {
  const fc = geometria(app);
  if (!fc.features.length) { aviso('No hay geometría que exportar'); return; }
  const coords = cs => cs.map(c => `${c[0]},${c[1]},0`).join(' ');
  const geom = g => {
    switch (g.type) {
      case 'Point': return `<Point><coordinates>${coords([g.coordinates])}</coordinates></Point>`;
      case 'LineString': return `<LineString><coordinates>${coords(g.coordinates)}</coordinates></LineString>`;
      case 'MultiLineString': return `<MultiGeometry>${g.coordinates.map(l => geom({ type: 'LineString', coordinates: l })).join('')}</MultiGeometry>`;
      case 'Polygon': return `<Polygon><outerBoundaryIs><LinearRing><coordinates>${coords(g.coordinates[0])}</coordinates></LinearRing></outerBoundaryIs></Polygon>`;
      default: return '';
    }
  };
  const marcas = fc.features.map(f => {
    const p = f.properties || {};
    const datos = Object.entries(p).map(([k, v]) => `<Data name="${esc(k)}"><value>${esc(v)}</value></Data>`).join('');
    return `<Placemark><name>${esc(p.nombre || p.id || p.tipo || '')}</name><ExtendedData>${datos}</ExtendedData>${geom(f.geometry)}</Placemark>`;
  }).join('\n');
  const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Coto</name>
${marcas}
</Document></kml>`;
  await guardarArchivo(new Blob([kml], { type: 'application/vnd.google-earth.kml+xml' }), `coto_${sello()}.kml`);
}

/**
 * Copia de seguridad completa (todo lo guardado en el móvil).
 * Lleva dentro la versión de la app y el esquema de los datos, para
 * que una copia vieja se pueda importar en una versión nueva.
 */
const extrasCopia = [];
/** Un módulo puede añadir información a la copia (solo informativa, no se importa). */
export function registrarExtraCopia(fn) { extrasCopia.push(fn); }

export async function copiaSeguridad() {
  const registros = (await db.exportarTodo()).filter(r => r.tipo !== 'respaldo');
  let extra = {};
  for (const fn of extrasCopia) { try { extra = { ...extra, ...fn() }; } catch (e) { console.warn(e); } }
  const copia = {
    app: 'gestion-coto',
    formato: 2,                                  // forma del propio archivo de copia
    versionApp: VERSION_APP,                     // versión de la app que la hizo
    esquema: ESQUEMA,                            // forma de los datos
    fecha: new Date().toISOString(),
    registros,
    ...extra,
  };
  const blob = new Blob([JSON.stringify(copia)], { type: 'application/json' });
  const ahora = new Date();
  const hora = `${String(ahora.getHours()).padStart(2, '0')}${String(ahora.getMinutes()).padStart(2, '0')}`;
  if (await guardarArchivo(blob, `coto_copia_${sello()}_${hora}.json`)) await db.fijarAjuste('ultimaCopia', Date.now());
}

export async function restaurarCopia() {
  const f = await elegirArchivo('.json,application/json');
  if (!f) return;
  let copia;
  try { copia = JSON.parse(await f.text()); } catch { aviso('El archivo no es una copia válida'); return; }
  if (copia?.app !== 'gestion-coto' || !Array.isArray(copia.registros)) { aviso('El archivo no es una copia de esta app'); return; }
  const ok = await confirmar(`Se BORRARÁ todo lo que hay ahora en el móvil y se cargará la copia del ${new Date(copia.fecha).toLocaleString('es-ES')} (${copia.registros.length} registros). ¿Seguir?`, 'Restaurar', 'Cancelar');
  if (!ok) return;
  if ((copia.esquema ?? 1) > ESQUEMA) { aviso('Esa copia es de una versión más nueva de la app', 4000); return; }
  await db.importarTodo(copia.registros);
  aviso('Copia restaurada');
  setTimeout(() => location.reload(), 800);
}
