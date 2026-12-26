// ============================================================
//  util.js — pequeñas utilidades compartidas por toda la app:
//  avisos, diálogos, formateo de números/fechas y guardar archivos.
// ============================================================

export const $ = (sel, el = document) => el.querySelector(sel);

/** Identificador único para cada registro. */
export function uid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return Date.now().toString(36) + Math.random().toString(36).slice(2);
}

/** Escapa texto para meterlo en HTML sin riesgos. */
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Número con formato español (coma decimal). */
export function num(n, dec = 2) {
  if (n == null || isNaN(n)) return '—';
  return Number(n).toLocaleString('es-ES', { minimumFractionDigits: dec, maximumFractionDigits: dec });
}

/** Lee un número escrito con coma o punto. */
export function leerNum(texto, def = 0) {
  const v = parseFloat(String(texto ?? '').replace(',', '.'));
  return isNaN(v) ? def : v;
}

/** Fecha a dd/mm/aaaa. */
export function fecha(d) {
  d = new Date(d);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

/** Fecha a aaaa-mm-dd (formato de los campos de fecha del navegador). */
export function fechaISO(d = new Date()) {
  d = new Date(d);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

let temporizadorAviso;
/** Mensaje breve arriba de la pantalla. */
export function aviso(texto, ms = 2500) {
  const el = $('#aviso');
  el.textContent = texto;
  el.classList.remove('oculto');
  clearTimeout(temporizadorAviso);
  temporizadorAviso = setTimeout(() => el.classList.add('oculto'), ms);
}

/**
 * Muestra un diálogo con contenido HTML y botones.
 * Devuelve una promesa con { boton, valores } donde valores son los campos del formulario.
 */
/** Cuántas ventanas de pregunta se han abierto (el botón «← Atrás» no repite pantallas a las que se llegó preguntando algo). */
export const contadorDialogos = { n: 0 };
export function dialogo({ titulo, cuerpo = '', botones = [{ texto: 'Aceptar', valor: 'ok', clase: 'prim' }], alAbrir }) {
  contadorDialogos.n++;
  const dlg = $('#dialogo');
  dlg.innerHTML = `<form method="dialog">
      <h2>${esc(titulo)}</h2>
      <div class="dlg-cuerpo">${cuerpo}</div>
      <div class="botones">${botones.map(b =>
        `<button value="${esc(b.valor)}" class="${b.clase || ''}">${esc(b.texto)}</button>`).join('')}</div>
    </form>`;
  return new Promise(resolve => {
    const form = dlg.querySelector('form');
    let terminado = false;
    // Se resuelve al pulsar un botón (sin depender del evento "close",
    // que algunos navegadores no envían de forma fiable)
    const alCancelar = () => terminar('cancelar');
    // Un aviso de cierre puede llegar tarde, de un diálogo anterior: si el
    // diálogo sigue abierto, ese aviso no es para este y se ignora.
    const alCerrar = () => { if (!dlg.open) terminar('cancelar'); };
    const terminar = boton => {
      if (terminado) return;
      terminado = true;
      dlg.removeEventListener('cancel', alCancelar);
      dlg.removeEventListener('close', alCerrar);
      const valores = {};
      form.querySelectorAll('input, select').forEach(i => {
        if (!i.name) return;
        valores[i.name] = i.type === 'checkbox' ? i.checked : i.value;
      });
      if (dlg.open) dlg.close();
      resolve({ boton, valores });
    };
    form.addEventListener('submit', e => e.preventDefault()); // Intro en un campo no cierra solo
    form.addEventListener('click', e => {
      const b = e.target.closest('button[value]');
      if (b) { e.preventDefault(); terminar(b.value); }
    });
    dlg.addEventListener('cancel', alCancelar);  // botón atrás / Esc
    dlg.addEventListener('close', alCerrar);
    dlg.showModal();
    if (alAbrir) alAbrir(dlg);
  });
}

/** Pregunta sí/no. */
export async function confirmar(texto, si = 'Sí', no = 'No') {
  const r = await dialogo({
    titulo: 'Confirmar', cuerpo: `<p>${esc(texto)}</p>`,
    botones: [{ texto: no, valor: 'no' }, { texto: si, valor: 'si', clase: 'peligro' }],
  });
  return r.boton === 'si';
}

/**
 * Guarda un archivo generado en el móvil: deja elegir entre descargarlo
 * o compartirlo con el menú de compartir del teléfono (WhatsApp, correo, Drive…).
 */
export async function guardarArchivo(blob, nombre) {
  const archivo = new File([blob], nombre, { type: blob.type });
  const sePuedeCompartir = navigator.canShare && navigator.canShare({ files: [archivo] });
  let opcion = 'descargar';
  if (sePuedeCompartir) {
    const r = await dialogo({
      titulo: 'Archivo listo',
      cuerpo: `<p>${esc(nombre)}</p>`,
      botones: [{ texto: 'Descargar', valor: 'descargar', clase: 'prim' }, { texto: 'Compartir', valor: 'compartir', clase: 'ok' }],
    });
    opcion = r.boton;
    if (opcion === 'cancelar') return false;
  }
  if (opcion === 'compartir') {
    try { await navigator.share({ files: [archivo], title: nombre }); return true; }
    catch (e) { if (e.name === 'AbortError') return false; }
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: nombre });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return true;
}

/** Lee un archivo que elija el usuario (para restaurar copias). */
export function elegirArchivo(accept) {
  return new Promise(resolve => {
    const i = Object.assign(document.createElement('input'), { type: 'file', accept });
    i.onchange = () => resolve(i.files[0] || null);
    i.click();
  });
}

/** Lectura y escritura de preferencias pequeñas del navegador, sin romper si no hay almacenamiento. */
export const prefs = {
  leer(clave, def) {
    try { const v = localStorage.getItem('coto:' + clave); return v == null ? def : JSON.parse(v); }
    catch { return def; }
  },
  guardar(clave, valor) {
    try { localStorage.setItem('coto:' + clave, JSON.stringify(valor)); } catch { /* sin almacenamiento */ }
  },
};
