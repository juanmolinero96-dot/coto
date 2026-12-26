// ============================================================
//  hidrografia.js — capa «Ríos, arroyos y balsas» (no sale en el menú).
//   Va dentro de la app (hidrografiadatos.js), así que se ve también sin cobertura.
// ============================================================
import { HIDROGRAFIA } from '../hidrografiadatos.js';

const AZUL = '#29b6ff', ZOOM_NOMBRES = 12.5;

export function crearModuloHidrografia() {
  let map, visible = true, etiquetas = [];
  const verEtiquetas = () => etiquetas.forEach(m => { m.getElement().style.display = visible && map.getZoom() >= ZOOM_NOMBRES ? '' : 'none'; });

  /** Un letrero por nombre, en mitad de su tramo más largo. */
  function rotular() {
    const mejor = new Map();
    for (const f of HIDROGRAFIA.features) {
      const n = f.properties.nombre;
      if (!n) continue;
      const largo = turf.length(f.geometry.type === 'Polygon' ? turf.polygonToLine(f) : f);
      if (!(mejor.get(n)?.largo >= largo)) mejor.set(n, { largo, f });
    }
    etiquetas = [...mejor].map(([n, { largo, f }]) => {
      const el = document.createElement('div');
      el.className = 'etiqueta agua'; el.textContent = n;
      const p = f.geometry.type === 'Polygon' ? turf.pointOnFeature(f) : turf.along(f, largo / 2);
      return new maplibregl.Marker({ element: el }).setLngLat(p.geometry.coordinates).addTo(map);
    });
  }

  function iniciar(app) {
    map = app.map;
    map.addSource('agua', { type: 'geojson', data: HIDROGRAFIA, attribution: 'Hidrografía © Instituto Geográfico Nacional (CC BY 4.0 scne.es)' });
    const cauce = siempre => ['all', ['==', ['get', 't'], 'cauce'], ['==', ['get', 'siempre'], siempre]];
    const ancho = (lejos, cerca) => ['interpolate', ['linear'], ['zoom'], 11, lejos, 17, cerca];
    app.capaMapa({ id: 'agua-balsas', type: 'fill', source: 'agua', filter: ['==', ['get', 't'], 'balsa'], paint: { 'fill-color': AZUL, 'fill-opacity': 0.55 } });
    app.capaMapa({ id: 'agua-orilla', type: 'line', source: 'agua', filter: ['==', ['get', 't'], 'balsa'], paint: { 'line-color': AZUL, 'line-width': 2 } });
    app.capaMapa({ id: 'agua-siempre', type: 'line', source: 'agua', filter: cauce(true), layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': AZUL, 'line-width': ancho(2, 5) } });
    app.capaMapa({ id: 'agua-temporada', type: 'line', source: 'agua', filter: cauce(false), paint: { 'line-color': AZUL, 'line-width': ancho(1.3, 3.5), 'line-dasharray': [3, 2] } });
    app.capaMapa({ id: 'agua-presas', type: 'line', source: 'agua', filter: ['==', ['get', 't'], 'presa'], minzoom: 14, paint: { 'line-color': '#ffffff', 'line-width': 3 } });
    rotular();
    app.registrarCapa({ id: 'agua', nombre: 'Ríos, arroyos y balsas', leyenda: 'Línea seguida: lleva agua todo el año. A rayas: solo en temporada de lluvias.',
      capasMapa: [{ id: 'agua-balsas', prop: 'fill-opacity', base: 0.55 }, ...['agua-orilla', 'agua-siempre', 'agua-temporada', 'agua-presas'].map(id => ({ id, prop: 'line-opacity' }))],
      alCambiar: v => { visible = v; verEtiquetas(); } });
    map.on('zoomend', verEtiquetas);
  }
  return { id: 'hidrografia', oculto: true, iniciar };
}
