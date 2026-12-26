// ============================================================
//  Módulo: Lindes del coto.
//   linde: { id, nombre, coords: [[lon,lat]…], retocada?, parcelas?: [{ ref, provincia, municipio, agregado, zona,
//            poligono, parcela, usos, contornos, ha }] }
//   Dentro, cada parcela es una zona con su nombre (ver core/zonas.js): se pueden juntar, separar y dibujar otras.
//   Se agregan tocando parcelas del SIGPAC (o por polígono y parcela), o dibujándolas.
//   Lo elegido se va guardando en el ajuste «borrador»: se puede cerrar la app a medias.
// ============================================================
import { db } from '../core/db.js';
import { esc, num, aviso, dialogo, confirmar, prefs } from '../core/util.js';
import { areaHa, anillo, caja, centro, dentroDe, distanciaM, insertarVertice, aligerar } from '../core/geo.js';
import { parcelaEnPunto, parcelaPorNumero, esPublica, terrenoEn, provincias, municipios } from '../core/visorsigpac.js';
import { juntarParcelas } from '../core/juntar.js';
import { haDe, juntarZonas, zonaEn, ponerAlDia } from '../core/zonas.js';
import { LINDES, CORRECCION } from '../datosiniciales.js';
import { exportarExcel, copiaSeguridad } from '../core/exportar.js';

const ELEGIR = 'Elegir parcelas', BUSCAR = 'Polígono y parcela', JUNTAR = 'Así queda la linde', RETOCAR = 'Retocar la linde';
const ZONAS = 'Parcelas y zonas', UNIR = 'Juntar parcelas';
const ZOOM_NOMBRES = 13;         // desde aquí se ven los nombres de las zonas; de más lejos, el del coto
const LADO_MAS = 60;            // píxeles: en los lados más cortos no se pone el «+»
const MAX_PUNTOS = 150;         // puntos arrastrables que se ponen a la vez
const MAX_NUMEROS = 200;        // parcelas que se piden de una vez
const vacio = () => ({ type: 'FeatureCollection', features: [] });
const poligono = (coords, properties = {}) => ({ type: 'Feature', properties, geometry: { type: 'Polygon', coordinates: [anillo(coords)] } });
const perimetro = c => c.reduce((s, p, k) => s + distanciaM(p, c[(k + 1) % c.length]), 0);
const cuantas = n => (n === 1 ? '1 parcela' : `${n} parcelas`);

/** «12, 15-18» → [12, 15, 16, 17, 18], o null si no se entiende. */
export function leerNumeros(texto) {
  const v = new Set();
  for (const t of String(texto).replace(/\s*[-–]\s*/g, '-').split(/[\s,;]+/).filter(Boolean)) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(t);
    if (!m || Number(m[2] ?? m[1]) < Number(m[1]) || Number(m[2] ?? m[1]) - Number(m[1]) > MAX_NUMEROS) return null;
    for (let k = Number(m[1]); k <= Number(m[2] ?? m[1]); k++) v.add(k);
  }
  return v.size ? [...v] : null;
}

export function crearModuloLindes() {
  let app, map, lindes = [], zonas = [], sel = null, zonaSel = null, marcadas = new Set(), etiquetas = [], verCoto = true, verZonas = true;
  let elegidas = [], editando = null;                 // parcelas elegidas y la linde a la que pertenecen (null = nueva)
  let soltarCapa = null, quitarGps = null, edicion = null, turno = 0;

  async function iniciar(a) {
    app = a; map = a.map;
    // Solo en un aparato sin estrenar: si ya hubo lindes (aunque se borraran) o hay parcelas a medias, no se toca nada
    if (!(await db.todoCrudo()).some(r => r.tipo === 'linde' || r.id === 'ajuste:borrador')) await db.guardarVarios(LINDES.map(obj => ({ tipo: 'linde', obj: { ...obj } })));
    await corregir();
    lindes = await db.todos('linde');
    zonas = await db.todos('zona');
    await alDia();
    for (const s of ['lindes', 'zonas', 'dibujo']) map.addSource(s, { type: 'geojson', data: vacio() });
    app.capaMapa({ id: 'lindes-relleno', type: 'fill', source: 'lindes', paint: { 'fill-color': '#ffd400', 'fill-opacity': 0.08 } });
    app.capaMapa({ id: 'lindes-borde', type: 'line', source: 'lindes', paint: { 'line-color': ['case', ['get', 'sel'], '#00e5ff', '#ffd400'], 'line-width': 4 } });
    app.capaMapa({ id: 'zonas-relleno', type: 'fill', source: 'zonas', paint: { 'fill-color': ['case', ['get', 'sel'], '#00e5ff', '#ffffff'], 'fill-opacity': ['case', ['get', 'sel'], 0.35, 0.04] } });
    app.capaMapa({ id: 'zonas-borde', type: 'line', source: 'zonas', paint: { 'line-color': ['case', ['get', 'sel'], '#00e5ff', '#ffffff'], 'line-width': ['case', ['get', 'sel'], 3, 1.5] } });
    map.moveLayer('lindes-borde', 'recorrido-linea');       // el contorno del coto, por encima de las zonas
    app.capaMapa({ id: 'dibujo-relleno', type: 'fill', source: 'dibujo', filter: ['==', '$type', 'Polygon'], paint: { 'fill-color': ['case', ['has', 'hueco'], '#ff1744', '#00e5ff'], 'fill-opacity': 0.3 } });
    app.capaMapa({ id: 'dibujo-linea', type: 'line', source: 'dibujo', filter: ['!=', '$type', 'Point'], paint: { 'line-color': ['case', ['has', 'hueco'], '#ff1744', '#00e5ff'], 'line-width': 3 } });
    app.capaMapa({ id: 'dibujo-puntos', type: 'circle', source: 'dibujo', filter: ['==', '$type', 'Point'], paint: { 'circle-radius': 7, 'circle-color': '#00e5ff', 'circle-stroke-color': '#000', 'circle-stroke-width': 2 } });
    app.registrarCapa({ id: 'lindes', nombre: 'Lindes del coto', capasMapa: [{ id: 'lindes-relleno', prop: 'fill-opacity', base: 0.08 }, { id: 'lindes-borde', prop: 'line-opacity', base: 1 }],
      alCambiar: v => { verCoto = v; verEtiquetas(); } });
    app.registrarCapa({ id: 'zonas', nombre: 'Parcelas y zonas', sinOpacidad: true, capasMapa: [{ id: 'zonas-relleno' }, { id: 'zonas-borde' }], alCambiar: v => { verZonas = v; verEtiquetas(); } });
    map.on('zoomend', verEtiquetas);
    app.servicios.lindes = { lista: () => lindes };
    app.limpiezas.push(limpiar);
    app.clickLibre = e => {
      const p = [e.lngLat.lng, e.lngLat.lat], z = verZonas && zonaEn(zonas, p), l = lindeEn(p);
      if (!(z || l) || app.modoActivo || app.capas.some(c => c.grupo === 'SIGPAC' && c.visible)) return false;
      app.abrirModo('lindes');
      if (z) vistaZona(z); else vistaLinde(l);
      return true;
    };
    pintar();
    if (lindes.length) map.fitBounds(caja(lindes.flatMap(l => l.coords)), { padding: 40, duration: 0 });
    else {
      // Sin lindes todavía: el mapa va a donde esté el móvil, una sola vez y si no se ha movido antes
      let tocado = false;
      map.once('dragstart', () => { tocado = true; });
      const ir = p => { if (!tocado && !lindes.length && !elegidas.length && map.getZoom() < 12) map.jumpTo({ center: [p.lon, p.lat], zoom: 14 }); };
      if (app.gps.ultima) ir(app.gps.ultima); else { const baja = app.gps.on(p => { baja(); ir(p); }); }
    }
  }

  // ---------- Mapa ----------
  const lindeEn = p => lindes.find(l => dentroDe(p, l.coords));
  const dibujar = features => map.getSource('dibujo').setData({ type: 'FeatureCollection', features });
  const encuadrar = coords => { if (coords?.length > 1) map.fitBounds(caja(coords), { padding: app.margenMapa(), maxZoom: 18 }); };
  function pintar() {
    map.getSource('lindes').setData({ type: 'FeatureCollection', features: lindes.filter(l => l !== editando).map(l => poligono(l.coords, { id: l.id, sel: l === sel })) });
    map.getSource('zonas').setData({ type: 'FeatureCollection', features: (editando ? [] : [...zonas].sort((a, b) => haDe(b) - haDe(a))).flatMap(z => z.contornos.map(c => poligono(c, { id: z.id, sel: z === zonaSel || marcadas.has(z.id) }))) });
    etiquetas.forEach(e => e.m.remove());
    const etiqueta = (clase, texto, donde) => {
      const el = document.createElement('div');
      el.className = 'etiqueta ' + clase; el.textContent = texto;
      return { clase, m: new maplibregl.Marker({ element: el }).setLngLat(donde).addTo(map) };
    };
    etiquetas = [...lindes.filter(l => l !== editando).map(l => etiqueta('coto', `${l.nombre} · ${num(areaHa(l.coords))} ha`, centro(l.coords))),
      ...(editando ? [] : zonas).map(z => etiqueta('zona', z.nombre, dentroDeLaMayor(z.contornos)))];
    verEtiquetas();
  }
  const dentroDeLaMayor = cs => turf.pointOnFeature(poligono([...cs].sort((a, b) => areaHa(b) - areaHa(a))[0])).geometry.coordinates;
  function verEtiquetas() {
    const cerca = map.getZoom() >= ZOOM_NOMBRES && verZonas && zonas.length > 0;
    for (const { clase, m } of etiquetas) m.getElement().style.display = (clase === 'zona' ? cerca : verCoto && !cerca) ? '' : 'none';
  }
  /** Quita las parcelas publicadas por error de lo que ya haya en este aparato. Los nombres y lo demás no se tocan. */
  async function corregir() {
    if (await db.ajuste('correccion', 0) >= CORRECCION.numero) return;
    const sobra = p => CORRECCION.fuera.includes(p.ref), claves = ps => ps.map(p => p.ref).sort().join();
    const cambios = [];
    for (const l of await db.todos('linde')) {
      const fuera = (l.parcelas || []).filter(sobra), quedan = (l.parcelas || []).filter(p => !sobra(p));
      if (!fuera.length || !quedan.length) continue;
      const buena = !l.retocada && LINDES.find(o => claves(o.parcelas) === claves(quedan));
      cambios.push({ tipo: 'linde', obj: { ...l, parcelas: quedan, coords: buena ? buena.coords : recortar(l.coords, fuera) } });
    }
    const borrador = await db.ajuste('borrador');
    if (borrador?.parcelas.some(sobra)) cambios.push({ tipo: 'ajuste', obj: { id: 'ajuste:borrador', valor: { ...borrador, parcelas: borrador.parcelas.filter(p => !sobra(p)) } } });
    cambios.push({ tipo: 'ajuste', obj: { id: 'ajuste:correccion', valor: CORRECCION.numero } });
    await db.guardarVarios(cambios);
  }
  /** Lo que queda de una linde al quitarle unas parcelas (con 1 m de más, para no dejar hilos en el borde). */
  function recortar(coords, parcelas) {
    let queda = poligono(coords);
    for (const c of parcelas.flatMap(p => p.contornos)) queda = turf.difference(turf.featureCollection([queda, turf.buffer(poligono(c), 0.001, { units: 'kilometers' })])) || queda;
    const trozos = queda.geometry.type === 'Polygon' ? [queda.geometry.coordinates] : queda.geometry.coordinates;
    return trozos.map(t => t[0].slice(0, -1)).sort((a, b) => areaHa(b) - areaHa(a))[0];
  }
  /** Una zona por cada parcela del coto, después de cualquier cambio en las lindes. */
  async function alDia() {
    const { guardar, borrar } = ponerAlDia(lindes, zonas);
    if (guardar.length) await db.guardarVarios(guardar.map(obj => ({ tipo: 'zona', obj })));
    if (borrar.length) await db.borrarVarios(borrar);
    if (guardar.length || borrar.length) zonas = await db.todos('zona');
  }
  function limpiar() {
    turno++;
    soltarCapa?.(); soltarCapa = null;
    quitarGps?.(); quitarGps = null;
    edicion?.terminar(); edicion = null;
    app.antesDeVolver = null;
    zonaSel = null; marcadas = new Set();
    dibujar([]);
    app.quitarClick();
    if (editando) { editando = null; pintar(); }
  }

  // ---------- Pantalla principal ----------
  async function vistaLista() {
    limpiar();
    sel = null;
    pintar();
    const t = turno, borrador = await db.ajuste('borrador', null);
    if (t !== turno) return;
    const total = lindes.reduce((s, l) => s + areaHa(l.coords), 0);
    app.mostrarPanel('Lindes del coto', `
      ${lindes.length ? `<div class="total">Coto: <b>${num(total)} ha</b></div>` : ''}
      ${borrador?.parcelas?.length ? `<div class="tarjeta sel"><h3>Tienes una linde a medias</h3><div class="dato">${cuantas(borrador.parcelas.length)}</div>
        <div class="botones"><button class="peq prim" data-acc="seguir">Seguir</button><button class="peq" data-acc="descartar">Descartar</button></div></div>` : ''}
      <div class="botones"><button class="prim" data-acc="tocar">👆 Agregar tocando parcelas (SIGPAC)</button>
        <button data-acc="dibujar">✎ Dibujarla a mano</button></div>
      ${lindes.length ? `<div class="botones"><button class="prim" data-acc="zonas">▦ Parcelas y zonas (${zonas.length})</button></div>` : ''}
      ${lindes.map(l => `<div class="tarjeta"><h3>${esc(l.nombre)}</h3><div class="dato">${num(areaHa(l.coords))} ha${l.parcelas ? ` · ${cuantas(l.parcelas.length)}` : ''}</div>
        <div class="botones"><button class="peq prim" data-acc="abrir" data-id="${esc(l.id)}">Abrir</button></div></div>`).join('')}
      ${lindes.length ? '<div class="botones"><button class="ok" data-acc="enviar">📤 Enviar las lindes</button><button data-acc="excel">Excel de parcelas</button></div>' : ''}`, {
      // Al volver con «← Atrás» sigue elegido lo mismo
      tocar: async () => {
        if (app.volviendo) return vistaParcelas(null);
        if (borrador?.parcelas?.length && !await confirmar(`Tienes ${cuantas(borrador.parcelas.length)} sin guardar. ¿Descartar lo elegido y empezar otra linde?`, 'Descartar', 'No')) return;
        await db.borrar('ajuste:borrador');
        vistaParcelas(null, []);
      },
      seguir: () => { const l = lindes.find(x => x.id === borrador.lindeId) || null; return app.volviendo ? vistaParcelas(l) : vistaParcelas(l, borrador.parcelas, true); },
      descartar: async () => { if (await confirmar('¿Descartar las parcelas elegidas?', 'Descartar', 'No')) { await db.borrar('ajuste:borrador'); vistaLista(); } },
      dibujar: () => vistaDibujo(),
      zonas: () => vistaZonas(),
      abrir: el => vistaLinde(lindes.find(l => l.id === el.dataset.id)),
      enviar: () => copiaSeguridad(),
      excel: () => exportarExcel(app, 'lindes'),
    });
    app.fijarClick(e => { const l = lindeEn([e.lngLat.lng, e.lngLat.lat]); if (l) vistaLinde(l); });
  }

  // ---------- Elegir parcelas ----------
  const guardarBorrador = () => (elegidas.length ? db.fijarAjuste('borrador', { lindeId: editando?.id || null, parcelas: elegidas }) : db.borrar('ajuste:borrador'))
    .catch(e => { console.error(e); aviso('No se ha podido guardar lo elegido: ' + e.message, 5000); });
  const pintarElegidas = () => dibujar(elegidas.flatMap(p => p.contornos.map(c => poligono(c))));

  function vistaParcelas(linde = null, traidas = null, encuadre = false) {
    limpiar();
    if (traidas) elegidas = [...traidas];
    editando = linde;
    pintar();
    soltarCapa = app.servicios.sigpac.ensenar('sigpac-parcelas');
    pintarElegidas();
    const mio = turno;
    let pidiendo = 0, error = '', cola = Promise.resolve();
    const panel = () => app.mostrarPanel(ELEGIR, `
      <p class="ayuda">Acerca el mapa y <b>toca cada parcela del coto</b>. Si tocas otra vez una elegida, se quita. Los caminos y arroyos no hace falta tocarlos.</p>
      ${pidiendo ? '<p class="ayuda">Preguntando al SIGPAC…</p>' : error ? `<p class="ayuda">${esc(error)}</p>` : ''}
      <div class="total">${cuantas(elegidas.length)} · <b>${num(elegidas.reduce((s, p) => s + p.ha, 0))} ha</b></div>
      <div class="botones"><button class="ok" data-acc="juntar" ${elegidas.length && !pidiendo ? '' : 'disabled'}>✓ Juntar en una linde</button>
        <button data-acc="buscar">🔎 Por polígono y parcela</button></div>
      ${elegidas.map((p, k) => `<div class="fila-parcela"><div><b>Pol. ${esc(p.poligono)} · Parc. ${esc(p.parcela)}</b><div class="dato">${num(p.ha)} ha · ${esc(p.usos)}</div></div>
        <button class="peq" data-acc="quitar" data-k="${k}">Quitar</button></div>`).reverse().join('')}`, {
      juntar: () => vistaJuntar(linde),
      buscar: () => vistaBuscar(linde),
      quitar: el => { elegidas.splice(Number(el.dataset.k), 1); cambiar(); },
    });
    const cambiar = () => { pintarElegidas(); guardarBorrador(); panel(); };
    const tocar = async p => {
      if (mio !== turno) return;
      const ya = elegidas.findIndex(x => x.contornos.some(c => dentroDe(p, c)));
      if (ya >= 0) { error = ''; elegidas.splice(ya, 1); return cambiar(); }
      let nueva = null;
      pidiendo++; error = ''; panel();
      try {
        nueva = await parcelaEnPunto(p);
        if (esPublica(nueva)) { nueva = null; error = 'Eso es un camino, una carretera o un arroyo: no hace falta elegirlo. Toca las parcelas de los lados.'; }
      } catch (e) { error = e.message; }
      pidiendo--;
      if (mio !== turno) return;
      if (nueva && !elegidas.some(x => x.ref === nueva.ref)) { elegidas.push(nueva); cambiar(); } else panel();
    };
    panel();
    if (encuadre) encuadrar(elegidas.flatMap(p => p.contornos.flat()));
    app.fijarClick(e => { const p = [e.lngLat.lng, e.lngLat.lat]; cola = cola.then(() => tocar(p)); });    // de una en una: tocar deprisa no pierde ninguna
  }

  function vistaBuscar(linde) {
    limpiar();
    editando = linde;
    pintar(); pintarElegidas();
    const mio = turno, ultimo = elegidas.at(-1);
    const datos = { provincia: '', municipio: '', poligono: '', parcelas: '', ...prefs.leer('buscar', {}), ...(ultimo ? { provincia: ultimo.provincia, municipio: ultimo.municipio } : {}) };
    let provs = [], munis = [], estado = '', ocupado = false;
    const opciones = (l, v) => `<option value="">Elige…</option>${l.map(x => `<option value="${x.codigo}" ${String(x.codigo) === String(v) ? 'selected' : ''}>${esc(x.descripcion)}</option>`).join('')}`;
    const leer = () => { for (const k of ['poligono', 'parcelas']) datos[k] = document.getElementById('b_' + k)?.value.trim() ?? datos[k]; };
    const panel = () => app.mostrarPanel(BUSCAR, `
      <label>Provincia<select data-cambio="provincia">${opciones(provs, datos.provincia)}</select></label>
      <label>Municipio<select data-cambio="municipio">${opciones(munis, datos.municipio)}</select></label>
      <div class="grid2"><label>Polígono<input id="b_poligono" inputmode="numeric" value="${esc(datos.poligono)}"></label>
        <label>Parcelas<input id="b_parcelas" placeholder="12, 15-18" value="${esc(datos.parcelas)}"></label></div>
      ${estado ? `<p class="ayuda">${esc(estado)}</p>` : ''}
      <div class="botones"><button class="prim" data-acc="anadir" ${ocupado ? 'disabled' : ''}>+ Añadir</button><button data-acc="volver" ${ocupado ? 'disabled' : ''}>Volver al mapa (${elegidas.length})</button></div>`, {
      provincia: async el => { leer(); datos.provincia = el.value; datos.municipio = ''; munis = []; await cargar(); },
      municipio: el => { datos.municipio = el.value; },
      volver: () => vistaParcelas(linde, null, elegidas.length > 0),
      anadir: async () => {
        leer();
        const numeros = leerNumeros(datos.parcelas);
        if (!datos.provincia || !datos.municipio || !/^\d+$/.test(datos.poligono) || !numeros) { estado = 'Falta algún dato. Las parcelas se escriben así: 12, 15-18'; return panel(); }
        if (numeros.length > MAX_NUMEROS) { estado = `Como mucho ${MAX_NUMEROS} parcelas de una vez.`; return panel(); }
        prefs.guardar('buscar', { provincia: datos.provincia, municipio: datos.municipio });
        ocupado = true; estado = 'Buscando en el SIGPAC…'; panel();
        const pendientes = [...numeros], nuevas = [], faltan = [], fallan = [];
        await Promise.all(Array.from({ length: 4 }, async () => {
          while (pendientes.length && mio === turno) {
            const n = pendientes.shift();
            try { const p = await parcelaPorNumero({ provincia: datos.provincia, municipio: datos.municipio, poligono: datos.poligono, parcela: n }); if (p) nuevas.push(p); else faltan.push(n); } catch { fallan.push(n); }
          }
        }));
        if (mio !== turno) return;
        const metidas = nuevas.filter(p => !elegidas.some(x => x.ref === p.ref)).sort((a, b) => a.parcela - b.parcela);
        elegidas.push(...metidas);
        guardarBorrador(); pintarElegidas();
        estado = [`Añadidas: ${metidas.length}.`, nuevas.length > metidas.length ? `Ya estaban: ${nuevas.length - metidas.length}.` : '', faltan.length ? `No existen: ${faltan.join(', ')}.` : '',
          fallan.length ? `El SIGPAC no ha contestado para: ${fallan.join(', ')}. Vuelve a añadirlas.` : ''].filter(Boolean).join(' ');
        datos.parcelas = fallan.join(', '); ocupado = false; panel();
        if (nuevas.length) encuadrar(nuevas.flatMap(p => p.contornos.flat()));
      },
    });
    const cargar = async () => {
      panel();
      try {
        provs = await provincias();
        if (datos.provincia) munis = await municipios(datos.provincia);
      } catch (e) { estado = navigator.onLine === false ? 'Sin conexión a internet.' : e.message; }
      if (mio === turno) { leer(); panel(); }
    };
    return cargar();
  }

  /** Junta lo elegido y enseña cómo queda antes de guardar. */
  async function vistaJuntar(linde) {
    limpiar();
    editando = linde;
    pintar(); pintarElegidas();
    const mio = turno;
    app.mostrarPanel(JUNTAR, '<p class="ayuda">Juntando las parcelas y mirando los caminos que las separan…</p>');
    let r;
    try { r = await juntarParcelas(elegidas, { terrenoEn, esPublica }); } catch (e) {
      console.error(e);
      if (mio === turno) app.mostrarPanel(JUNTAR, '<p class="ayuda">No se han podido juntar estas parcelas. Vuelve atrás, quita la última y prueba otra vez.</p>');
      return;
    }
    if (mio !== turno) return;
    const coords = r.trozos.map(t => aligerar(t.coords)), huecos = r.trozos.flatMap(t => t.huecos), varios = coords.length > 1;
    dibujar([...coords.map(c => poligono(c)), ...huecos.map(h => poligono(h.coords, { hueco: 1 }))]);
    encuadrar(coords.flat());
    const guardar = async (lista, retocada = false) => {
      let nombre = linde?.nombre;
      if (!linde) {
        const d = await dialogo({ titulo: 'Guardar linde', cuerpo: `<label>Nombre<input name="nombre" value="${lindes.length ? `Linde ${lindes.length + 1}` : 'Coto'}"></label>`,
          botones: [{ texto: 'Cancelar', valor: 'no' }, { texto: 'Guardar', valor: 'ok', clase: 'prim' }] });
        if (d.boton !== 'ok') return;
        nombre = d.valores.nombre.trim() || 'Coto';
      } else if (linde.retocada && !await confirmar('Esta linde tenía puntos retocados a mano. Si guardas, se pierden esos retoques.', 'Guardar', 'Cancelar')) return;
      // Cada parcela va con el trozo en el que cae
      const reparto = lista.map(() => []);
      for (const p of elegidas) {
        const [c] = [...p.contornos].sort((a, b) => areaHa(b) - areaHa(a)), dentro = turf.pointOnFeature(poligono(c)).geometry.coordinates;
        reparto[Math.max(0, lista.findIndex(t => dentroDe(dentro, t)))].push(p);
      }
      const objs = lista.map((c, k) => {
        const base = k === 0 && linde ? { ...linde } : {}, o = { ...base, nombre: k ? `${nombre} (${k + 1})` : nombre, coords: c, parcelas: reparto[k] };
        if (retocada) o.retocada = true; else delete o.retocada;
        return o;
      });
      await db.guardarVarios(objs.map(obj => ({ tipo: 'linde', obj })));
      await db.borrar('ajuste:borrador');
      lindes = await db.todos('linde');
      await alDia();
      elegidas = [];
      app.olvidarPantallas(ELEGIR, BUSCAR, JUNTAR, RETOCAR);
      aviso(varios ? `Guardadas ${objs.length} lindes` : 'Linde guardada');
      if (varios) vistaLista(); else vistaLinde(lindes.find(l => l.id === objs[0].id));
    };
    app.mostrarPanel(JUNTAR, `
      <div class="total"><b>${num(coords.reduce((s, c) => s + areaHa(c), 0))} ha</b> · ${cuantas(elegidas.length)}</div>
      ${varios ? `<p class="ayuda">⚠ Quedan <b>${coords.length} trozos separados</b>. Si guardas, cada uno será una linde.${r.ajenas.length ? ` Entre ellos está: ${r.ajenas.slice(0, 12).map(esc).join(' · ')}. Si es del coto, vuelve y tócala.` : ''}</p>` : ''}
      ${huecos.length ? `<p class="ayuda">⚠ En rojo, ${huecos.length === 1 ? 'un hueco' : `${huecos.length} huecos`} sin elegir (${num(huecos.reduce((s, h) => s + h.ha, 0))} ha). Si guardas así, cuentan como parte del coto.</p>` : ''}
      ${r.sinComprobar ? '<p class="ayuda">⚠ El SIGPAC no ha contestado del todo: mira en el mapa que lo que hay entre parcelas sea camino o arroyo.</p>' : ''}
      <div class="botones"><button data-acc="volver">Cambiar parcelas</button>
        ${varios ? '' : '<button data-acc="retocar">✎ Retocar</button>'}<button class="ok" data-acc="guardar">✓ Guardar</button></div>`, {
      volver: () => vistaParcelas(linde),
      retocar: () => vistaPuntos(coords[0], { titulo: RETOCAR, alGuardar: c => guardar([c], true), alCancelar: () => vistaJuntar(linde), editar: linde }),
      guardar: () => guardar(coords),
    });
  }

  // ---------- Una linde ----------
  function vistaLinde(l) {
    limpiar();
    if (!l) return vistaLista();
    sel = l;
    pintar();
    app.mostrarPanel(l.nombre, `
      <div class="total"><b>${num(areaHa(l.coords))} ha</b> · ${num(perimetro(l.coords) / 1000)} km de perímetro</div>
      ${l.parcelas ? `<div class="dato">${cuantas(l.parcelas.length)} del SIGPAC${l.retocada ? ' · retocada a mano' : ''}</div>` : '<div class="dato">Dibujada a mano</div>'}
      <div class="botones"><button class="prim" data-acc="zonas">▦ Parcelas y zonas</button></div>
      <div class="botones">${l.parcelas ? '<button data-acc="parcelas">👆 Añadir o quitar parcelas</button>' : ''}<button data-acc="puntos">✎ Retocar la linde</button></div>
      <div class="botones"><button data-acc="nombre">Cambiar nombre</button><button class="peligro" data-acc="borrar">Borrar</button></div>`, {
      zonas: () => vistaZonas(),
      parcelas: async () => {
        if (app.volviendo) return vistaParcelas(l);
        const b = await db.ajuste('borrador', null);
        if (b?.parcelas?.length && b.lindeId !== l.id && !await confirmar(`Tienes ${cuantas(b.parcelas.length)} de otra linde sin guardar. ¿Descartar lo elegido?`, 'Descartar', 'No')) return;
        vistaParcelas(l, b?.lindeId === l.id && b.parcelas?.length ? b.parcelas : l.parcelas, true);
      },
      puntos: () => vistaPuntos(l.coords, { titulo: RETOCAR, editar: l, alCancelar: () => vistaLinde(l),
        alGuardar: async c => { l.coords = c; l.retocada = true; await db.guardar('linde', l); app.olvidarPantallas(RETOCAR); aviso('Guardado'); vistaLinde(l); } }),
      nombre: async () => {
        const d = await dialogo({ titulo: 'Nombre', cuerpo: `<input name="nombre" value="${esc(l.nombre)}">`, botones: [{ texto: 'Cancelar', valor: 'no' }, { texto: 'Guardar', valor: 'ok', clase: 'prim' }] });
        if (d.boton !== 'ok' || !d.valores.nombre.trim()) return;
        const antes = l.nombre;
        l.nombre = d.valores.nombre.trim(); await db.guardar('linde', l); app.olvidarPantallas(antes); vistaLinde(l);
      },
      borrar: async () => {
        if (!await confirmar(`¿Borrar «${l.nombre}»${l.parcelas ? ' con sus parcelas y los nombres que les has puesto' : ''}?`, 'Borrar', 'No')) return;
        await db.borrar(l.id); lindes = lindes.filter(x => x !== l); await alDia(); app.olvidarPantallas(l.nombre); vistaLista();
      },
    });
    encuadrar(l.coords);
    app.fijarClick(e => { const p = [e.lngLat.lng, e.lngLat.lat], z = verZonas && zonaEn(zonas, p), o = lindeEn(p); if (z) vistaZona(z); else if (o && o !== l) vistaLinde(o); });
  }

  // ---------- Parcelas y zonas de dentro ----------
  const porNombre = l => [...l].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { numeric: true }));
  function verlas() { if (!verZonas) { const c = app.capas.find(x => x.id === 'zonas'); c.visible = true; app.aplicarCapa(c); app.construirMenuCapas(); } }

  function vistaZonas() {
    limpiar();
    sel = null; verlas(); pintar();
    app.mostrarPanel(ZONAS, `
      <p class="ayuda">Toca una en el mapa para abrirla.</p>
      <div class="botones"><button class="prim" data-acc="unir" ${zonas.length > 1 ? '' : 'disabled'}>⛓ Juntar varias</button><button data-acc="dibujar">✎ Dibujar una nueva</button></div>
      ${porNombre(zonas).map(z => `<div class="fila-parcela"><div><b>${esc(z.nombre)}</b><div class="dato">${num(haDe(z))} ha${z.partes ? ` · ${z.partes.length} juntas` : z.refs.length ? '' : ' · dibujada'}</div></div>
        <button class="peq" data-acc="abrir" data-id="${esc(z.id)}">Abrir</button></div>`).join('')}`, {
      unir: () => vistaUnir(),
      dibujar: () => vistaDibujo(true),
      abrir: el => vistaZona(zonas.find(z => z.id === el.dataset.id)),
    });
    app.fijarClick(e => { const z = zonaEn(zonas, [e.lngLat.lng, e.lngLat.lat]); if (z) vistaZona(z); });
  }

  function vistaZona(z) {
    limpiar();
    if (!z) return vistaZonas();
    sel = null; zonaSel = z; verlas(); pintar();
    const guardar = async () => { await db.guardar('zona', z); vistaZona(z); };
    app.mostrarPanel(z.nombre, `
      <div class="total"><b>${num(haDe(z))} ha</b>${z.contornos.length > 1 ? ` · ${z.contornos.length} trozos` : ''}</div>
      ${z.partes ? `<div class="dato">Juntas: ${z.partes.map(p => esc(p.nombre)).join(' · ')}</div>` : z.refs.length ? `<div class="dato">SIGPAC ${esc(z.refs[0].replace('SIGPAC-', ''))}</div>` : '<div class="dato">Dibujada a mano</div>'}
      <div class="botones"><button class="prim" data-acc="nombre">Cambiar nombre</button><button data-acc="unir">⛓ Juntar con otras</button></div>
      <div class="botones">${z.partes ? '<button data-acc="separar">Separar otra vez</button>' : ''}${z.refs.length ? '' : `${z.partes ? '' : '<button data-acc="puntos">✎ Retocar</button>'}<button class="peligro" data-acc="borrar">Borrar</button>`}</div>`, {
      nombre: async () => {
        const d = await dialogo({ titulo: 'Nombre', cuerpo: `<input name="nombre" value="${esc(z.nombre)}">`, botones: [{ texto: 'Cancelar', valor: 'no' }, { texto: 'Guardar', valor: 'ok', clase: 'prim' }] });
        if (d.boton !== 'ok' || !d.valores.nombre.trim()) return;
        app.olvidarPantallas(z.nombre); z.nombre = d.valores.nombre.trim(); guardar();
      },
      unir: () => vistaUnir(z),
      separar: async () => {
        if (!await confirmar(`«${z.nombre}» volverá a ser ${z.partes.length} parcelas, con sus nombres de antes.`, 'Separar', 'Cancelar')) return;
        await cambiarZonas([z], z.partes.map(p => ({ ...p }))); app.olvidarPantallas(z.nombre); vistaZonas();
      },
      puntos: () => vistaPuntos(z.contornos[0], { titulo: 'Retocar la zona', alCancelar: () => vistaZona(z), alGuardar: async c => { z.contornos = [c]; app.olvidarPantallas('Retocar la zona'); await guardar(); aviso('Guardado'); } }),
      borrar: async () => { if (await confirmar(`¿Borrar «${z.nombre}»?`, 'Borrar', 'No')) { await cambiarZonas([z], []); app.olvidarPantallas(z.nombre); vistaZonas(); } },
    });
    app.fijarClick(e => { const o = zonaEn(zonas, [e.lngLat.lng, e.lngLat.lat]); if (o && o !== z) vistaZona(o); });
  }
  /** Primero se guardan las nuevas y después se quitan las viejas: si algo falla a medias no se pierde ninguna. */
  async function cambiarZonas(viejas, nuevas) {
    if (nuevas.length) await db.guardarVarios(nuevas.map(obj => ({ tipo: 'zona', obj })));
    await db.borrarVarios(viejas.map(z => z.id));
    zonas = await db.todos('zona');
  }

  function vistaUnir(primera = null) {
    limpiar();
    sel = null; verlas();
    if (primera && zonas.includes(primera)) marcadas.add(primera.id);
    const panel = () => {
      pintar();
      const v = zonas.filter(z => marcadas.has(z.id));
      app.mostrarPanel(UNIR, `
        <p class="ayuda">Toca en el mapa las que quieras juntar. Si tocas otra vez una, se quita.</p>
        <div class="total">${v.length} elegidas · <b>${num(v.reduce((s, z) => s + haDe(z), 0))} ha</b></div>
        <div class="dato">${v.map(z => esc(z.nombre)).join(' · ')}</div>
        <div class="botones"><button data-acc="cancelar">Cancelar</button><button class="ok" data-acc="unir" ${v.length > 1 ? '' : 'disabled'}>✓ Juntar</button></div>`, {
        cancelar: () => { app.olvidarPantallas(UNIR); vistaZonas(); },
        unir: async () => {
          const d = await dialogo({ titulo: 'Juntar', cuerpo: `<label>Nombre<input name="nombre" value="${esc(primera?.nombre || v[0].nombre)}"></label>`, botones: [{ texto: 'Cancelar', valor: 'no' }, { texto: 'Juntar', valor: 'ok', clase: 'prim' }] });
          if (d.boton !== 'ok') return;
          let nueva;
          try { nueva = juntarZonas(v, d.valores.nombre.trim() || v[0].nombre); } catch (e) { console.error(e); return aviso('No se han podido juntar', 4000); }
          await cambiarZonas(v, [nueva]);
          app.olvidarPantallas(UNIR, ...v.map(z => z.nombre)); aviso('Juntas'); vistaZona(zonas.find(z => z.id === nueva.id));
        },
      });
    };
    app.fijarClick(e => { const z = zonaEn(zonas, [e.lngLat.lng, e.lngLat.lat]); if (!z) return; if (!marcadas.delete(z.id)) marcadas.add(z.id); panel(); });
    panel();
  }

  // ---------- Dibujar a mano ----------
  function vistaDibujo(zona = false) {
    limpiar();
    pintar();
    const titulo = zona ? 'Dibujar zona' : 'Dibujar linde';
    const cs = [];
    let auto = false;
    const panel = () => {
      dibujar([...(cs.length > 2 ? [poligono(cs)] : cs.length > 1 ? [turf.lineString(cs)] : []), ...cs.map(c => turf.point(c))]);
      app.mostrarPanel(titulo, `
        <p class="ayuda">Toca el mapa en cada esquina, en orden. También puedes recorrerla y marcar con el GPS.</p>
        <div class="total">${cs.length} puntos · <b>${num(areaHa(cs))} ha</b></div>
        <div class="botones"><button data-acc="gps">📍 Punto GPS</button><button data-acc="auto" class="${auto ? 'activo' : ''}">Auto GPS: ${auto ? 'SÍ' : 'NO'}</button></div>
        <div class="botones"><button data-acc="deshacer" ${cs.length ? '' : 'disabled'}>↶ Deshacer</button><button class="ok" data-acc="fin" ${cs.length > 2 ? '' : 'disabled'}>✓ Guardar</button></div>`, {
        gps: () => { const g = app.gps.ultima; if (!g) return aviso('Sin señal GPS todavía'); if (g.precision > 15) aviso(`Ojo: precisión del GPS ±${num(g.precision, 0)} m`); cs.push([g.lon, g.lat]); panel(); },
        auto: () => { auto = !auto; panel(); },
        deshacer: () => { cs.pop(); panel(); },
        fin: async () => {
          const d = await dialogo({ titulo: zona ? 'Guardar zona' : 'Guardar linde', cuerpo: `<label>Nombre<input name="nombre" value="${zona ? 'Zona nueva' : lindes.length ? `Linde ${lindes.length + 1}` : 'Coto'}"></label>`, botones: [{ texto: 'Seguir', valor: 'no' }, { texto: 'Guardar', valor: 'ok', clase: 'prim' }] });
          if (d.boton !== 'ok') return;
          if (zona) {
            const z = await db.guardar('zona', { nombre: d.valores.nombre.trim() || 'Zona nueva', contornos: [[...cs]], refs: [] });
            zonas.push(z); app.olvidarPantallas(titulo); aviso('Zona guardada'); return vistaZona(z);
          }
          const l = await db.guardar('linde', { nombre: d.valores.nombre.trim() || 'Coto', coords: [...cs] });
          lindes.push(l); app.olvidarPantallas(titulo); aviso('Linde guardada'); vistaLinde(l);
        },
      });
    };
    app.fijarClick(e => { cs.push([e.lngLat.lng, e.lngLat.lat]); panel(); });
    quitarGps = app.gps.on(p => { const q = [p.lon, p.lat]; if (auto && p.precision <= 15 && (!cs.length || distanciaM(cs.at(-1), q) >= 5)) { cs.push(q); panel(); } });
    panel();
  }

  // ---------- Mover, añadir y quitar puntos ----------
  function vistaPuntos(original, { titulo, alGuardar, alCancelar, editar }) {
    limpiar();
    editando = editar || null; pintar();
    let coords = original.map(c => [...c]), marcas = [], arrastre = 0, muchos = false;
    app.antesDeVolver = async () => JSON.stringify(coords) === JSON.stringify(original) || confirmar('Se pierde lo que has retocado.', 'Volver', 'Seguir');
    const quitar = () => { marcas.forEach(m => m.remove()); marcas = []; };
    const marca = (ll, clase, texto = '') => { const el = document.createElement('div'); el.className = 'vertice' + clase; el.textContent = texto; const m = new maplibregl.Marker({ element: el, draggable: !clase }).setLngLat(ll).addTo(map); marcas.push(m); return { el, m }; };
    const poner = () => {
      quitar();
      const b = map.getBounds(), dentro = coords.map((c, i) => i).filter(i => b.contains(coords[i]));
      muchos = dentro.length > MAX_PUNTOS;
      if (muchos) return;
      for (const i of dentro) {
        const a = coords[i], c = coords[(i + 1) % coords.length], pa = map.project(a), pc = map.project(c);
        if (Math.hypot(pa.x - pc.x, pa.y - pc.y) >= LADO_MAS) {
          const medio = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2];
          marca(medio, ' mas', '+').el.addEventListener('click', ev => { ev.stopPropagation(); coords.splice(i + 1, 0, medio); todo(); });
        }
        const { el, m } = marca(a, '');
        m.on('drag', () => { const l = m.getLngLat(); coords[i] = [l.lng, l.lat]; dibujar([poligono(coords)]); });
        m.on('dragend', () => { arrastre = Date.now(); todo(); });
        el.addEventListener('click', async ev => {
          ev.stopPropagation();
          if (Date.now() - arrastre < 400) return;
          if (coords.length <= 3) return aviso('No se pueden quitar más puntos');
          if (await confirmar('¿Quitar este punto?', 'Quitar', 'No')) { coords.splice(i, 1); todo(); }
        });
      }
    };
    const panel = () => app.mostrarPanel(titulo, `
      <p class="ayuda">${muchos ? '<b>Acerca el mapa</b> para ver los puntos.' : '<b>Mover:</b> arrastra un punto. <b>Quitar:</b> tócalo. <b>Añadir:</b> toca un «+».'}</p>
      <div class="total">${coords.length} puntos · <b>${num(areaHa(coords))} ha</b></div>
      <div class="botones"><button data-acc="cancelar">Cancelar</button><button class="ok" data-acc="guardar">✓ Guardar</button></div>`, { cancelar: () => { app.olvidarPantallas(titulo); alCancelar(); }, guardar: () => alGuardar(coords) });
    const todo = () => { dibujar([poligono(coords)]); poner(); panel(); };
    const mover = () => { const antes = muchos; poner(); if (antes !== muchos) panel(); };
    map.on('moveend', mover);
    edicion = { terminar: () => { map.off('moveend', mover); quitar(); } };
    app.fijarClick(e => {
      if (muchos || e.originalEvent?.target?.closest?.('.vertice') || Date.now() - arrastre < 400) return;
      coords = insertarVertice(coords, [e.lngLat.lng, e.lngLat.lat]); todo();
    });
    todo();
  }

  // ---------- Exportar ----------
  const hojas = () => (lindes.length ? [
    { id: 'lindes', nombre: 'Lindes', columnas: [{ t: 'Linde', tipo: 'texto' }, { t: 'Superficie (ha)', tipo: 'num' }, { t: 'Perímetro (km)', tipo: 'num' }, { t: 'Parcelas', tipo: 'entero' }],
      filas: async () => lindes.map(l => [l.nombre, areaHa(l.coords), perimetro(l.coords) / 1000, l.parcelas?.length || 0]) },
    { id: 'lindes_parcelas', nombre: 'Parcelas', columnas: [{ t: 'Linde', tipo: 'texto' }, ...['Provincia', 'Municipio', 'Polígono', 'Parcela'].map(t => ({ t, tipo: 'entero' })), { t: 'Superficie (ha)', tipo: 'num' }, { t: 'Usos', tipo: 'texto' }],
      filas: async () => lindes.flatMap(l => (l.parcelas || []).map(p => [l.nombre, ...[p.provincia, p.municipio, p.poligono, p.parcela].map(Number), p.ha, p.usos])) },
    { id: 'lindes_zonas', nombre: 'Zonas', columnas: [{ t: 'Nombre', tipo: 'texto' }, { t: 'Superficie (ha)', tipo: 'num' }, { t: 'Formada por', tipo: 'texto' }],
      filas: async () => porNombre(zonas).map(z => [z.nombre, haDe(z), z.partes ? z.partes.map(p => p.nombre).join(', ') : z.refs[0] || 'Dibujada a mano']) },
  ] : []);
  const geojson = () => [...lindes.map(l => poligono(l.coords, { tipo: 'linde', nombre: l.nombre, ha: +areaHa(l.coords).toFixed(4) })),
    ...zonas.flatMap(z => z.contornos.map(c => poligono(c, { tipo: 'zona', nombre: z.nombre, ha: +haDe(z).toFixed(4) })))];

  return { id: 'lindes', nombre: 'Lindes', icono: '🗺', iniciar, abrir: () => vistaLista(), cerrar: () => { limpiar(); sel = null; pintar(); }, hojas, geojson };
}
