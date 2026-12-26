// ============================================================
//  capassigpac.js — capas del SIGPAC sobre el mapa (no sale en el menú).
//   Capas › SIGPAC: parcelas y recintos. Empiezan apagadas.
//   Con alguna encendida, al tocar el mapa dice qué hay en ese sitio.
//   Los colores son los del visor del SIGPAC.
// ============================================================
import { aviso, esc, num } from '../core/util.js';
import { caja } from '../core/geo.js';
import { NIVEL, cuadros, dibujos, juntar, nombreUso } from '../core/visorsigpac.js';

const vacio = () => ({ type: 'FeatureCollection', features: [] });
/** Capas del menú. cs: capas del SIGPAC que la forman; color y grosor de la línea. */
const CAPAS = [
  { id: 'sigpac-parcelas', nombre: 'Parcelas', cs: ['parcela'], color: '#ff0000', grosor: 2.5 },
  { id: 'sigpac-recintos', nombre: 'Recintos', cs: ['recinto'], color: '#ff00ff', grosor: 1.5 },
];

export function crearModuloCapasSigpac() {
  let app, map, popup = null, avisado = 0;
  const turnos = {}, puesto = {};     // por capa del menú: la última petición, y los cuadros que se ven
  const fijas = new Set();            // capas que otra pantalla ha encendido mientras está abierta
  const visible = c => app.capas.find(x => x.id === c.id)?.visible || fijas.has(c.id);
  const desde = c => NIVEL[c.cs[0]];  // de más lejos serían demasiados cuadros

  async function poner(c) {
    const turno = turnos[c.id] = (turnos[c.id] || 0) + 1;
    if (!visible(c) || map.getZoom() < desde(c)) return;
    const b = map.getBounds(), pedidos = c.cs.flatMap(k => cuadros(k, [[b.getWest(), b.getSouth()], [b.getEast(), b.getNorth()]]).map(q => [k, q]));
    if (puesto[c.id] === String(pedidos)) return;
    const listas = pedidos.map(() => []);
    let fallos = 0, ultimo = 0;
    const pintar = () => { if (turnos[c.id] === turno) map.getSource(c.id).setData({ type: 'FeatureCollection', features: juntar(listas) }); };
    await Promise.all(pedidos.map(async ([k, q], i) => {
      try { listas[i] = await dibujos(k, q); } catch (e) { console.warn(e); fallos++; }
      if (Date.now() - ultimo > 400) { ultimo = Date.now(); if (listas.some(l => l.length)) pintar(); }     // van saliendo según llegan
    }));
    if (turnos[c.id] !== turno) return;
    pintar();
    puesto[c.id] = fallos ? null : String(pedidos);
    if (fallos && Date.now() - avisado > 60000) {
      avisado = Date.now();
      aviso(navigator.onLine === false ? 'Sin internet: del SIGPAC solo se ve lo que ya está guardado' : 'El SIGPAC no contesta bien: puede faltar algo en sus capas', 5000);
    }
  }
  const ponerTodas = () => CAPAS.forEach(poner);

  /** Lo que hay en el punto tocado, con las capas encendidas. */
  function mostrar(e) {
    const { x, y } = e.point, ids = CAPAS.filter(visible).flatMap(c => [`${c.id}-fondo`, `${c.id}-linea`, `${c.id}-punto`]).filter(id => map.getLayer(id));
    const fs = map.queryRenderedFeatures([[x - 4, y - 4], [x + 4, y + 4]], { layers: ids });
    const justo = new Set(map.queryRenderedFeatures([x, y], { layers: ids.filter(id => id.endsWith('-fondo')) }).map(f => f.layer.id + f.id));
    const lineas = [];
    for (const c of CAPAS) {
      const mios = fs.filter(f => f.source === c.id), f = mios.find(m => justo.has(m.layer.id + m.id));
      if (!f) continue;
      const p = f.properties;
      lineas.push(`<div>Pol. <b>${esc(p.poligono)}</b> · parc. <b>${esc(p.parcela)}</b>${p.recinto ? ` · recinto <b>${esc(p.recinto)}</b>: ${esc(nombreUso(p.uso_sigpac))}` : ''} · ${num(p.dn_surface / 1e4)} ha</div>`);
    }
    if (!lineas.length) return false;
    popup?.remove();
    popup = new maplibregl.Popup({ closeButton: true, className: 'popup-mapa' }).setLngLat(e.lngLat).setHTML(`${lineas.join('')}<div class="dato">SIGPAC</div>`).addTo(map);
    return true;
  }

  return {
    id: 'capassigpac', nombre: 'SIGPAC', icono: '🗺️', oculto: true,
    async iniciar(a) {
      app = a; map = a.map;
      const debajo = map.getStyle().layers.find(l => l.source === 'lindes')?.id;      // debajo de las lindes
      for (const c of CAPAS) {
        const min = desde(c), oculta = { visibility: 'none' };
        map.addSource(c.id, { type: 'geojson', data: vacio(), attribution: 'SIGPAC © FEGA (CC BY 4.0)' });
        // El fondo también sirve para saber qué se ha tocado: por eso está aunque no se vea
        map.addLayer({ id: `${c.id}-fondo`, type: 'fill', source: c.id, minzoom: min, filter: ['==', '$type', 'Polygon'], layout: oculta, paint: { 'fill-color': c.color, 'fill-opacity': 0, 'fill-antialias': false } }, debajo);
        map.addLayer({ id: `${c.id}-linea`, type: 'line', source: c.id, minzoom: min, filter: ['!=', '$type', 'Point'], layout: oculta, paint: { 'line-color': c.color, 'line-width': c.grosor } }, debajo);
        map.addLayer({ id: `${c.id}-punto`, type: 'circle', source: c.id, minzoom: min, filter: ['==', '$type', 'Point'], layout: oculta, paint: { 'circle-color': c.color, 'circle-radius': 6, 'circle-stroke-color': '#000', 'circle-stroke-width': 1 } }, debajo);
        app.registrarCapa({ id: c.id, grupo: 'SIGPAC', nombre: c.nombre, visible: false, opacidad: 1, leyenda: c.leyenda || '',
          capasMapa: [{ id: `${c.id}-fondo`, prop: 'fill-opacity', base: c.relleno || 0 }, { id: `${c.id}-linea`, prop: 'line-opacity', base: 1 }, { id: `${c.id}-punto`, prop: 'circle-opacity', base: 1 }],
          alCambiar: v => {
            if (!v) { popup?.remove(); return; }
            if (map.getZoom() < min) aviso(`«${c.nombre}» se ve al acercar más el mapa`, 3500);
            poner(c);
          } });
      }
      let t = 0;
      map.on('moveend', () => { clearTimeout(t); t = setTimeout(ponerTodas, 250); });
      addEventListener('online', ponerTodas);
      const anterior = app.clickLibre;
      app.clickLibre = e => anterior?.(e) || (CAPAS.some(visible) && mostrar(e));      // primero, lo que haya puesto otro módulo
      app.servicios.sigpac = {
        /** Enciende una capa mientras dura una pantalla. Devuelve la función que la deja como estaba. */
        ensenar: id => {
          const c = CAPAS.find(x => x.id === id), ver = v => { for (const p of ['fondo', 'linea', 'punto']) map.setLayoutProperty(`${id}-${p}`, 'visibility', v ? 'visible' : 'none'); };
          fijas.add(id); ver(true); poner(c);
          return () => { fijas.delete(id); ver(visible(c)); };
        },
        /** Lo que hay que guardar para ver el SIGPAC del coto sin internet: [función que lo baja…]. */
        paraGuardar: () => {
          const v = new Map();
          for (const f of app.servicios.lindes.lista()) if (f.coords?.length >= 3) for (const c of CAPAS) for (const k of c.cs) for (const q of cuadros(k, caja(f.coords))) v.set(`${k}/${q}`, () => dibujos(k, q));
          return [...v.values()];
        },
      };
    },
  };
}
