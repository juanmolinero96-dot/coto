// ============================================================
//  gps.js — posición GPS del móvil.
//   - Dibuja mi posición (punto azul + círculo de precisión).
//   - Guarda "Mi recorrido" de esta sesión.
//   - Avisa a los módulos de cada posición nueva (gps.on(fn)).
// ============================================================
import { $, num } from './util.js';
import { distanciaM } from './geo.js';

const vacio = () => ({ type: 'FeatureCollection', features: [] });

export class GPS {
  constructor(map) {
    this.map = map;
    this.oyentes = new Set();
    this.ultima = null;      // { lon, lat, precision, rumbo, velocidad, t }
    this.recorrido = [];     // [[lon,lat]…]
    this.siguiendo = false;  // el mapa se mueve conmigo
  }

  iniciar() {
    const map = this.map;
    map.addSource('gps', { type: 'geojson', data: vacio() });
    map.addSource('recorrido', { type: 'geojson', data: vacio() });
    map.addLayer({ id: 'recorrido-linea', type: 'line', source: 'recorrido',
      paint: { 'line-color': '#ff40ff', 'line-width': 3, 'line-opacity': 0.9 } });
    map.addLayer({ id: 'gps-precision', type: 'fill', source: 'gps', filter: ['==', '$type', 'Polygon'],
      paint: { 'fill-color': '#2196f3', 'fill-opacity': 0.18 } });
    map.addLayer({ id: 'gps-punto', type: 'circle', source: 'gps', filter: ['==', '$type', 'Point'],
      paint: { 'circle-radius': 9, 'circle-color': '#2196f3', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } });

    // Si muevo el mapa con el dedo, deja de seguirme
    map.on('dragstart', () => this.seguir(false));

    if (!('geolocation' in navigator)) { this.estado('GPS: no disponible'); return; }
    navigator.geolocation.watchPosition(
      p => { if (!this.simulado) this.nuevaPosicion(p); },   // simulado: tractor de mentira, solo al probar en el ordenador
      e => this.estado(e.code === 1 ? 'GPS: sin permiso' : 'GPS: sin señal'),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    );
  }

  estado(texto) { $('#infoGps').textContent = texto; }

  nuevaPosicion(p) {
    const c = p.coords;
    const pos = { lon: c.longitude, lat: c.latitude, precision: c.accuracy, rumbo: c.heading, velocidad: c.speed, t: p.timestamp };
    this.ultima = pos;
    this.estado(`GPS ±${num(pos.precision, 0)} m`);

    const punto = [pos.lon, pos.lat];
    const circulo = turf.circle(punto, Math.max(pos.precision, 1) / 1000, { steps: 48, units: 'kilometers' });
    this.map.getSource('gps').setData({ type: 'FeatureCollection', features: [circulo, turf.point(punto)] });

    // Recorrido: solo puntos fiables y separados al menos 2 m
    const ult = this.recorrido[this.recorrido.length - 1];
    if (pos.precision <= 25 && (!ult || distanciaM(ult, punto) >= 2)) {
      this.recorrido.push(punto);
      if (this.recorrido.length > 50000) this.recorrido.shift();
      if (this.recorrido.length >= 2) this.map.getSource('recorrido').setData(turf.lineString(this.recorrido));
    }

    if (this.siguiendo) this.map.easeTo({ center: punto, duration: 500 });
    for (const fn of this.oyentes) fn(pos);
  }

  /** Suscribirse a las posiciones. Devuelve una función para darse de baja. */
  on(fn) { this.oyentes.add(fn); return () => this.oyentes.delete(fn); }

  seguir(si) {
    this.siguiendo = si;
    $('#btnCentrar').classList.toggle('siguiendo', si);
    if (si && this.ultima) this.map.easeTo({ center: [this.ultima.lon, this.ultima.lat], zoom: Math.max(this.map.getZoom(), 17) });
  }

  borrarRecorrido() {
    this.recorrido = [];
    this.map.getSource('recorrido').setData(vacio());
  }
}
