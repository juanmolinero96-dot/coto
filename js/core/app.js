// ============================================================
//  app.js — el "esqueleto" de la aplicación.
//
//  Es MODULAR: cada modo (Lindes, Ajustes…) es un
//  módulo que se registra con app.registrarModulo(). Un módulo
//  puede aportar:
//    - sus herramientas en el panel plegable   → abrir() / cerrar()
//    - sus capas al selector de capas          → app.registrarCapa()
//    - hojas para el Excel                     → hojas()
//    - geometría para GeoJSON/KML              → geojson()
//  Así se pueden añadir módulos nuevos sin tocar los existentes.
// ============================================================
import { guardarMapas } from './sinred.js';
import { $, prefs, contadorDialogos } from './util.js';
import { crearMapa } from './mapa.js';
import { GPS } from './gps.js';

export class App {
  constructor() {
    this.modulos = [];
    this.capas = [];
    this.modoActivo = null;
    this.manejadorClick = null;
    this.acciones = {};
    this.servicios = {};   // datos que un módulo comparte con otros (p. ej. las lindes)
    // Botón «← Atrás»: pantallas anteriores del modo abierto. Cada una guarda cómo se llegó a ella
    // (el botón que se pulsó), para volver a dibujarla con los datos al día.
    this.pila = [];        // [{ titulo, rehacer, scroll }]
    this.actual = null;    // pantalla que se ve ahora
    this.origen = null;    // cómo se va a llegar a la próxima pantalla
    this.antesDeVolver = null;   // la pone una pantalla: si devuelve false, no se vuelve atrás
    this.volviendo = false;
    this.limpiezas = [];   // funciones de los módulos que paran herramientas (marcar, dibujar…)
    this.estadoCapas = prefs.leer('capas', {});
  }

  async iniciar() {
    const { map, meta, fotos } = await crearMapa('mapa');
    this.map = map;
    this.meta = meta;
    this.gps = new GPS(map);
    this.gps.iniciar();

    // Clics en el mapa: se los pasa a la herramienta activa
    // (si no hay herramienta activa, un módulo puede atenderlo con clickLibre, p. ej. abrir la linde tocada)
    map.on('click', e => { if (this.manejadorClick) this.manejadorClick(e); else this.clickLibre?.(e); });

    this.prepararInterfaz();
    if (fotos.hayGuardadas) {
      this.registrarCapa({ id: 'foto-internet', grupo: 'Ortofoto', nombre: 'De internet (PNOA)', sinOpacidad: true, capasMapa: [],
        alCambiar: v => fotos.poner({ internet: v }) });
      this.registrarCapa({ id: 'foto-guardada', grupo: 'Ortofoto', nombre: 'Guardada (sin cobertura)', sinOpacidad: true, capasMapa: [],
        leyenda: 'Con las dos puestas se ve la de internet, y la guardada solo donde no llega internet.', alCambiar: v => fotos.poner({ guardada: v }) });
    }
    this.registrarCapa({ id: 'nombres', nombre: 'Nombres y carreteras', capasMapa: [{ id: 'nombres', prop: 'raster-opacity', base: 1 }] });
    for (const m of this.modulos) await m.iniciar?.(this);
    this.construirMenuModos();
    this.construirMenuCapas();
    // Los créditos del mapa se despliegan solos al añadir capas: se vuelven a plegar (botón ⓘ)
    map.once('idle', () => map.getContainer().querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'));
    guardarMapas(meta);           // sin esperar: baja por detrás mientras se usa la app
  }

  // ---------- Módulos ----------
  registrarModulo(m) { this.modulos.push(m); }

  abrirModo(id) {
    const m = this.modulos.find(x => x.id === id);
    if (!m) return;
    this.cerrarModo();
    this.modoActivo = m;
    $('#modoActual').textContent = m.nombre;
    this.origen = { rehacer: () => m.abrir(this) };
    m.abrir(this);
  }

  cerrarModo() {
    if (this.modoActivo) this.modoActivo.cerrar?.(this);
    this.modoActivo = null;
    this.pila = []; this.actual = null; this.origen = null;
    this.botonAtras();
    this.quitarClick();
    $('#modoActual').textContent = 'Mapa';
    $('#panel').classList.add('oculto');
    $('#pestanaPanel').classList.add('oculto');
    document.body.classList.remove('panel-abierto');
  }

  // ---------- Clics en el mapa ----------
  fijarClick(fn) { this.manejadorClick = fn; this.map.doubleClickZoom.disable(); }
  quitarClick() { this.manejadorClick = null; this.map.doubleClickZoom.enable(); }

  /** Añade una capa al mapa por debajo de mi recorrido y mi posición GPS. */
  capaMapa(def) { this.map.addLayer(def, 'recorrido-linea'); }

  // ---------- Panel de herramientas ----------
  /**
   * Muestra contenido en el panel. "acciones" es un objeto con funciones:
   *  - data-acc="x"     en un botón   → acciones.x(elemento, evento) al pulsarlo
   *  - data-cambio="x"  en un campo   → acciones.x(elemento) al cambiarlo
   */
  mostrarPanel(titulo, html, acciones = {}) {
    const cuerpo = $('#panelCuerpo');
    const mismo = $('#panelTitulo').textContent === titulo;
    const scroll = cuerpo.scrollTop;
    this.anotarPantalla(titulo, scroll);
    $('#panelTitulo').textContent = titulo;
    cuerpo.innerHTML = html;
    if (mismo) cuerpo.scrollTop = scroll;
    this.acciones = acciones;
    $('#panel').classList.remove('oculto');
    $('#pestanaPanel').classList.add('oculto');
    document.body.classList.add('panel-abierto');
  }

  /** Lleva la cuenta de las pantallas para el botón «← Atrás». */
  anotarPantalla(titulo, scroll) {
    if (this.volviendo) {           // volviendo atrás: esta es la pantalla recuperada
      this.volviendo = false;
      if (this.actual) this.actual.titulo = titulo;
    } else if (!this.actual) {      // primera pantalla del modo
      this.actual = { titulo, rehacer: this.origen?.rehacer || null };
    } else if (this.actual.titulo !== titulo) {
      // Si ya estaba en la pila (se ha vuelto por un botón del panel), se recorta hasta ella
      const k = this.pila.findIndex(x => x.titulo === titulo);
      if (k >= 0) {
        this.actual = this.pila[k];
        this.pila = this.pila.slice(0, k);
      } else {
        this.actual.scroll = scroll;
        if (this.actual.rehacer) this.pila.push(this.actual);
        // Si para llegar aquí se preguntó algo (crear, borrar…), no se repite al volver: se salta esta pantalla
        const pregunto = this.origen?.dialogos != null && contadorDialogos.n !== this.origen.dialogos;
        this.actual = { titulo, rehacer: pregunto ? null : this.origen?.rehacer || null };
        if (this.pila.length > 30) this.pila.shift();
      }
    }
    this.botonAtras();
  }

  /** Pantallas a las que ya no tiene sentido volver con «← Atrás» (lo que se hacía en ellas ya está guardado). */
  olvidarPantallas(...titulos) {
    this.pila = this.pila.filter(x => !titulos.includes(x.titulo));
    if (titulos.includes(this.actual?.titulo)) this.actual.rehacer = null;
  }

  botonAtras() {
    $('#btnAtras')?.classList.toggle('oculto', !this.pila.length);
  }

  /** Vuelve a la pantalla anterior, dibujándola otra vez con los datos al día. */
  async atras() {
    if (this.pila.length && this.antesDeVolver && !await this.antesDeVolver()) return;   // p. ej. avisar de que se pierde lo corregido
    const ant = this.pila.pop();
    if (!ant) return this.botonAtras();
    for (const f of this.limpiezas) { try { f(); } catch (e) { console.warn(e); } }
    this.quitarClick();
    this.volviendo = true;
    this.actual = ant;
    this.origen = { rehacer: ant.rehacer };
    try { await ant.rehacer(); } catch (e) { console.error(e); this.volviendo = false; }
    this.volviendo = false;
    if (ant.scroll && $('#panelTitulo').textContent === ant.titulo) $('#panelCuerpo').scrollTop = ant.scroll;
    this.botonAtras();
  }

  plegarPanel() {
    $('#panel').classList.add('oculto');
    const p = $('#pestanaPanel');
    p.textContent = '▴ ' + ($('#panelTitulo').textContent || 'Herramientas') + ' ▴';
    p.classList.remove('oculto');
    document.body.classList.remove('panel-abierto');
  }

  desplegarPanel() {
    $('#panel').classList.remove('oculto');
    $('#pestanaPanel').classList.add('oculto');
    document.body.classList.add('panel-abierto');
  }

  /** Margen para encuadrar cosas en el mapa sin que las tape el panel. */
  margenMapa() {
    const panel = $('#panel');
    const abajo = panel.classList.contains('oculto') ? 40 : panel.offsetHeight + 20;
    return { top: 50, left: 30, right: 30, bottom: abajo };
  }

  // ---------- Capas ----------
  /**
   * c = { id, nombre, visible (por defecto), opacidad (0-1),
   *       capasMapa: [{ id, prop, base }], alCambiar(visible),
   *       grupo (apartado del menú donde sale), leyenda (html con los colores),
   *       sinOpacidad (no saca la barra de opacidad) }
   * prop es la propiedad de opacidad de esa capa (fill-opacity, line-opacity…)
   * y base su opacidad normal.
   */
  registrarCapa(c) {
    const guardado = this.estadoCapas[c.id] || {};
    c.visible = guardado.v ?? c.visible ?? true;
    c.opacidad = guardado.o ?? c.opacidad ?? 1;
    this.capas.push(c);
    this.aplicarCapa(c);
    if (this.menuCapasListo) this.construirMenuCapas();
  }

  aplicarCapa(c) {
    for (const l of c.capasMapa) {
      if (!this.map.getLayer(l.id)) continue;
      this.map.setLayoutProperty(l.id, 'visibility', c.visible ? 'visible' : 'none');
      if (l.prop) this.map.setPaintProperty(l.id, l.prop, (l.base ?? 1) * c.opacidad);
    }
    c.alCambiar?.(c.visible);
    this.estadoCapas[c.id] = { v: c.visible, o: c.opacidad };
    prefs.guardar('capas', this.estadoCapas);
  }

  // ---------- Interfaz ----------
  prepararInterfaz() {
    const menuModos = $('#menuModos'), menuCapas = $('#menuCapas');
    const menus = [menuModos, menuCapas];
    const alternar = mostrar => {
      for (const m of menus) if (m !== mostrar) m.classList.add('oculto');
      mostrar.classList.toggle('oculto');
    };
    $('#btnMenu').onclick = e => { e.stopPropagation(); alternar(menuModos); };
    $('#btnCapas').onclick = e => { e.stopPropagation(); alternar(menuCapas); };
    // Tocar fuera de un menú lo cierra
    document.addEventListener('click', e => {
      if (!e.target.closest('.desplegable')) menus.forEach(m => m.classList.add('oculto'));
    });

    $('#btnCentrar').onclick = () => {
      if (!this.gps.ultima) { $('#infoGps').textContent = 'GPS: buscando…'; return; }
      this.gps.seguir(true);
    };
    $('#btnPlegar').onclick = () => this.plegarPanel();
    $('#pestanaPanel').onclick = () => this.desplegarPanel();
    $('#btnCerrarPanel').onclick = () => this.cerrarModo();

    // Acciones del panel (un único escuchador para todo su contenido)
    const cuerpo = $('#panelCuerpo');
    // Cada botón del panel apunta cómo volver a la pantalla que abre (para «← Atrás»)
    const lanzar = (fn, el, e) => {
      const ev = { target: el, currentTarget: el, preventDefault() {}, stopPropagation() {} };
      this.origen = { rehacer: () => fn(el, ev), dialogos: contadorDialogos.n };
      return fn(el, e);
    };
    cuerpo.addEventListener('click', e => {
      const el = e.target.closest('[data-acc]');
      if (el && this.acciones[el.dataset.acc]) lanzar(this.acciones[el.dataset.acc], el, e);
    });
    cuerpo.addEventListener('change', e => {
      const el = e.target.closest('[data-cambio]');
      if (el && this.acciones[el.dataset.cambio]) lanzar(this.acciones[el.dataset.cambio], el, e);
    });
    $('#btnAtras').onclick = () => this.atras();
    // data-entrada="x": se llama mientras se mueve (deslizadores)
    cuerpo.addEventListener('input', e => {
      const el = e.target.closest('[data-entrada]');
      if (el && this.acciones[el.dataset.entrada]) this.acciones[el.dataset.entrada](el, e);
    });
    // Un toque en la barra del panel lo pliega hasta una franja mínima (y otro toque en la franja lo sube)
    document.querySelector('.panel-cab strong').addEventListener('click', () => this.plegarPanel());

    // El botón de centrar sube cuando el panel está abierto
    new ResizeObserver(() => {
      document.body.style.setProperty('--panel-real', $('#panel').offsetHeight + 'px');
    }).observe($('#panel'));
  }

  construirMenuModos() {
    const menu = $('#menuModos');
    menu.innerHTML = this.modulos.filter(m => !m.oculto).map(m =>
      `<button class="item-modo" data-modo="${m.id}"><span class="ico">${m.icono}</span>${m.nombre}</button>`).join('');
    menu.onclick = e => {
      const b = e.target.closest('[data-modo]');
      if (!b) return;
      menu.classList.add('oculto');
      this.abrirModo(b.dataset.modo);
    };
  }

  construirMenuCapas() {
    this.menuCapasListo = true;
    const menu = $('#menuCapas');
    const casilla = c => `
      <div class="capa">
        <label class="fila"><input type="checkbox" data-capa="${c.id}" ${c.visible ? 'checked' : ''}> ${c.nombre}</label>
        ${c.leyenda ? `<div class="leyenda">${c.leyenda}</div>` : ''}
        ${c.sinOpacidad ? '' : `<div class="opac">Opacidad <input type="range" min="0.1" max="1" step="0.1" value="${c.opacidad}" data-opac="${c.id}"></div>`}
      </div>`;
    const sinGuardadas = this.capas.some(c => c.id === 'foto-internet') ? '' :
      '<div class="dato" style="padding:4px">Ortofoto PNOA: siempre visible como fondo (necesita internet)</div>';
    menu.innerHTML = sinGuardadas + this.capas.filter((c, k) => !c.grupo || this.capas.findIndex(x => x.grupo === c.grupo) === k).map(c => (c.grupo
        ? `<div class="grupo-capas"><h3>${c.grupo}</h3>${this.capas.filter(x => x.grupo === c.grupo).map(casilla).join('')}</div>` : casilla(c))).join('');
    menu.oninput = menu.onchange = e => {
      const id = e.target.dataset.capa || e.target.dataset.opac;
      const c = this.capas.find(x => x.id === id);
      if (!c) return;
      if (e.target.dataset.capa) c.visible = e.target.checked;
      else c.opacidad = Number(e.target.value);
      this.aplicarCapa(c);
    };
  }
}
