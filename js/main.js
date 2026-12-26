// ============================================================
//  main.js — punto de arranque. Para añadir un módulo nuevo basta
//  con importarlo y registrarlo aquí, en el orden del menú.
// ============================================================
import { App } from './core/app.js';
import { aviso } from './core/util.js';
import { crearModuloLindes } from './modulos/lindes.js';
import { crearModuloHidrografia } from './modulos/hidrografia.js';
import { crearModuloCapasSigpac } from './modulos/capassigpac.js';
import { crearModuloAjustes } from './modulos/ajustes.js';

const app = new App();
app.registrarModulo(crearModuloHidrografia());   // no sale en el menú; va antes para quedar por debajo de las lindes
app.registrarModulo(crearModuloLindes());
app.registrarModulo(crearModuloCapasSigpac());   // no sale en el menú: son capas
app.registrarModulo(crearModuloAjustes());

// Pedir al móvil que no borre nunca los datos de la app aunque le falte espacio
try { navigator.storage?.persist?.().catch(() => {}); } catch { /* opcional */ }

app.iniciar().catch(e => {
  console.error(e);
  aviso('Error al arrancar: ' + e.message, 10000);
});
window.app = app;   // útil para depurar desde el ordenador

// Service worker: permite instalar la app y abrirla sin internet. Al publicar una versión
// nueva se instala sola y la app se recarga una vez. Los datos no se tocan.
if ('serviceWorker' in navigator && location.protocol === 'https:' && !['localhost', '127.0.0.1'].includes(location.hostname)) {
  const habiaVersion = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').catch(e => console.warn('Sin modo offline:', e));
  let recargando = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!habiaVersion || recargando) return;
    recargando = true;
    aviso('App actualizada. Recargando…', 2000);
    setTimeout(() => location.reload(), 1500);
  });
}
