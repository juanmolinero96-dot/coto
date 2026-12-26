// ============================================================
//  db.js — almacenamiento local en el móvil (IndexedDB).
//
//  Todos los datos se guardan en un único almacén "items".
//  Cada registro lleva un "tipo" (linde…),
//  así cualquier módulo nuevo puede guardar sus datos sin
//  tener que cambiar la base de datos.
//
//  Para la sincronización con el servidor (opcional), cada
//  registro lleva además:
//   _campos : fecha (ms) de la última modificación de cada campo
//             (y de cada subcampo de los objetos, p. ej. cada calle)
//   _pend   : 1 = cambiado en este aparato y pendiente de subir
//   _borrado: fecha de borrado (los borrados se guardan como marca
//             para poder avisar a los demás aparatos; la app no los ve)
//  Sin servidor configurado, todo funciona exactamente igual que antes.
// ============================================================
import { uid } from './util.js';

// Base de datos propia: no comparte nada con «App olivar» ni con las demás apps
const NOMBRE = 'gestion-coto';
const VERSION = 1;
let conexion;

function abrir() {
  if (conexion) return conexion;
  conexion = new Promise((resolve, reject) => {
    const req = indexedDB.open(NOMBRE, VERSION);
    req.onupgradeneeded = () => {
      const bd = req.result;
      if (!bd.objectStoreNames.contains('items')) {
        const s = bd.createObjectStore('items', { keyPath: 'id' });
        s.createIndex('tipo', 'tipo');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return conexion;
}

async function operar(modo, fn) {
  const bd = await abrir();
  return new Promise((resolve, reject) => {
    const tx = bd.transaction('items', modo);
    const res = fn(tx.objectStore('items'));
    // Si la operación fue una petición (get, getAll…) se devuelve su resultado,
    // aunque sea "undefined" (registro que no existe).
    tx.oncomplete = () => resolve(res instanceof IDBRequest ? res.result : res);
    tx.onerror = () => reject(tx.error);
  });
}

// ---------- Fechas por campo (para fusionar "gana lo más reciente, campo a campo") ----------
export const META = new Set(['id', 'tipo', 'creado', 'actualizado', '_campos', '_pend', '_borrado', '_rev', '_disp']);
const esObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Rutas de campos: 'campo' o 'campo.subcampo' si el campo es un objeto (igual que el servidor). */
export function rutas(...recs) {
  const res = new Set();
  for (const r of recs) {
    if (!r) continue;
    for (const [k, v] of Object.entries(r)) {
      if (META.has(k)) continue;
      if (esObj(v)) {
        const subs = Object.keys(v);
        if (subs.length) subs.forEach(s => res.add(`${k}.${s}`)); else res.add(k);
      } else res.add(k);
    }
  }
  for (const p of [...res]) if (!p.includes('.') && [...res].some(q => q.startsWith(p + '.'))) res.delete(p);
  return res;
}

export function leerRuta(rec, ruta) {
  const i = ruta.indexOf('.');
  if (i < 0) return rec?.[ruta];
  const v = rec?.[ruta.slice(0, i)];
  return esObj(v) ? v[ruta.slice(i + 1)] : undefined;
}

/** Texto de un valor con las claves ordenadas: dos objetos iguales dan el mismo texto aunque sus campos vengan en otro orden. */
export function estable(v) {
  if (Array.isArray(v)) return '[' + v.map(estable).join(',') + ']';
  if (esObj(v)) return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + estable(v[k])).join(',') + '}';
  return JSON.stringify(v) ?? 'undefined';
}
export const mismo = (a, b) => estable(a) === estable(b);

/** Completa las fechas de los campos que no tengan (registros antiguos). */
export function completarCampos(rec, fecha) {
  if (!rec) return rec;
  rec._campos ??= {};
  for (const r of rutas(rec)) if (rec._campos[r] == null && rec._campos[r.split('.')[0]] == null) rec._campos[r] = fecha;
  return rec;
}

/** Pone la fecha "ahora" en los campos que han cambiado respecto a la versión guardada. */
function marcarCambios(viejo, nuevo, ahora) {
  if (viejo) completarCampos(viejo, viejo.actualizado || ahora);
  const campos = { ...(viejo?._campos || {}), ...(nuevo._campos || {}) };
  for (const r of rutas(viejo, nuevo)) {
    if (!viejo || !mismo(leerRuta(viejo, r), leerRuta(nuevo, r))) campos[r] = ahora;
  }
  nuevo._campos = campos;
}

export const db = {
  /** Guarda (crea o actualiza) un registro de un tipo. Devuelve el registro. */
  async guardar(tipo, obj) {
    const ahora = Date.now();
    obj.tipo = tipo;
    obj.id ??= uid();
    obj.creado ??= ahora;
    const viejo = await operar('readonly', s => s.get(obj.id));
    marcarCambios(viejo && !viejo._borrado ? viejo : null, obj, ahora);
    delete obj._borrado;
    obj.actualizado = ahora;
    obj._pend = 1;
    await operar('readwrite', s => s.put(obj));
    return obj;
  },
  /** Guarda varios registros [{ tipo, obj }] de una vez: o se guardan todos o ninguno. */
  async guardarVarios(lista) {
    const ahora = Date.now();
    await operar('readwrite', s => {
      for (const { tipo, obj } of lista) {
        obj.tipo = tipo;
        obj.id ??= uid();
        obj.creado ??= ahora;
        const pet = s.get(obj.id);
        pet.onsuccess = () => {
          const viejo = pet.result;
          marcarCambios(viejo && !viejo._borrado ? viejo : null, obj, ahora);
          delete obj._borrado;
          obj.actualizado = ahora;
          obj._pend = 1;
          s.put(obj);
        };
      }
    });
  },
  /** Borra varios registros de una vez (igual que borrar): o todos o ninguno. */
  async borrarVarios(ids) {
    const ahora = Date.now();
    await operar('readwrite', s => {
      for (const id of ids) {
        const pet = s.get(id);
        pet.onsuccess = () => {
          const viejo = pet.result;
          if (!viejo || viejo._borrado) return;
          completarCampos(viejo, viejo.actualizado || ahora);
          s.put({ ...viejo, _borrado: ahora, actualizado: ahora, _pend: 1 });
        };
      }
    });
  },
  /** Borra un registro: queda una marca de borrado (invisible para la app) para avisar a otros aparatos. */
  async borrar(id) {
    const viejo = await operar('readonly', s => s.get(id));
    if (!viejo || viejo._borrado) return;
    const ahora = Date.now();
    completarCampos(viejo, viejo.actualizado || ahora);
    await operar('readwrite', s => s.put({ ...viejo, _borrado: ahora, actualizado: ahora, _pend: 1 }));
  },
  async obtener(id) {
    const r = await operar('readonly', s => s.get(id));
    return r && !r._borrado ? r : undefined;
  },
  /** Todos los registros de un tipo (sin los borrados). */
  async todos(tipo) {
    return ((await operar('readonly', s => s.index('tipo').getAll(tipo))) || []).filter(r => !r._borrado);
  },
  /** Todo lo visible (para la copia de seguridad). */
  async exportarTodo() {
    return ((await operar('readonly', s => s.getAll())) || []).filter(r => !r._borrado && !String(r.tipo).startsWith('_'));
  },
  /** Restaura una copia: borra lo que hay y mete lo de la copia. */
  async importarTodo(registros) {
    await operar('readwrite', s => {
      s.clear();
      for (const r of registros) if (r && r.id && r.tipo) s.put(r);
    });
  },
  /** Ajustes sencillos (clave → valor) guardados con el resto de datos. */
  async ajuste(clave, def) {
    const r = await this.obtener('ajuste:' + clave);
    return r ? r.valor : def;
  },
  async fijarAjuste(clave, valor) {
    await this.guardar('ajuste', { id: 'ajuste:' + clave, valor });
  },

  // ---------- Solo para la sincronización ----------
  /** Todo, incluidas las marcas de borrado. */
  async todoCrudo() { return (await operar('readonly', s => s.getAll())) || []; },
  async obtenerCrudo(id) { return operar('readonly', s => s.get(id)); },
  /** Guarda tal cual, sin tocar fechas ni marcas (lo que llega del servidor). */
  async guardarCrudo(lista) {
    await operar('readwrite', s => { for (const r of [].concat(lista)) s.put(r); });
  },
  async borrarCrudo(ids) {
    await operar('readwrite', s => { for (const id of [].concat(ids)) s.delete(id); });
  },
};
