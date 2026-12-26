// ============================================================
//  Módulo: Ajustes — exportar, copia de seguridad y restaurarla.
// ============================================================
import { db } from '../core/db.js';
import { VERSION_APP } from '../core/version.js';
import { mapasGuardados } from '../core/sinred.js';
import { exportarExcel, exportarGeoJSON, exportarKML, copiaSeguridad, restaurarCopia } from '../core/exportar.js';

export function crearModuloAjustes() {
  let app;
  async function abrir() {
    const ultima = await db.ajuste('ultimaCopia', 0);
    const mapa = await mapasGuardados(app.meta);
    app.mostrarPanel('Ajustes', `
      <p class="ayuda">Los datos están guardados <b>solo en este aparato</b>. Haz una copia de vez en cuando y guárdala fuera.</p>
      <div class="dato">Última copia: <b>${ultima ? new Date(ultima).toLocaleString('es-ES') : 'nunca'}</b></div>
      <div class="dato">Mapa sin cobertura: <b>${!mapa ? 'no disponible aquí' : mapa.faltan.length ? `${mapa.tanto} % guardado (se completa solo con internet)` : 'guardado'}</b></div>
      <div class="botones"><button class="ok" data-acc="copia">Hacer copia completa</button>
        <button data-acc="restaurar">Restaurar una copia</button></div>
      <h3>Exportar</h3>
      <div class="botones"><button data-acc="excel">Excel</button><button data-acc="kml">KML (Google Earth)</button><button data-acc="geojson">GeoJSON (QGIS)</button></div>
      <p class="dato">Versión ${VERSION_APP}</p>`, {
      copia: async () => { await copiaSeguridad(); abrir(); },
      restaurar: () => restaurarCopia(),
      excel: () => exportarExcel(app),
      kml: () => exportarKML(app),
      geojson: () => exportarGeoJSON(app),
    });
  }
  return { id: 'ajustes', nombre: 'Ajustes', icono: '⚙', iniciar: a => { app = a; }, abrir };
}
