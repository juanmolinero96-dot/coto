// ============================================================
//  mapa.js — crea el mapa con la ortofoto como fondo.
//
//  - Con internet se ve la ortofoto PNOA del IGN, en cualquier sitio.
//    Las fotos preparadas que lleve la app salen solo cuando internet no
//    contesta: en cada trozo se ve una o la otra, nunca las dos.
//  - Sobre la foto, los nombres y carreteras del IGN (capa que se apaga y enciende).
//  - Los mapas preparados funcionan sin cobertura. Hay uno por zona, en mapas/<zona>/, y la lista está
//    en mapas/mapas.json:
//      { "zonas": [ { "id", "nombre", "bounds", "capas": [ { "carpeta", "minzoom", "maxzoom", "bounds" } ],
//                     "relieve"?: { minzoom, maxzoom, … }, "lidar"?: { … } } ] }
// ============================================================

const CENTRO_POR_DEFECTO = [-4.6, 37.6];   // Andalucía, hasta que haya lindes
const PNOA = 'https://www.ign.es/wmts/pnoa-ma?service=WMTS&request=GetTile&version=1.0.0&format=image/jpeg' +
  '&layer=OI.OrthoimageCoverage&style=default&tilematrixset=GoogleMapsCompatible&TileMatrix={z}&TileRow={y}&TileCol={x}';

// Pueblos, carreteras y nombres sobre fondo transparente, hechos por el IGN para ponerlos encima de la ortofoto
const NOMBRES = 'https://www.ign.es/wmts/ign-base?service=WMTS&request=GetTile&version=1.0.0&format=image/png' +
  '&layer=IGNBaseOrto&style=default&tilematrixset=GoogleMapsCompatible&TileMatrix={z}&TileRow={y}&TileCol={x}';

/**
 * Brújula arriba a la derecha: la aguja roja apunta siempre al norte real
 * (gira con el mapa). Al tocarla, el mapa vuelve a quedar con el norte arriba.
 */
class Brujula {
  onAdd(map) {
    this.map = map;
    const el = document.createElement('div');
    el.className = 'maplibregl-ctrl brujula';
    el.innerHTML = `<button type="button" title="Poner el norte arriba" aria-label="Poner el norte arriba">
      <svg viewBox="0 0 48 48" width="40" height="40" aria-hidden="true">
        <g class="aguja">
          <text x="24" y="10" text-anchor="middle" font-size="11" font-weight="900" fill="#ff1744" font-family="system-ui,sans-serif">N</text>
          <polygon points="24,12 30,25 18,25" fill="#ff1744" stroke="#000" stroke-width="1"/>
          <polygon points="24,38 30,25 18,25" fill="#fff" stroke="#000" stroke-width="1"/>
        </g>
      </svg></button>`;
    this.aguja = el.querySelector('.aguja');
    el.querySelector('button').addEventListener('click', () => map.easeTo({ bearing: 0, duration: 400 }));
    this.girar = () => this.aguja.setAttribute('transform', `rotate(${-map.getBearing()} 24 24)`);
    map.on('rotate', this.girar);
    this.girar();
    this.el = el;
    return el;
  }
  onRemove() { this.map.off('rotate', this.girar); this.el.remove(); }
}

const ESPERA_FOTO = 6000;       // ms: si internet tarda más en dar la foto, se usa la preparada
const ESPERA_CORTA = 2000;      // ms: lo mismo donde hay foto preparada
const PAUSA_RED = 30000;        // ms sin volver a probar internet después de un fallo (para no esperar en cada trozo)

/**
 * Fotos del mapa («foto://z/x/y»): la de internet y, si no contesta, la preparada de la zona.
 * Devuelve { hayGuardadas, poner({ internet, guardada }) }, los dos interruptores de «Capas».
 */
function prepararFotos(raiz, zonas, recargar) {
  const ver = { internet: true, guardada: true };
  const capas = (zonas || []).flatMap(z => (z.capas || []).map(c => ({ ...c, ruta: `${raiz}mapas/${z.id}/${c.carpeta}/` })));
  let sinRedHasta = 0, lentoHasta = 0, pendiente = false, avisado = 0;      // pendiente: hay trozos que salieron sin red
  addEventListener('online', () => { sinRedHasta = lentoHasta = 0; if (pendiente) { pendiente = false; recargar(); } });
  const deInternet = async (z, x, y, corte, hayPreparada) => {
    let tarda = false;
    const c = new AbortController(), cortar = () => c.abort(), t = setTimeout(() => { tarda = true; cortar(); }, hayPreparada ? ESPERA_CORTA : ESPERA_FOTO);
    corte.signal.addEventListener('abort', cortar);
    try {
      const r = await fetch(PNOA.replace('{z}', z).replace('{x}', x).replace('{y}', y), { signal: c.signal });
      return r.ok ? await r.arrayBuffer() : null;
    } catch (e) {
      // Si solo va lento, se tira de la preparada donde la hay, pero el resto del mapa se sigue pidiendo
      if (!corte.signal.aborted) { if (tarda && hayPreparada) lentoHasta = Date.now() + PAUSA_RED; else sinRedHasta = Date.now() + PAUSA_RED; }
      return null;
    } finally { clearTimeout(t); corte.signal.removeEventListener('abort', cortar); }
  };
  maplibregl.addProtocol('foto', async ({ url }, corte) => {
    const [z, x, y] = url.slice(7).split('?')[0].split('/').map(Number);
    const n = 2 ** z, lon = v => v / n * 360 - 180, lat = v => Math.atan(Math.sinh(Math.PI * (1 - 2 * v / n))) * 180 / Math.PI;
    const preparadas = (ver.guardada ? capas : []).filter(({ minzoom, maxzoom, bounds: [o, s, e, no] }) => z >= minzoom && z <= maxzoom && lon(x + 1) >= o && lon(x) <= e && lat(y) >= s && lat(y + 1) <= no);
    const probar = () => navigator.onLine !== false && Date.now() > sinRedHasta && !(preparadas.length && Date.now() < lentoHasta);
    if (ver.internet && probar()) {
      const data = await deInternet(z, x, y, corte, preparadas.length > 0);
      if (data) {
        // Ha vuelto la cobertura: se cambian por las de internet los trozos que salieron con la preparada
        if (pendiente && Date.now() - avisado > 60000) { pendiente = false; avisado = Date.now(); setTimeout(recargar, 0); }
        return { data };
      }
      if (corte.signal.aborted) throw new DOMException('', 'AbortError');
    }
    if (ver.internet && !probar()) pendiente = true;
    for (const c of preparadas) {
      const r = await fetch(`${c.ruta}${z}/${x}/${y}.jpg`).catch(() => null);
      if (r?.ok) return { data: await r.arrayBuffer() };
    }
    throw new Error('Sin foto en este sitio');
  });
  return { hayGuardadas: capas.length > 0, poner(cambio) {
    if (Object.keys(cambio).every(k => ver[k] === cambio[k])) return;
    Object.assign(ver, cambio);
    recargar(ver.internet || ver.guardada);
  } };
}

export async function crearMapa(contenedor) {
  let meta = { zonas: [] };
  try { meta = await (await fetch('mapas/mapas.json')).json(); }
  catch { console.warn('No hay mapas preparados: solo se ve la ortofoto con internet.'); }

  // Las direcciones de las teselas deben ser completas (no relativas)
  const raiz = location.href.replace(/[^/]*([?#].*)?$/, '');
  let map = null;
  let vuelta = 0;                 // cambia la dirección para que el mapa no aproveche los trozos de antes
  const fotos = prepararFotos(raiz, meta.zonas, (visible = true) => {
    if (!map?.getSource('pnoa')) return;
    map.setLayoutProperty('orto-pnoa', 'visibility', visible ? 'visible' : 'none');
    map.getSource('pnoa').setTiles([`foto://{z}/{x}/{y}?${++vuelta}`]);
  });
  const sources = { pnoa: { type: 'raster', tileSize: 256, minzoom: 4, maxzoom: 19, tiles: ['foto://{z}/{x}/{y}'],
    attribution: 'Ortofoto PNOA © Instituto Geográfico Nacional (CC BY 4.0 scne.es)' } };
  const layers = [{ id: 'fondo', type: 'background', paint: { 'background-color': '#2b2b2b' } },
    { id: 'orto-pnoa', type: 'raster', source: 'pnoa', paint: { 'raster-fade-duration': 0 } }];
  // Relieve de cada zona, encima de las fotos. Empieza oculto: se enciende en «Capas» (modulos/relieve.js)
  const conRelieve = (meta.zonas || []).filter(z => z.relieve);
  for (const z of conRelieve) {
    // Para el sombreado se usan teselas con el relieve exagerado, igual en todas las zonas; la altitud real se lee de relieve/
    sources[`relieve-${z.id}`] = { type: 'raster-dem', encoding: 'terrarium', tileSize: 256,
      minzoom: z.relieve.minzoom, maxzoom: z.relieve.maxzoom, bounds: z.bounds, tiles: [`${raiz}mapas/${z.id}/sombra/{z}/{x}/{y}.png`],
      attribution: 'Relieve LiDAR PNOA © Instituto Geográfico Nacional (CC BY 4.0 scne.es)' };
    layers.push({ id: `relieve-sombra-${z.id}`, type: 'hillshade', source: `relieve-${z.id}`, minzoom: 13, layout: { visibility: 'none' },
      paint: { 'hillshade-exaggeration': 0.7, 'hillshade-illumination-anchor': 'map',
        'hillshade-shadow-color': '#000000', 'hillshade-highlight-color': '#ffffff', 'hillshade-accent-color': '#000000' } });
  }
  for (const z of conRelieve) {
    sources[`curvas-${z.id}`] = { type: 'geojson', data: `${raiz}mapas/${z.id}/curvas.geojson` };
    layers.push({ id: `curvas-linea-${z.id}`, type: 'line', source: `curvas-${z.id}`, minzoom: 13, layout: { visibility: 'none' },
      paint: { 'line-color': '#ffd54f', 'line-opacity': 0.85,
        // Cada 5 m, línea más gruesa (curva «maestra»)
        'line-width': ['interpolate', ['linear'], ['zoom'], 14, ['case', ['==', ['get', 'maestra'], 1], 1.2, 0.4],
          18, ['case', ['==', ['get', 'maestra'], 1], 2.4, 1]] } });
  }

  // Hay teselas hasta el nivel 17; más cerca se amplían
  sources.nombres = { type: 'raster', tileSize: 256, minzoom: 5, maxzoom: 17, tiles: [NOMBRES],
    attribution: 'Nombres y carreteras: IGN Base © Instituto Geográfico Nacional (CC BY 4.0 scne.es)' };
  layers.push({ id: 'nombres', type: 'raster', source: 'nombres', paint: { 'raster-fade-duration': 0 } });

  map = new maplibregl.Map({
    container: contenedor,
    style: { version: 8, sources, layers },
    center: CENTRO_POR_DEFECTO,
    zoom: 8,
    minZoom: 5,
    maxZoom: 21,
    // Girar: dos dedos en el móvil; en el ordenador, botón derecho o Ctrl + arrastrar.
    // Sin inclinación 3D (el mapa siempre plano).
    dragRotate: true,
    pitchWithRotate: false,
    maxPitch: 0,
    attributionControl: { compact: true },
  });
  map.touchZoomRotate.enableRotation();
  map.touchPitch.disable();
  map.addControl(new Brujula(), 'top-right');
  map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
  // Al encuadrar una linde se respeta el giro que haya (no se endereza el mapa)
  const encuadrar = map.fitBounds.bind(map);
  map.fitBounds = (caja, opciones = {}, datos) => encuadrar(caja, { bearing: map.getBearing(), ...opciones }, datos);
  // Basta con que esté listo el estilo: sin cobertura, las fotos de internet no deben frenar el arranque
  await new Promise(r => map.once('style.load', r));
  // La atribución empieza plegada (botón ⓘ) para no tapar el mapa
  map.getContainer().querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
  return { map, meta, fotos };
}
