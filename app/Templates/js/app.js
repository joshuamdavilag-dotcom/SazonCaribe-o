/**
 * =========================================================================
 *  Sazón Caribeño POS - Controlador del SPA
 *
 *  Interfaz completa del ERP en Vanilla JS, sin framework y sin build step.
 *  Consume la API en /api/v1 (o /api/public para la carta) y guarda la sesión
 *  en localStorage. El backend sirve este archivo con ETag, así que la URL
 *  nunca lleva parámetro de versión: el navegador revalida y recibe 304.
 *
 *  Mapa aproximado del archivo:
 *    - Estado global y utilidades (escHtml, api, toasts, formato de moneda).
 *    - Autenticación, navegación y control de permisos.
 *    - Salón, comandas, KDS y cobro con pagos parciales.
 *    - Menú, inventario, importación y producción por lote.
 *    - Personal, asistencia, turnos y nómina.
 *    - Caja, gastos, reportes, auditoría, calendario y estudio de mercado.
 *    - Tema claro/oscuro, notificaciones push y novedades.
 *
 *  Nota honesta: son más de once mil líneas en un solo archivo y funciona.
 *  Partirlo sin pruebas de regresión sería cambiar un problema conocido por
 *  varios desconocidos. Si vienes a ordenarlo, trae pruebas primero.
 * =========================================================================
 */

const API_BASE = (location.hostname === 'localhost' || location.hostname === '127.0.0.1')
  ? 'http://127.0.0.1:8000/api/v1'
  : `${location.origin}/api/v1`;

function escHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

/* =========================================================================
   State
   ========================================================================= */
const state = {
  token: localStorage.getItem('pos_token') || null,
  user: JSON.parse(localStorage.getItem('pos_user') || 'null'),
  currentScreen: 'salon',
  previousScreen: null,
  selectedMesa: null,
  currentOrder: { mesaId: null, items: [] },
  tables: [],
  tablesLoaded: false,
  zonas: [],
  menuItems: [],
  cierreData: null,
  categories: [],
  insumos: [],
  insumoAlerts: [],
  stockAlertsOpen: false,
  categoriasInsumo: [],
  unidadesMedida: [],
  importacionActual: null,
  importacionesHistorial: [],
  activeInsumoCatFilter: null,
  allGastos: [],
  activeGastoFilter: null,
  turnos: [],
  empleados: [],
  nominaActual: null,
  currentAsistencia: JSON.parse(localStorage.getItem('pos_asistencia') || 'null'),
  attendanceSynced: false,
  currentOcupada: null,
  paymentOrder: null,
  paymentBusy: false,
  paymentLoading: false,
  paymentSummary: null,
  paymentMode: 'saldo',
  paymentSelection: null,
  paymentQuote: null,
  paymentQuoteTimer: null,
  paymentItemSelection: {},
  paymentItemsById: {},
  paymentOnlineAvailable: false,
  heartbeatInterval: null,
  sessionPollInterval: null,
  attendanceReminderInterval: null,
  calendarMonth: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  calendarSelectedDay: calendarDateKey(new Date()),
  calendarMultiSelecting: false,
  calendarSelectedDays: new Set(),
  calendarPressTimer: null,
  calendarSuppressClickDate: null,
  calendarBulkDates: [],
  calendarEvents: [],
  calendarAttendances: [],
  calendarMenuItems: [],
  calendarInsumos: [],
  calendarProveedores: [],
  calendarCatalogsLoaded: false,
  cameras: [],
  cameraUsers: [],
  cameraPeers: new Map(),
  cameraRecordings: new Map(),
  cameraClips: [],
  cameraClipObjectUrl: null,
  notificationsLoading: false,
  auditOffset: 0,
  auditLimit: 50,
  auditPage: null,
  avisoCierreAutomatico: null,
  cierreAutomatico: null,
  fusion: null,
  fusionSeleccionando: false,
  fusionSeleccionIds: [],
};

/* =========================================================================
   Date/Time Helpers
   ========================================================================= */
function formatLocalTime(isoStr) {
  if (!isoStr) return '';
  const timePart = String(isoStr).split('T')[1] || '';
  const [h, m] = timePart.split(':').map(Number);
  if (Number.isNaN(h)) return '';
  const ap = h >= 12 ? 'PM' : 'AM';
  const hh = h % 12 || 12;
  return `${String(hh).padStart(2, '0')}:${String(m || 0).padStart(2, '0')} ${ap}`;
}

/* =========================================================================
   Operational notifications
   ========================================================================= */
const NOTIF_VISTAS_KEY = 'pos_notificaciones_vistas';
const NOTIF_VISTAS_MAX_EDAD_MS = 12 * 60 * 60 * 1000;
let notificacionesVisibles = [];

function leerNotificacionesVistas() {
  try {
    const guardadas = JSON.parse(localStorage.getItem(NOTIF_VISTAS_KEY) || '{}');
    if (!guardadas || typeof guardadas !== 'object') return {};
    const limite = Date.now() - NOTIF_VISTAS_MAX_EDAD_MS;
    const vigentes = {};
    Object.entries(guardadas).forEach(([clave, marca]) => {
      if (Number(marca) >= limite) vigentes[clave] = Number(marca);
    });
    return vigentes;
  } catch (error) {
    return {};
  }
}

function guardarNotificacionesVistas(vistas) {
  try {
    localStorage.setItem(NOTIF_VISTAS_KEY, JSON.stringify(vistas));
  } catch (error) {
    /* sin almacenamiento disponible: se comporta como si nada estuviera visto */
  }
}

function descartarNotificacion(clave) {
  if (!clave) return;
  const vistas = leerNotificacionesVistas();
  vistas[clave] = Date.now();
  guardarNotificacionesVistas(vistas);
}

function limpiarNotificacionesVistas(notificaciones) {
  const vistas = leerNotificacionesVistas();
  notificaciones.forEach(item => {
    if (item?.key) vistas[item.key] = Date.now();
  });
  guardarNotificacionesVistas(vistas);
}

function actualizarContadoresNotificaciones(count) {
  document.querySelectorAll('button[aria-label="Notificaciones"]').forEach(button => {
    let badge = button.querySelector('.notification-count');
    if (!badge) {
      button.querySelector('span.absolute')?.remove();
      badge = document.createElement('span');
      badge.className = 'notification-count';
      button.appendChild(badge);
    }
    badge.textContent = count > 99 ? '99+' : String(count);
    badge.hidden = count === 0;
    button.setAttribute('aria-expanded', String(!document.getElementById('notifications-panel')?.hidden));
    button.setAttribute('aria-haspopup', 'dialog');
  });
}

function renderNotifications(notifications, errors = []) {
  const list = document.getElementById('notifications-list');
  const summary = document.getElementById('notifications-summary');
  if (!list || !summary) return;

  const vistas = leerNotificacionesVistas();
  const visibles = notifications.filter(item => !item.key || !vistas[item.key]);
  notificacionesVisibles = visibles;
  const count = visibles.length;
  const ocultas = notifications.length - count;
  summary.textContent = count
    ? `${count} aviso${count === 1 ? '' : 's'} para revisar${ocultas ? ` · ${ocultas} descartado${ocultas === 1 ? '' : 's'}` : ''}`
    : (ocultas ? 'Sin avisos nuevos · los anteriores están descartados' : 'Todo tranquilo por ahora');
  actualizarContadoresNotificaciones(count);

  const limpiar = document.getElementById('notifications-clear');
  if (limpiar) {
    limpiar.disabled = !notifications.length;
    limpiar.textContent = ocultas === notifications.length && notifications.length
      ? 'Restablecer descartadas'
      : 'Limpiar vistas';
    limpiar.dataset.modo = ocultas === notifications.length && notifications.length ? 'restablecer' : 'limpiar';
  }

  const errorMarkup = errors.map(error => `
    <div class="notification-entry notification-entry-error" role="status">
      <span class="notification-entry-icon material-symbols-outlined" aria-hidden="true">cloud_off</span>
      <span class="notification-entry-copy">
        <strong>${escHtml(error.title)}</strong>
        <span>${escHtml(error.message)}</span>
      </span>
    </div>`).join('');
  const noticesMarkup = visibles.map(item => `
    <div class="notification-entry ${item.urgent ? 'notification-entry-urgent' : ''}" role="button" tabindex="0"
         data-notification-screen="${item.screen}" data-notification-key="${escHtml(item.key || '')}"
         aria-label="${escHtml(item.title)}">
      <span class="notification-entry-icon material-symbols-outlined" aria-hidden="true">${item.icon}</span>
      <span class="notification-entry-copy">
        <strong>${escHtml(item.title)}</strong>
        <span>${escHtml(item.description)}</span>
      </span>
      <span class="material-symbols-outlined notification-entry-arrow" aria-hidden="true">chevron_right</span>
      <button class="notification-entry-dismiss" type="button"
              data-notification-dismiss="${escHtml(item.key || '')}"
              aria-label="Descartar aviso" title="Descartar">
        <span class="material-symbols-outlined" aria-hidden="true">close</span>
      </button>
    </div>`).join('');

  list.innerHTML = errorMarkup + (noticesMarkup || (!errors.length
    ? `<div class="notifications-empty">
         <span class="material-symbols-outlined" aria-hidden="true">task_alt</span>
         <strong>Todo en orden</strong>
         <span>${ocultas ? 'Descartaste los avisos anteriores. Vuelven a aparecer si la situación cambia.' : 'No hay comandas pendientes ni alertas de inventario.'}</span>
       </div>`
    : ''));
}

async function cargarNotificaciones() {
  const list = document.getElementById('notifications-list');
  if (!list || state.notificationsLoading) return;
  state.notificationsLoading = true;
  const refreshButton = document.getElementById('notifications-refresh');
  if (refreshButton) refreshButton.disabled = true;
  list.setAttribute('aria-busy', 'true');
  list.innerHTML = `
    <div class="notifications-loading" role="status">
      <span class="notification-spinner" aria-hidden="true"></span>
      Cargando avisos del turno…
    </div>`;

  const esGestor = ['Administrador', 'Gerente'].includes(state.user?.rol);
  const requests = [
    ['pending', api('/ordenes/?estado=PENDIENTE')],
    ['preparing', api('/ordenes/?estado=PREPARANDO')],
    ['ready', api('/ordenes/?estado=ENTREGADA')],
  ];
  if (esGestor) requests.push(['stock', api('/inventario/insumos/alertas')]);

  const results = await Promise.allSettled(requests.map(([, request]) => request));
  const data = {};
  const errors = [];
  results.forEach((result, index) => {
    const [key] = requests[index];
    if (result.status === 'fulfilled') {
      data[key] = result.value;
    } else {
      const title = key === 'stock' ? 'No se pudo consultar el inventario' : 'No se pudieron consultar las comandas';
      if (!errors.some(error => error.title === title)) errors.push({
        title,
        message: result.reason?.message || 'Intenta actualizar de nuevo.',
      });
    }
  });

  const notifications = [];
  [['pending', 'Nueva comanda', 'schedule'], ['preparing', 'Comanda en preparación', 'soup_kitchen'], ['ready', 'Lista para servir', 'room_service']]
    .forEach(([key, title, icon]) => {
      (data[key] || []).forEach(order => {
        const mesaGrupo = order.mesa_id
          ? state.tables.find(t => t.id === order.mesa_id)
          : null;
        const mesa = order.mesa_id
          ? (mesaGrupo ? textoMesasGrupo(mesaGrupo) : `Mesa ${order.mesa?.numero || order.mesa_id}`)
          : 'Para llevar';
        const minutes = getMinutosTranscurrido(order.fecha_creacion);
        notifications.push({
          screen: 'comandero',
          key: `orden:${key}:${order.id}`,
          title: `${title} #${order.id} · ${mesa}`,
          description: `Hace ${getTiempoTranscurrido(order.fecha_creacion)} · ${order.detalles?.length || 0} artículo${order.detalles?.length === 1 ? '' : 's'}`,
          icon,
          urgent: key !== 'ready' && minutes >= 20,
        });
      });
    });
  (data.stock || []).forEach(item => {
    notifications.push({
      screen: 'inventory',
      key: `stock:${item.id}:${item.cantidad_actual}`,
      title: `Stock bajo: ${item.nombre}`,
      description: `${item.cantidad_actual} ${item.unidad_medida} · mínimo ${item.stock_minimo}`,
      icon: 'inventory_2',
      urgent: Number(item.cantidad_actual) <= 0,
    });
  });
  notifications.sort((a, b) => Number(b.urgent) - Number(a.urgent));

  renderNotifications(notifications, errors);
  list.setAttribute('aria-busy', 'false');
  state.notificationsLoading = false;
  if (refreshButton) refreshButton.disabled = false;
}

function cerrarNotificaciones({ devolverFoco = false } = {}) {
  const panel = document.getElementById('notifications-panel');
  if (!panel || panel.hidden) return;
  panel.hidden = true;
  actualizarContadoresNotificaciones(
    panel.querySelectorAll('.notification-entry[data-notification-screen]').length
  );
  if (devolverFoco) {
    [...document.querySelectorAll('button[aria-label="Notificaciones"]')]
      .find(button => button.offsetParent !== null)
      ?.focus();
  }
}

function alternarNotificaciones() {
  const panel = document.getElementById('notifications-panel');
  if (!panel) return;
  if (!panel.hidden) {
    cerrarNotificaciones();
    return;
  }
  panel.hidden = false;
  actualizarContadoresNotificaciones(panel.querySelectorAll('.notification-entry[data-notification-screen]').length);
  pintarEstadoPush();
  void cargarNotificaciones();
  document.getElementById('notifications-close')?.focus();
}

/* --- Ajustes de avisos: sección plegable ------------------------------- */
const NOTIF_AJUSTES_KEY = 'pos_notif_ajustes_abiertos';

function aplicarAjustesNotificaciones(abierto) {
  const bloque = document.getElementById('notifications-push');
  const boton = document.getElementById('notifications-push-toggle');
  if (!bloque || !boton) return;
  bloque.hidden = !abierto;
  boton.setAttribute('aria-expanded', String(abierto));
  boton.classList.toggle('abierto', abierto);
}

function alternarAjustesNotificaciones() {
  const bloque = document.getElementById('notifications-push');
  if (!bloque) return;
  const abierto = bloque.hidden;
  aplicarAjustesNotificaciones(abierto);
  try {
    localStorage.setItem(NOTIF_AJUSTES_KEY, abierto ? '1' : '0');
  } catch (error) {
    /* sin almacenamiento: el estado solo dura la sesión */
  }
}

/* --- Novedades del sistema --------------------------------------------- */
const NOVEDADES_VISTAS_KEY = 'pos_novedades_vistas';
let novedadesCache = [];

function ultimaNovedadVista() {
  try {
    return localStorage.getItem(NOVEDADES_VISTAS_KEY) || '';
  } catch (error) {
    return '';
  }
}

function marcarNovedadesVistas(version) {
  if (!version) return;
  try {
    localStorage.setItem(NOVEDADES_VISTAS_KEY, version);
  } catch (error) {
    /* sin almacenamiento disponible */
  }
}

function hayNovedadSinVer(ultimaVersion) {
  return Boolean(ultimaVersion) && ultimaVersion !== ultimaNovedadVista();
}

function pintarPuntoNovedades(hayNueva) {
  const boton = document.getElementById('notifications-novedades');
  if (boton) boton.classList.toggle('novedad-pendiente', Boolean(hayNueva));
}

function renderNovedades(novedades, ultimaVersion) {
  const contenedor = document.getElementById('novedades-list');
  if (!contenedor) return;
  const vistas = ultimaNovedadVista();
  if (!novedades.length) {
    contenedor.innerHTML = `
      <p class="novedades-vacio">Todavía no hay novedades publicadas.</p>`;
    return;
  }
  contenedor.innerHTML = novedades.map(item => {
    const esNueva = Boolean(vistas) && item.version === ultimaVersion;
    const fecha = item.publicada_en
      ? new Date(item.publicada_en.replace(' ', 'T')).toLocaleDateString('es-NI', { day: 'numeric', month: 'long' })
      : '';
    const detalle = (item.detalle || []).map(linea => `<li>${escHtml(linea)}</li>`).join('');
    return `
      <article class="novedad-item ${esNueva ? 'novedad-item-nueva' : ''}">
        <div class="novedad-item-cabecera">
          <strong>${escHtml(item.titulo)}</strong>
          ${esNueva ? '<span class="novedad-chip">Nueva</span>' : ''}
        </div>
        <p class="novedad-item-resumen">${escHtml(item.resumen)}</p>
        ${detalle ? `<ul class="novedad-item-detalle">${detalle}</ul>` : ''}
        <span class="novedad-item-fecha">Versión ${escHtml(item.version)}${fecha ? ` · ${escHtml(fecha)}` : ''}</span>
      </article>`;
  }).join('');
}

async function cargarNovedades({ silencioso = true, abrir = false } = {}) {
  try {
    const datos = await api('/novedades/', { silent: silencioso });
    novedadesCache = Array.isArray(datos?.novedades) ? datos.novedades : [];
    const ultima = datos?.ultima_version || '';
    pintarPuntoNovedades(hayNovedadSinVer(ultima));
    if (abrir) {
      renderNovedades(novedadesCache, ultima);
      marcarNovedadesVistas(ultima);
      pintarPuntoNovedades(false);
    }
    return { novedades: novedadesCache, ultima };
  } catch (error) {
    return { novedades: [], ultima: '' };
  }
}

async function abrirNovedades({ auto = false } = {}) {
  const modal = document.getElementById('modal-novedades');
  if (!modal) return;
  modal.classList.add('show');
  const lista = document.getElementById('novedades-list');
  if (lista && !novedadesCache.length) {
    lista.innerHTML = `<p class="novedades-vacio">Cargando novedades…</p>`;
    await cargarNovedades({ silencioso: true });
  }
  const ultima = novedadesCache[0]?.version || '';
  renderNovedades(novedadesCache, ultima);
  marcarNovedadesVistas(ultima);
  pintarPuntoNovedades(false);
  if (!auto) document.getElementById('novedades-entendido')?.focus();
}

function cerrarNovedades() {
  document.getElementById('modal-novedades')?.classList.remove('show');
}

function verificarNovedadesAlEntrar() {
  void cargarNovedades({ silencioso: true }).then(({ novedades, ultima }) => {
    if (!novedades.length) return;
    if (hayNovedadSinVer(ultima)) {
      renderNovedades(novedades, ultima);
      marcarNovedadesVistas(ultima);
      pintarPuntoNovedades(false);
      document.getElementById('modal-novedades')?.classList.add('show');
    }
  });
}

/* =========================================================================
   Web Push — avisos de comandas (cocina ↔ mesero)
   ========================================================================= */
const pushEstado = {
  configuracion: null,
  suscripcion: null,
  registro: null,
  cargando: false,
  avisosFueraDeTurno: true,
  avisosCocina: false,
  avisosMesero: true,
  avisosMeseroTodas: false,
};

function urlBase64ToUint8Array(base64) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const normalizado = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const binario = atob(normalizado);
  const salida = new Uint8Array(binario.length);
  for (let indice = 0; indice < binario.length; indice += 1) {
    salida[indice] = binario.charCodeAt(indice);
  }
  return salida;
}

function pushSoportado() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

function contextoSeguroPush() {
  return window.isSecureContext !== false;
}

function mensajePushNoSoportado() {
  if (!contextoSeguroPush()) {
    return 'Las notificaciones push necesitan una conexión segura: abre el ERP en https:// o en http://localhost.';
  }
  return 'Este navegador no soporta notificaciones push.';
}

async function registrarServiceWorkerPush() {
  if (!('serviceWorker' in navigator)) return null;
  if (pushEstado.registro) return pushEstado.registro;
  try {
    pushEstado.registro = await navigator.serviceWorker.register('/Templates/sw.js', { scope: '/Templates/' });
    if (pushEstado.registro.update) {
      pushEstado.registro.update().catch(() => {});
    }
    return pushEstado.registro;
  } catch (error) {
    console.warn('No se pudo registrar el service worker de push:', error);
    return null;
  }
}

function resumenAvisosPush() {
  const partes = [];
  if (pushEstado.avisosCocina) partes.push('comandas nuevas');
  if (pushEstado.avisosMesero) {
    partes.push(pushEstado.avisosMeseroTodas ? 'todas las comandas listas' : 'tus comandas listas');
  }
  return partes;
}

function pintarEstadoPush() {
  const botones = document.querySelectorAll('[data-push-toggle]');
  const estado = document.getElementById('notifications-push-estado');
  const activo = Boolean(pushEstado.suscripcion);

  const resumen = document.getElementById('notifications-push-resumen');
  if (resumen) {
    const tipos = resumenAvisosPush().length;
    resumen.textContent = !activo
      ? 'Inactivos'
      : (tipos ? `${tipos} tipo${tipos === 1 ? '' : 's'}` : 'Sin tipos');
    resumen.classList.toggle('push-activo', activo && tipos > 0);
  }

  botones.forEach(boton => {
    boton.classList.toggle('push-activo', activo);
    boton.setAttribute('aria-pressed', String(activo));
    const etiqueta = boton.querySelector('[data-push-texto]');
    if (etiqueta) etiqueta.textContent = activo ? 'Avisos activados' : 'Activar avisos';
  });

  const casillas = [
    ['push-avisos-cocina', null, pushEstado.avisosCocina, activo],
    ['push-avisos-mesero', null, pushEstado.avisosMesero, activo],
    ['push-avisos-mesero-todas', 'push-mesero-todas-fila', pushEstado.avisosMeseroTodas, activo && pushEstado.avisosMesero],
    ['push-avisos-fuera-turno', 'push-fuera-turno-fila', pushEstado.avisosFueraDeTurno, activo],
  ];
  casillas.forEach(([casillaId, filaId, valor, habilitada]) => {
    const casilla = document.getElementById(casillaId);
    if (casilla) {
      casilla.checked = Boolean(valor);
      casilla.disabled = !habilitada;
    }
    const fila = filaId ? document.getElementById(filaId) : null;
    if (fila) fila.classList.toggle('push-fuera-turno-off', !habilitada);
  });

  if (!estado) return;
  if (!pushSoportado()) {
    estado.textContent = mensajePushNoSoportado();
    return;
  }
  if (typeof Notification !== 'undefined' && Notification.permission === 'denied') {
    estado.textContent = 'Las notificaciones están bloqueadas: habilítalas en los ajustes del navegador.';
    return;
  }
  if (!activo) {
    estado.textContent = 'Activa los avisos y elige qué comandas quieres recibir.';
    return;
  }
  const partes = resumenAvisosPush();
  if (partes.length === 0) {
    estado.textContent = 'No recibirás avisos de comandas: activa al menos un tipo de aviso.';
    return;
  }
  const detalle = partes.join(' y ');
  estado.textContent = pushEstado.avisosFueraDeTurno
    ? `Recibirás ${detalle} aunque no tengas turno abierto ni la app abierta.`
    : `Recibirás ${detalle} solo mientras tu turno esté abierto.`;
}

function mensajePreferenciaPush(campo, valor) {
  if (campo === 'avisos_cocina') {
    return valor ? 'Ahora recibirás avisos de cocina' : 'Ya no recibirás avisos de cocina';
  }
  if (campo === 'avisos_mesero') {
    return valor
      ? 'Ahora recibirás avisos cuando tus comandas estén listas'
      : 'Ya no recibirás avisos de tus comandas listas';
  }
  if (campo === 'avisos_mesero_todas') {
    return valor
      ? 'Ahora recibirás las comandas listas de todos los meseros'
      : 'Solo recibirás avisos de tus propias comandas listas';
  }
  return valor
    ? 'Recibirás avisos aunque no tengas turno abierto'
    : 'Solo recibirás avisos mientras tengas el turno abierto';
}

async function alternarPreferenciaPush(campo, valor) {
  const mapa = {
    avisos_cocina: 'avisosCocina',
    avisos_mesero: 'avisosMesero',
    avisos_mesero_todas: 'avisosMeseroTodas',
    avisos_fuera_de_turno: 'avisosFueraDeTurno',
  };
  const clave = mapa[campo];
  if (!clave) return;

  const anterior = pushEstado[clave];
  pushEstado[clave] = Boolean(valor);
  if (campo === 'avisos_mesero' && !valor) pushEstado.avisosMeseroTodas = false;
  pintarEstadoPush();

  try {
    const respuesta = await api('/push/preferencias', {
      method: 'PATCH',
      body: JSON.stringify({ [campo]: Boolean(valor) }),
      silent: true,
    });
    if (respuesta) {
      pushEstado.avisosCocina = Boolean(respuesta.avisos_cocina);
      pushEstado.avisosMesero = Boolean(respuesta.avisos_mesero);
      pushEstado.avisosMeseroTodas = Boolean(respuesta.avisos_mesero_todas);
      pushEstado.avisosFueraDeTurno = Boolean(respuesta.avisos_fuera_de_turno);
    }
    pintarEstadoPush();
    showToast(mensajePreferenciaPush(campo, Boolean(valor)));
  } catch (error) {
    console.error(error);
    pushEstado[clave] = anterior;
    pintarEstadoPush();
    showToast('No se pudo guardar la preferencia de avisos', 'error');
  }
}

function alternarAvisosFueraDeTurno(activado) {
  return alternarPreferenciaPush('avisos_fuera_de_turno', activado);
}

async function activarNotificacionesPush() {
  if (pushEstado.cargando) return;
  if (!pushSoportado()) {
    showToast(mensajePushNoSoportado(), 'warning', 6000);
    return;
  }
  pushEstado.cargando = true;
  try {
    const registro = await registrarServiceWorkerPush();
    if (!registro) throw new Error('No se pudo registrar el servicio de notificaciones');

    let configuracion = pushEstado.configuracion;
    if (!configuracion) {
      configuracion = await api('/push/config', { silent: true });
      pushEstado.configuracion = configuracion;
    }
    if (!configuracion?.public_key) {
      throw new Error('El servidor no tiene habilitadas las notificaciones push');
    }

    const permiso = await Notification.requestPermission();
    if (permiso !== 'granted') {
      showToast('No se otorgó permiso para enviar notificaciones', 'warning');
      pintarEstadoPush();
      return;
    }

    let suscripcion = await registro.pushManager.getSubscription();
    if (!suscripcion) {
      suscripcion = await registro.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(configuracion.public_key),
      });
    }

    const datos = suscripcion.toJSON();
    await api('/push/subscribe', {
      method: 'POST',
      body: JSON.stringify({ endpoint: datos.endpoint, keys: datos.keys }),
      silent: true,
    });

    pushEstado.suscripcion = suscripcion;
    pintarEstadoPush();
    if (pushEstado.avisosCocina || pushEstado.avisosMesero) {
      showToast('Notificaciones activadas en este dispositivo');
    } else {
      showToast('Avisos activados: elige qué comandas quieres recibir', 'warning', 6000);
    }
  } catch (error) {
    console.error(error);
    showToast(error?.message || 'No se pudieron activar las notificaciones', 'error');
    pintarEstadoPush();
  } finally {
    pushEstado.cargando = false;
  }
}

async function desactivarNotificacionesPush() {
  const suscripcion = pushEstado.suscripcion;
  if (!suscripcion) return;
  try {
    const endpoint = suscripcion.endpoint;
    await suscripcion.unsubscribe();
    await api('/push/unsubscribe', {
      method: 'POST',
      body: JSON.stringify({ endpoint }),
      silent: true,
    });
    pushEstado.suscripcion = null;
    pintarEstadoPush();
    showToast('Notificaciones desactivadas en este dispositivo');
  } catch (error) {
    console.error(error);
    showToast(error?.message || 'No se pudieron desactivar las notificaciones', 'error');
  }
}

function alternarNotificacionesPush() {
  if (pushEstado.suscripcion) {
    void desactivarNotificacionesPush();
  } else {
    void activarNotificacionesPush();
  }
}

async function sincronizarEstadoPush() {
  if (!pushSoportado()) {
    pintarEstadoPush();
    return;
  }
  try {
    const preferencias = await api('/push/preferencias', { silent: true });
    if (preferencias) {
      pushEstado.avisosFueraDeTurno = Boolean(preferencias.avisos_fuera_de_turno);
      pushEstado.avisosCocina = Boolean(preferencias.avisos_cocina);
      pushEstado.avisosMesero = Boolean(preferencias.avisos_mesero);
      pushEstado.avisosMeseroTodas = Boolean(preferencias.avisos_mesero_todas);
    }
  } catch (error) {
    console.warn('No se pudo leer la preferencia de avisos push:', error);
  }
  try {
    const registro = await registrarServiceWorkerPush();
    if (!registro) {
      pintarEstadoPush();
      return;
    }
    const suscripcion = await registro.pushManager.getSubscription();
    pushEstado.suscripcion = suscripcion || null;
    if (suscripcion) {
      const datos = suscripcion.toJSON();
      await api('/push/subscribe', {
        method: 'POST',
        body: JSON.stringify({ endpoint: datos.endpoint, keys: datos.keys }),
        silent: true,
      });
    }
  } catch (error) {
    console.warn('No se pudo sincronizar el estado de las notificaciones push:', error);
  }
  pintarEstadoPush();
}

/* =========================================================================
   Destinos por URL (enlace profundo desde una notificación)
   La URL pública del ERP es única y no cambia: los parámetros de destino
   se leen una sola vez y se limpian de la barra de direcciones.
   ========================================================================= */
const DESTINO_URL = (() => {
  try {
    const params = new URLSearchParams(window.location.search);
    return {
      pantalla: params.get('pantalla'),
      mesa: params.get('mesa'),
      estudio: params.get('estudio'),
      novedades: params.get('novedades'),
    };
  } catch (error) {
    return { pantalla: null, mesa: null, estudio: null, novedades: null };
  }
})();

function limpiarUrlDestino() {
  try {
    if (!window.location.search) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('pantalla');
    url.searchParams.delete('mesa');
    url.searchParams.delete('estudio');
    url.searchParams.delete('novedades');
    window.history.replaceState({}, document.title, url.pathname + url.search + url.hash);
  } catch (error) {
    /* si el navegador no deja limpiar la URL, el destino sigue funcionando */
  }
}

limpiarUrlDestino();

async function aplicarDestino(pantalla, mesa, estudio, novedades) {
  const estudioId = parseInt(estudio, 10);
  state.pendingEstudioId = Number.isFinite(estudioId) ? estudioId : null;
  const destino = (pantalla && document.getElementById(`screen-${pantalla}`))
    ? pantalla
    : (esUsuarioCocina() ? 'comandero' : 'salon');
  navigateTo(destino);

  if (novedades === '1') {
    await abrirNovedades({ auto: true });
    return;
  }

  if (!mesa) return;
  const mesaId = parseInt(mesa, 10);
  if (!Number.isFinite(mesaId)) return;
  await loadTables();
  navigateTo('salon');
  openDetalleMesaOcupada(mesaId);
}

function aplicarDestinoSolicitado() {
  return aplicarDestino(DESTINO_URL.pantalla, DESTINO_URL.mesa, DESTINO_URL.estudio, DESTINO_URL.novedades);
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (evento) => {
    const datos = evento.data || {};
    if (datos.tipo !== 'destino') return;
    void aplicarDestino(datos.pantalla, datos.mesa, datos.estudio, datos.novedades);
  });
}

/* =========================================================================
   API Helpers
   ========================================================================= */
const ERRORES_SESION = ['Sesión expirada', 'TURNO_DESHABILITADO', 'USUARIO_DESACTIVADO'];
const ERROR_INTERNO = 'ERROR_INTERNO';

function _jwtExpirado(token) {
  if (!token) return false;
  try {
    const payload = JSON.parse(atob(token.split('.')[1]));
    return typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now();
  } catch {
    return false;
  }
}

async function api(endpoint, options = {}) {
  const isFormData = options.body instanceof FormData;
  const headers = { ...options.headers };
  if (state.token) headers['Authorization'] = `Bearer ${state.token}`;
  if (!isFormData && headers['Content-Type'] === undefined) {
    headers['Content-Type'] = 'application/json';
  }
  Object.keys(headers).forEach(k => { if (headers[k] === undefined) delete headers[k]; });

  const forzarCierreSesion = (err) => {
    if (err.detail === 'TURNO_DESHABILITADO') {
      showToast('Tu turno ha sido finalizado/deshabilitado por gerencia.', 'error', 5000);
      logout();
      return new Error('TURNO_DESHABILITADO');
    }
    if (err.detail === 'USUARIO_DESACTIVADO') {
      showToast('Tu usuario fue desactivado. Contacta a gerencia.', 'error', 5000);
      logout();
      return new Error('USUARIO_DESACTIVADO');
    }
    return null;
  };

  try {
    const res = await fetch(`${API_BASE}${endpoint}`, {
      ...options,
      headers,
      cache: 'no-store',
    });
    if (!res.ok) {
      if (res.status >= 500) {
        let errDetail = 'Error interno del servidor';
        try {
          const err = await res.json();
          if (err && err.detail) {
            errDetail = typeof err.detail === 'string' ? err.detail : JSON.stringify(err.detail);
          }
        } catch {
          const raw = await res.text().catch(() => '');
          if (raw) errDetail = raw.slice(0, 500);
        }
        if (!options.silent) {
          showToast(errDetail, 'error', 6000);
        }
        throw new Error(errDetail);
      }
      let err;
      try {
        err = await res.json();
      } catch {
        const raw = await res.text().catch(() => '');
        err = { detail: `Error del servidor (HTTP ${res.status})${raw ? `: ${raw.slice(0, 200)}` : ''}` };
      }
      // 401: solo cierra sesión si el 401 es REALMENTE de nuestra API (JSON con
      // `detail`) o si el token ya expiró localmente. Portales cautivos/proxies
      // del WiFi también responden 401 con HTML → se trata como pérdida de
      // conexión (sin logout) para no matar la sesión durante una caída.
      if (res.status === 401 && !endpoint.startsWith('/auth/login')) {
        const esApiPropia = err && typeof err.detail === 'string' && err.detail.length > 0;
        if (esApiPropia || _jwtExpirado(state.token)) {
          logout();
          throw new Error('Sesión expirada');
        }
        throw new Error('SIN_CONEXION');
      }
      const sesion = forzarCierreSesion(err);
      if (sesion) throw sesion;
      let msg = err.detail || `Error ${res.status}`;
      if (Array.isArray(msg)) {
        msg = msg.map(e => e.msg || JSON.stringify(e)).join('; ');
      }
      throw new Error(msg);
    }
    return res.status === 204 ? null : await res.json();
  } catch (e) {
    const esRed = e.name === 'TypeError'
      || e.message === 'SIN_CONEXION'
      || /fetch|network|load failed|net::/i.test(e.message || '');
    if (!options.silent) {
      if (esRed) {
        showToast('Sin conexión a internet — reintentando…', 'error');
      } else if (!ERRORES_SESION.includes(e.message) && e.message !== ERROR_INTERNO) {
        showToast(e.message, 'error');
      }
    }
    throw e;
  }
}

/* =========================================================================
   Toast
   ========================================================================= */
function showToast(message, type = 'success', duration = 3000) {
  const t = document.getElementById('toast');
  t.textContent = type === 'success' ? `✓ ${message}` : `✗ ${message}`;
  t.className = `toast ${type} show`;
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove('show'), duration);
}

/* =========================================================================
   Tema claro / oscuro
   ========================================================================= */
const TEMA_KEY = 'pos_tema';

function temaActual() {
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

function temaPreferido() {
  try {
    const guardado = localStorage.getItem(TEMA_KEY);
    if (guardado === 'dark' || guardado === 'light') return guardado;
  } catch (e) {}
  return (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
}

function colorTema(variable) {
  return getComputedStyle(document.documentElement).getPropertyValue(variable).trim();
}

function aplicarTema(tema, guardar = true) {
  const raiz = document.documentElement;
  if (tema === 'dark') raiz.setAttribute('data-theme', 'dark');
  else raiz.removeAttribute('data-theme');
  if (guardar) {
    try { localStorage.setItem(TEMA_KEY, tema); } catch (e) {}
  }
  pintarEstadoTema();
  actualizarMetaTema();
  actualizarGraficosTema();
}

function alternarTema() {
  aplicarTema(temaActual() === 'dark' ? 'light' : 'dark');
}

function pintarEstadoTema() {
  const oscuro = temaActual() === 'dark';
  document.querySelectorAll('[data-tema-toggle]').forEach(boton => {
    boton.setAttribute('aria-pressed', String(oscuro));
    boton.setAttribute('aria-label', oscuro ? 'Activar modo claro' : 'Activar modo oscuro');
    boton.setAttribute('title', oscuro ? 'Activar modo claro' : 'Activar modo oscuro');
    const icono = boton.querySelector('[data-tema-icono]');
    if (icono) icono.textContent = oscuro ? 'light_mode' : 'dark_mode';
    const etiqueta = boton.querySelector('[data-tema-texto]');
    if (etiqueta) etiqueta.textContent = oscuro ? 'Modo claro' : 'Modo oscuro';
  });
}

function actualizarMetaTema() {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', temaActual() === 'dark' ? '#0b1220' : '#0D233A');
}

function actualizarGraficosTema() {
  if (typeof Chart === 'undefined') return;
  const oscuro = temaActual() === 'dark';
  Chart.defaults.color = oscuro ? '#a3b6ca' : '#475569';
  Chart.defaults.borderColor = colorTema('--border-light') || (oscuro ? '#33465c' : '#e2e8f0');
  if (pieChartInstance && pieChartInstance.data?.datasets?.[0]) {
    pieChartInstance.data.datasets[0].borderColor = colorTema('--bg-card') || (oscuro ? '#232a36' : '#ffffff');
    pieChartInstance.update();
  }
  if (barChartInstance) barChartInstance.update();
}

function iniciarTema() {
  pintarEstadoTema();
  actualizarMetaTema();
  document.querySelectorAll('[data-tema-toggle]').forEach(boton => {
    boton.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      alternarTema();
    });
  });
  if (window.matchMedia) {
    const consulta = window.matchMedia('(prefers-color-scheme: dark)');
    const alCambiar = () => {
      let guardado = null;
      try { guardado = localStorage.getItem(TEMA_KEY); } catch (e) {}
      if (guardado === 'dark' || guardado === 'light') return;
      aplicarTema(consulta.matches ? 'dark' : 'light', false);
    };
    if (consulta.addEventListener) consulta.addEventListener('change', alCambiar);
    else if (consulta.addListener) consulta.addListener(alCambiar);
  }
}

/* =========================================================================
   Shell Visibility
   ========================================================================= */
function showLogin() {
  document.getElementById('app-shell').classList.remove('visible');
  document.getElementById('screen-login').classList.add('active');
}

function showApp() {
  document.getElementById('screen-login').classList.remove('active');
  document.getElementById('app-shell').classList.add('visible');
}

/* =========================================================================
   Navigation (SPA)
   ========================================================================= */
function navigateTo(screenId) {
  if (state.fusionSeleccionando && screenId !== 'salon') {
    cancelarSeleccionFusionEnMapa();
  }
  if (state.user && !puedeVerPantalla(screenId)) {
    showToast('No tienes permiso para acceder a esta pantalla', 'warning');
    screenId = 'salon';
  }
  if (state.currentScreen === 'cameras' && screenId !== 'cameras') {
    void cerrarTodasCamaras();
  }
  // Guardar pantalla actual antes de cambiar (para volver en caso de error)
  state.previousScreen = state.currentScreen;
  document.querySelectorAll('.main-content .screen').forEach(s => s.classList.remove('active'));
  const target = document.getElementById(`screen-${screenId}`);
  if (target) target.classList.add('active');

  document.querySelectorAll('.sidebar-nav .nav-item').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.screen === screenId);
  });

  // Sync bottom nav active state
  document.querySelectorAll('.bottom-nav-item').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.screen === screenId);
  });

  state.currentScreen = screenId;

  // Close mobile sidebar if open
  document.getElementById('sidebar')?.classList.remove('open');
  document.getElementById('sidebar-backdrop')?.classList.remove('show');
  document.getElementById('sidebar-toggle')?.classList.remove('open');

  if (screenId === 'salon') loadTables();
  if (screenId === 'comandero') loadCocinaOrdenes();
  if (screenId === 'menu-view') loadMenuBrowse();
  if (screenId === 'menu-mgmt') loadMenuManagement();
  if (screenId === 'inventory') loadInventory();
  if (screenId === 'personal') loadPersonal();
  if (screenId === 'cuenta') {
    const verCierre = tienePermiso('caja_cerrar');
    const verReportes = tienePermiso('reportes_ver');
    const verAuditoria = tienePermiso('auditoria_ver');
    const meseroPanel = document.getElementById('ventas-dia-panel');
    if (meseroPanel) meseroPanel.style.display = verCierre ? 'none' : 'block';
    loadHistorialOrdenesDia(verCierre ? 'gestor' : 'mesero');
    if (verCierre) loadCierreAutomatico();
    if (verReportes) loadCierreReportes('diario');
    if (verReportes) prepararHistorialMensual();
    if (verAuditoria) { state.auditOffset = 0; loadAuditoria(); }
    if (!verCierre && !verReportes) loadVentasDia();
  }
  if (screenId === 'gastos') { state.activeGastoFilter = null; loadGastos(); }
  if (screenId === 'descuentos') loadDescuentos();
  if (screenId === 'auditoria') { state.auditOffset = 0; loadAuditoria(); }
  if (screenId === 'calendario') loadCalendario();
  if (screenId === 'cameras') loadCameras();
  if (screenId === 'estudio-mercado') loadEstudioMercado();
  if (screenId === 'backups') loadBackups();
}

/* =========================================================================
   Cameras
   ========================================================================= */
function cameraEsGestor() {
  return ['Administrador', 'Gerente'].includes(state.user?.rol);
}

function formatearBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / (1024 ** index)).toFixed(index ? 1 : 0)} ${units[index]}`;
}

async function loadCameras() {
  const grid = document.getElementById('camera-grid');
  if (!grid) return;
  grid.innerHTML = '<div class="camera-empty">Cargando cámaras…</div>';
  try {
    const [cameras, clips] = await Promise.all([
      api('/cameras/'),
      api('/cameras/clips'),
    ]);
    state.cameras = cameras;
    state.cameraClips = clips;
    if (cameraEsGestor()) {
      const [usersResult, storageResult] = await Promise.allSettled([
        api('/cameras/eligible-users'),
        api('/cameras/storage'),
      ]);
      state.cameraUsers = usersResult.status === 'fulfilled' ? usersResult.value : [];
      if (usersResult.status === 'rejected') {
        showToast(`No se pudieron cargar los usuarios para permisos: ${usersResult.reason.message}`, 'error');
      }
      if (storageResult.status === 'fulfilled') {
        renderCameraStorage(storageResult.value);
      } else {
        const storage = document.getElementById('camera-storage-status');
        if (storage) storage.textContent = `No se pudo consultar el almacenamiento: ${storageResult.reason.message}`;
      }
    } else {
      state.cameraUsers = [];
    }
    renderCameras();
  } catch {
    grid.innerHTML = '<div class="camera-empty">No se pudieron cargar las cámaras. Revisa tu conexión y vuelve a intentarlo.</div>';
  }
}

function renderCameraStorage(storage) {
  const target = document.getElementById('camera-storage-status');
  if (!target) return;
  const total = Number(storage.bytes_totales) || 0;
  const used = Number(storage.bytes_usados) || 0;
  const free = Number(storage.bytes_libres) || 0;
  const usedPercent = total > 0 ? Math.min(100, Math.max(0, (used / total) * 100)) : 0;
  target.innerHTML = `<div class="camera-storage-copy">
      <span class="camera-storage-icon"><span class="material-symbols-outlined">cloud_done</span></span>
      <div><strong>Almacenamiento de clips</strong><span>${storage.clips} momentos guardados · ${formatearBytes(used)} utilizados</span></div>
    </div>
    <div class="camera-storage-capacity">
      <div class="camera-storage-capacity-label"><span>Espacio disponible</span><strong>${formatearBytes(free)}</strong></div>
      <div class="camera-storage-track" role="progressbar" aria-label="Espacio utilizado" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(usedPercent)}"><span style="width:${usedPercent}%"></span></div>
    </div>`;
}

function updateCameraStats() {
  const totalStat = document.getElementById('camera-stat-total');
  const activeStat = document.getElementById('camera-stat-active');
  const clipsStat = document.getElementById('camera-stat-clips');
  if (totalStat) totalStat.textContent = state.cameras.length;
  if (activeStat) activeStat.textContent = state.cameras.filter(camera => camera.activa).length;
  if (clipsStat) clipsStat.textContent = state.cameraClips.length;
}

function renderCameras() {
  const grid = document.getElementById('camera-grid');
  if (!grid) return;
  updateCameraStats();
  if (!state.cameras.length) {
    grid.innerHTML = cameraEsGestor()
      ? '<div class="camera-empty"><span class="camera-empty-icon"><span class="material-symbols-outlined">videocam_off</span></span><strong>Aún no hay cámaras</strong><span>Configura el puente seguro y agrega tu primera cámara para comenzar el monitoreo.</span></div>'
      : '<div class="camera-empty"><span class="camera-empty-icon"><span class="material-symbols-outlined">lock</span></span><strong>No tienes cámaras asignadas</strong><span>Solicita a Gerencia acceso a las cámaras que necesitas consultar.</span></div>';
    return;
  }
  grid.innerHTML = state.cameras.map(camera => {
    const clips = state.cameraClips.filter(clip => clip.camara_id === camera.id);
    const users = cameraEsGestor()
      ? `<details class="camera-access"><summary><span class="material-symbols-outlined">group</span><span>Acceso del equipo</span><span class="camera-access-count">${camera.usuario_ids.length}</span><span class="material-symbols-outlined camera-access-chevron">expand_more</span></summary>
        <p class="camera-access-hint">Selecciona los vendedores que podrán ver esta cámara.</p>
        <div class="camera-user-list">${state.cameraUsers.length
          ? state.cameraUsers.map(user => `<label><input type="checkbox" data-camera-access="${camera.id}" value="${user.id}" ${camera.usuario_ids.includes(user.id) ? 'checked' : ''}>
              <span>${escHtml(user.nombre_completo)} <small>@${escHtml(user.username)}</small></span></label>`).join('')
          : '<p>No hay vendedores activos para autorizar.</p>'}
        </div>
        <button type="button" class="camera-secondary-btn camera-save-access" onclick="guardarAccesosCamara(${camera.id})"><span class="material-symbols-outlined">save</span> Guardar accesos</button>
      </details>
      <div class="camera-admin-actions">
        <button type="button" class="camera-secondary-btn" onclick="editarCamara(${camera.id})"><span class="material-symbols-outlined">edit</span> Editar</button>
        <button type="button" class="camera-secondary-btn ${camera.activa ? 'camera-disable-action' : ''}" onclick="cambiarEstadoCamara(${camera.id}, ${!camera.activa})"><span class="material-symbols-outlined">${camera.activa ? 'videocam_off' : 'videocam'}</span> ${camera.activa ? 'Desactivar' : 'Activar'}</button>
      </div>`
      : '';
    return `<article class="camera-card" data-camera-card="${camera.id}">
      <div class="camera-card-heading">
      <div class="camera-card-title">
        <span class="camera-card-icon"><span class="material-symbols-outlined">videocam</span></span>
        <div><h3>${escHtml(camera.nombre)}</h3><p><span class="material-symbols-outlined">link</span> ${escHtml(camera.slug)}</p></div>
      </div>
      <span class="camera-state ${camera.activa ? 'is-active' : 'is-disabled'}"><i></i>${camera.activa ? 'Activa' : 'Desactivada'}</span>
      </div>
      <div class="camera-feed${state.cameraPeers.has(camera.id) ? ' is-live' : ''}" id="camera-feed-${camera.id}">
      <div class="camera-feed-placeholder" id="camera-placeholder-${camera.id}">
        <span class="camera-feed-placeholder-icon"><span class="material-symbols-outlined">${camera.activa && camera.stream_url ? 'videocam' : 'videocam_off'}</span></span>
        <strong>${!camera.activa ? 'Cámara desactivada' : camera.stream_url ? 'Vista en espera' : 'Puente pendiente de configurar'}</strong>
        <span>${!camera.activa ? 'Actívala para volver a conectarla.' : camera.stream_url ? 'Conéctate para iniciar la transmisión en vivo.' : 'Configura CAMERA_BRIDGE_BASE_URL para habilitar el video.'}</span>
      </div>
      <video id="camera-video-${camera.id}" class="camera-video" controls autoplay muted playsinline hidden></video>
      <span class="camera-live-badge" id="camera-live-${camera.id}" hidden><i></i> EN VIVO</span>
      </div>
      <div class="camera-stream-row"><span class="material-symbols-outlined">sensors</span><p class="camera-stream-status" id="camera-status-${camera.id}" aria-live="polite">${!camera.activa ? 'Cámara desactivada' : camera.stream_url ? 'Lista para conectar' : 'Puente sin configurar'}</p></div>
      <div class="camera-actions">
      ${camera.activa && camera.stream_url
        ? `<button type="button" class="camera-primary-btn" id="camera-connect-${camera.id}" onclick="conectarCamara(${camera.id})"><span class="material-symbols-outlined">play_arrow</span> Ver en vivo</button>
           <button type="button" class="camera-secondary-btn" id="camera-record-${camera.id}" onclick="alternarGrabacionCamara(${camera.id})" disabled><span class="material-symbols-outlined">radio_button_checked</span> Grabar momento</button>
           <button type="button" class="camera-secondary-btn camera-disconnect-btn" id="camera-disconnect-${camera.id}" onclick="desconectarCamara(${camera.id})" hidden><span class="material-symbols-outlined">stop</span> Desconectar</button>`
        : ''}
      </div>
      ${users}
      ${cameraClipsMarkup(clips)}
    </article>`;
  }).join('');
}

function cameraClipsMarkup(clips) {
  return `<section class="camera-clips"><h3>Momentos guardados <span>(${clips.length})</span></h3>
    ${clips.length ? `<ul>${clips.map(clip => {
      const puedeEliminar = cameraEsGestor() || clip.usuario_nombre === state.user?.username;
      return `<li><div><strong>${escHtml(new Date(clip.creado_en).toLocaleString('es-NI'))}</strong>
          <small>${escHtml(clip.usuario_nombre)} · ${formatearBytes(clip.bytes_guardados)}</small></div>
        <div class="camera-clip-actions">
          <button type="button" class="camera-secondary-btn" onclick="verClipCamara('${escHtml(clip.id)}')"><span class="material-symbols-outlined">play_arrow</span> Ver</button>
          ${puedeEliminar ? `<button type="button" class="camera-danger-btn" onclick="eliminarClipCamara('${escHtml(clip.id)}')"><span class="material-symbols-outlined">delete</span> Borrar</button>` : ''}
        </div></li>`;
    }).join('')}</ul>` : '<p class="camera-clips-empty">Todavía no hay momentos guardados. Conéctate y pulsa “Grabar momento” para conservar uno.</p>'}
  </section>`;
}

async function guardarCamara(event) {
  event.preventDefault();
  const cameraId = document.getElementById('camera-id').value;
  const nombre = document.getElementById('camera-name').value.trim();
  const slug = document.getElementById('camera-slug').value.trim().toLowerCase();
  try {
    if (cameraId && state.cameraPeers.has(Number(cameraId))) {
      await desconectarCamara(Number(cameraId));
    }
    await api(cameraId ? `/cameras/${cameraId}` : '/cameras/', {
      method: cameraId ? 'PATCH' : 'POST',
      body: JSON.stringify({ nombre, slug }),
    });
    resetCameraForm();
    showToast(cameraId ? 'Cámara actualizada' : 'Cámara agregada');
    await loadCameras();
  } catch { /* api() shows the error */ }
}

function editarCamara(cameraId) {
  const camera = state.cameras.find(item => item.id === cameraId);
  if (!camera) return showToast('Cámara no encontrada', 'error');
  document.getElementById('camera-id').value = camera.id;
  document.getElementById('camera-name').value = camera.nombre;
  document.getElementById('camera-slug').value = camera.slug;
  document.getElementById('camera-form-title').textContent = `Editar cámara: ${camera.nombre}`;
  document.getElementById('camera-submit').textContent = 'Guardar cambios';
  document.getElementById('camera-cancel-edit').hidden = false;
  document.getElementById('camera-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function resetCameraForm() {
  document.getElementById('camera-form').reset();
  document.getElementById('camera-id').value = '';
  document.getElementById('camera-form-title').textContent = 'Configurar una cámara';
  document.getElementById('camera-submit').textContent = 'Agregar cámara';
  document.getElementById('camera-cancel-edit').hidden = true;
}

async function guardarAccesosCamara(cameraId) {
  const usuario_ids = [...document.querySelectorAll(`[data-camera-access="${cameraId}"]:checked`)]
    .map(input => Number(input.value));
  try {
    await api(`/cameras/${cameraId}/access`, {
      method: 'PUT',
      body: JSON.stringify({ usuario_ids }),
    });
    showToast('Accesos actualizados');
    await loadCameras();
  } catch { /* api() shows the error */ }
}

async function cambiarEstadoCamara(cameraId, activa) {
  const accion = activa ? 'activar' : 'desactivar';
  if (!confirm(`¿Deseas ${accion} esta cámara?`)) return;
  try {
    await api(`/cameras/${cameraId}`, {
      method: 'PATCH',
      body: JSON.stringify({ activa }),
    });
    if (!activa) await desconectarCamara(cameraId);
    showToast(`Cámara ${activa ? 'activada' : 'desactivada'}`);
    await loadCameras();
  } catch { /* api() shows the error */ }
}

function setCameraStatus(cameraId, message, isError = false) {
  const target = document.getElementById(`camera-status-${cameraId}`);
  if (target) {
    target.textContent = message;
    target.classList.toggle('is-error', isError);
  }
  const isLive = message === 'En vivo';
  const feed = document.getElementById(`camera-feed-${cameraId}`);
  const liveBadge = document.getElementById(`camera-live-${cameraId}`);
  const placeholder = document.getElementById(`camera-placeholder-${cameraId}`);
  if (feed) feed.classList.toggle('is-live', isLive);
  if (liveBadge) liveBadge.hidden = !isLive;
  if (placeholder && isLive) placeholder.hidden = true;
  if (placeholder && !isLive && !state.cameraPeers.has(cameraId)) placeholder.hidden = false;
}

function esperarFinIce(peer) {
  if (peer.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise(resolve => {
    const terminar = () => {
      clearTimeout(timeout);
      peer.removeEventListener('icegatheringstatechange', alCambiar);
      resolve();
    };
    const alCambiar = () => {
      if (peer.iceGatheringState === 'complete') {
        terminar();
      }
    };
    const timeout = setTimeout(terminar, 8000);
    peer.addEventListener('icegatheringstatechange', alCambiar);
    alCambiar();
  });
}

async function conectarCamara(cameraId) {
  const camera = state.cameras.find(item => item.id === cameraId);
  if (!camera?.stream_url || !camera.activa) return;
  if (state.cameraPeers.has(cameraId)) return;
  const video = document.getElementById(`camera-video-${cameraId}`);
  const connectButton = document.getElementById(`camera-connect-${cameraId}`);
  try {
    setCameraStatus(cameraId, 'Conectando al puente…');
    connectButton.disabled = true;
    const streamToken = await api(`/cameras/${cameraId}/stream-token`, { method: 'POST' });
    const authorization = `Basic ${btoa(`${camera.slug}:${streamToken.token}`)}`;
    const peer = new RTCPeerConnection({ iceServers: streamToken.ice_servers });
    const connection = { peer, authorization, resourceUrl: null, stream: null };
    state.cameraPeers.set(cameraId, connection);
    peer.ontrack = event => {
      const stream = event.streams[0] || new MediaStream([event.track]);
      connection.stream = stream;
      video.srcObject = stream;
      video.hidden = false;
      const placeholder = document.getElementById(`camera-placeholder-${cameraId}`);
      if (placeholder) placeholder.hidden = true;
      document.getElementById(`camera-record-${cameraId}`).disabled = false;
      setCameraStatus(cameraId, 'En vivo');
    };
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === 'failed' || peer.connectionState === 'disconnected') {
        setCameraStatus(cameraId, 'Conexión interrumpida. Verifica el puente y la red.', true);
      }
    };
    peer.addTransceiver('video', { direction: 'recvonly' });
    await peer.setLocalDescription(await peer.createOffer());
    await esperarFinIce(peer);
    const response = await fetch(camera.stream_url, {
      method: 'POST',
      headers: {
        Authorization: authorization,
        'Content-Type': 'application/sdp',
        Accept: 'application/sdp',
      },
      body: peer.localDescription.sdp,
    });
    if (!response.ok) {
      throw new Error(`El puente rechazó la conexión (HTTP ${response.status})`);
    }
    const answer = await response.text();
    const location = response.headers.get('Location');
    if (!location) {
      throw new Error('El puente no expuso la cabecera Location necesaria para cerrar la sesión WHEP');
    }
    const resourceUrl = new URL(location, camera.stream_url);
    if (resourceUrl.origin !== new URL(camera.stream_url).origin) {
      throw new Error('El puente devolvió una URL de sesión en otro origen');
    }
    connection.resourceUrl = resourceUrl.toString();
    await peer.setRemoteDescription({ type: 'answer', sdp: answer });
    document.getElementById(`camera-disconnect-${cameraId}`).hidden = false;
  } catch (error) {
    await desconectarCamara(cameraId, false);
    setCameraStatus(cameraId, error.message || 'No se pudo conectar al puente', true);
    showToast(error.message || 'No se pudo conectar al puente', 'error', 5000);
  } finally {
    const button = document.getElementById(`camera-connect-${cameraId}`);
    if (button) button.disabled = state.cameraPeers.has(cameraId);
  }
}

function mimeGrabacionDisponible() {
  if (typeof MediaRecorder === 'undefined') return '';
  return [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
    'video/mp4',
  ].find(type => MediaRecorder.isTypeSupported(type)) || '';
}

async function alternarGrabacionCamara(cameraId) {
  if (state.cameraRecordings.has(cameraId)) {
    await detenerGrabacionCamara(cameraId);
  } else {
    await iniciarGrabacionCamara(cameraId);
  }
}

async function iniciarGrabacionCamara(cameraId) {
  const connection = state.cameraPeers.get(cameraId);
  if (!connection?.stream) return showToast('Conecta la cámara antes de grabar', 'warning');
  const mimeType = mimeGrabacionDisponible();
  if (!mimeType) return showToast('Este navegador no permite grabar video', 'error');
  let clip;
  let recording;
  try {
    clip = await api(`/cameras/${cameraId}/clips`, {
      method: 'POST',
      body: JSON.stringify({ mime_type: mimeType }),
    });
    const recorder = new MediaRecorder(connection.stream, { mimeType });
    const authHeaders = { Authorization: `Bearer ${state.token}` };
    let resolveFinished;
    recording = {
      clipId: clip.id,
      recorder,
      sequence: 0,
      uploadQueue: Promise.resolve(),
      authHeaders,
      finished: new Promise(resolve => { resolveFinished = resolve; }),
    };
    state.cameraRecordings.set(cameraId, recording);
    recorder.ondataavailable = event => {
      if (!event.data.size || recording.error) return;
      const sequence = recording.sequence++;
      recording.uploadQueue = recording.uploadQueue.then(() => api(
        `/cameras/${cameraId}/clips/${recording.clipId}/chunks/${sequence}`,
        {
          method: 'PUT',
          headers: { ...authHeaders, 'Content-Type': 'application/octet-stream' },
          body: event.data,
          silent: true,
        },
      )).catch(error => {
        recording.error = error;
        showToast(`La grabación se interrumpió: ${error.message}`, 'error', 6000);
        if (recorder.state === 'recording') recorder.stop();
      });
    };
    recorder.onstop = async () => {
      try {
        if (recording.error) throw recording.error;
        await recording.uploadQueue;
        await api(`/cameras/${cameraId}/clips/${recording.clipId}/finish`, {
          method: 'POST',
          headers: authHeaders,
          silent: true,
        });
        showToast('Clip guardado; se conservará 7 días');
      } catch (error) {
        try {
          await api(`/cameras/clips/${recording.clipId}`, {
            method: 'DELETE',
            headers: authHeaders,
            silent: true,
          });
        } catch (deleteError) {
          showToast(`No se pudo finalizar ni limpiar el clip: ${deleteError.message}`, 'error', 6000);
        }
        if (!recording.error) {
          showToast(`No se pudo guardar el clip: ${error.message}`, 'error', 6000);
        }
      } finally {
        state.cameraRecordings.delete(cameraId);
        updateCameraRecordButton(cameraId);
        resolveFinished();
        await loadCameraClips();
      }
    };
    recorder.start(5000);
    updateCameraRecordButton(cameraId);
    showToast('Grabación iniciada. Deténla para guardar el clip.');
  } catch (error) {
    if (recording) {
      state.cameraRecordings.delete(cameraId);
      updateCameraRecordButton(cameraId);
    }
    if (clip?.id) {
      try {
        await api(`/cameras/clips/${clip.id}`, { method: 'DELETE', silent: true });
      } catch (cleanupError) {
        showToast(`No se pudo limpiar la grabación incompleta: ${cleanupError.message}`, 'error', 6000);
      }
    }
    showToast(`No se pudo iniciar la grabación: ${error.message}`, 'error', 5000);
  }
}

function updateCameraRecordButton(cameraId) {
  const button = document.getElementById(`camera-record-${cameraId}`);
  if (!button) return;
  const recording = state.cameraRecordings.has(cameraId);
  button.innerHTML = recording
    ? '<span class="material-symbols-outlined">stop_circle</span> Detener y guardar'
    : '<span class="material-symbols-outlined">radio_button_checked</span> Grabar momento';
  button.classList.toggle('is-recording', recording);
}

async function detenerGrabacionCamara(cameraId) {
  const recording = state.cameraRecordings.get(cameraId);
  if (!recording) return;
  if (recording.recorder.state !== 'inactive') recording.recorder.stop();
  await recording.finished;
}

async function desconectarCamara(cameraId, stopRecording = true) {
  if (stopRecording && state.cameraRecordings.has(cameraId)) {
    await detenerGrabacionCamara(cameraId);
  }
  const connection = state.cameraPeers.get(cameraId);
  if (connection) {
    connection.peer.close();
    connection.stream?.getTracks().forEach(track => track.stop());
    if (connection.resourceUrl) {
      try {
        const response = await fetch(connection.resourceUrl, {
          method: 'DELETE',
          headers: { Authorization: connection.authorization },
        });
        if (!response.ok && response.status !== 404) {
          showToast(`El puente no pudo cerrar la sesión (HTTP ${response.status})`, 'error');
        }
      } catch {
        showToast('Se cerró el video localmente, pero no se confirmó el cierre en el puente.', 'error');
      }
    }
    state.cameraPeers.delete(cameraId);
  }
  const video = document.getElementById(`camera-video-${cameraId}`);
  if (video) {
    video.pause();
    video.srcObject = null;
    video.hidden = true;
  }
  const connectButton = document.getElementById(`camera-connect-${cameraId}`);
  if (connectButton) connectButton.disabled = false;
  const disconnectButton = document.getElementById(`camera-disconnect-${cameraId}`);
  if (disconnectButton) disconnectButton.hidden = true;
  const recordButton = document.getElementById(`camera-record-${cameraId}`);
  if (recordButton) recordButton.disabled = true;
  updateCameraRecordButton(cameraId);
  const liveBadge = document.getElementById(`camera-live-${cameraId}`);
  const feed = document.getElementById(`camera-feed-${cameraId}`);
  const placeholder = document.getElementById(`camera-placeholder-${cameraId}`);
  if (liveBadge) liveBadge.hidden = true;
  if (feed) feed.classList.remove('is-live');
  if (placeholder) placeholder.hidden = false;
  setCameraStatus(cameraId, 'Desconectada');
}

async function cerrarTodasCamaras() {
  const cameraIds = new Set([
    ...state.cameraPeers.keys(),
    ...state.cameraRecordings.keys(),
  ]);
  for (const cameraId of cameraIds) {
    await desconectarCamara(cameraId);
  }
}

async function loadCameraClips() {
  if (!state.token) return;
  try {
    state.cameraClips = await api('/cameras/clips');
    updateCameraStats();
    document.querySelectorAll('[data-camera-card]').forEach(card => {
      const camera = state.cameras.find(item => item.id === Number(card.dataset.cameraCard));
      if (!camera) return;
      const clips = state.cameraClips.filter(clip => clip.camara_id === camera.id);
      const section = card.querySelector('.camera-clips');
      if (section) section.outerHTML = cameraClipsMarkup(clips);
    });
  } catch { /* api() reports the error */ }
}

async function verClipCamara(clipId) {
  try {
    const response = await fetch(`${API_BASE}/cameras/clips/${encodeURIComponent(clipId)}/video`, {
      headers: { Authorization: `Bearer ${state.token}` },
      cache: 'no-store',
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.detail || `Error ${response.status}`);
    }
    const blob = await response.blob();
    if (state.cameraClipObjectUrl) URL.revokeObjectURL(state.cameraClipObjectUrl);
    state.cameraClipObjectUrl = URL.createObjectURL(blob);
    document.getElementById('camera-clip-player').src = state.cameraClipObjectUrl;
    document.getElementById('camera-clip-modal').classList.add('show');
  } catch (error) {
    showToast(`No se pudo abrir el clip: ${error.message}`, 'error');
  }
}

async function eliminarClipCamara(clipId) {
  if (!confirm('¿Eliminar este clip permanentemente?')) return;
  try {
    await api(`/cameras/clips/${encodeURIComponent(clipId)}`, { method: 'DELETE' });
    showToast('Clip eliminado');
    await loadCameraClips();
  } catch { /* api() shows the error */ }
}

function cerrarClipModal() {
  const player = document.getElementById('camera-clip-player');
  player.pause();
  player.removeAttribute('src');
  player.load();
  document.getElementById('camera-clip-modal').classList.remove('show');
  if (state.cameraClipObjectUrl) {
    URL.revokeObjectURL(state.cameraClipObjectUrl);
    state.cameraClipObjectUrl = null;
  }
}

/* =========================================================================
   Role-Based Nav Restrictions
   ========================================================================= */
function esUsuarioCocina() {
  const rol = state.user?.rol || '';
  if (rol !== 'Vendedor') return false;
  const puesto = (state.user?.puesto || '').toLowerCase();
  if (!puesto) return false;
  return puesto.includes('cocin') || puesto.includes('chef');
}

const PERMISOS_PANTALLA = {
  'menu-mgmt': ['menu_gestionar', 'menu_imagenes', 'produccion_cocina'],
  inventory: ['inventario_gestionar', 'inventario_movimientos', 'produccion_cocina'],
  personal: ['personal_gestionar', 'turnos_gestionar', 'nomina_gestionar', 'asistencia_admin'],
  gastos: ['gastos_gestionar', 'reportes_ver', 'estudio_mercado'],
  backups: ['backups_gestionar'],
  'estudio-mercado': ['estudio_mercado'],
  descuentos: ['descuentos_gestionar'],
  auditoria: ['auditoria_ver'],
};

function tienePermiso(clave) {
  if (!state.user) return false;
  if (state.user.rol === 'Administrador') return true;
  const lista = state.user.permisos;
  if (!Array.isArray(lista)) return state.user.rol === 'Gerente';
  return lista.includes(clave);
}

function puedeVerPantalla(screenId) {
  const requeridos = PERMISOS_PANTALLA[screenId];
  if (!requeridos) return true;
  return requeridos.some(tienePermiso);
}

function applyRoleRestrictions() {
  const rol = state.user?.rol || '';
  const isElevated = rol === 'Administrador' || rol === 'Gerente';

  document.body.classList.remove('role-administrador', 'role-gerente', 'role-vendedor', 'role-cocina');
  if (rol === 'Administrador') document.body.classList.add('role-administrador');
  else if (rol === 'Gerente') document.body.classList.add('role-gerente');
  else if (rol === 'Vendedor') document.body.classList.add('role-vendedor');

  const tieneAlgunAdmin = ['menu_gestionar', 'inventario_gestionar', 'personal_gestionar',
    'gastos_gestionar', 'reportes_ver', 'backups_gestionar', 'estudio_mercado',
    'caja_cerrar', 'auditoria_ver', 'nomina_gestionar', 'permisos_gestionar',
  ].some(tienePermiso);
  document.body.classList.toggle('permisos-gestor', tieneAlgunAdmin);
  document.body.classList.toggle('permiso-caja-cerrar', tienePermiso('caja_cerrar'));
  document.body.classList.toggle('permiso-auditoria', tienePermiso('auditoria_ver'));

  document.querySelectorAll('.sidebar-nav .nav-item').forEach(btn => {
    const permisos = (btn.dataset.permiso || '').split(',').filter(Boolean);
    const permitido = permisos.length > 0
      ? permisos.some(tienePermiso)
      : (!btn.classList.contains('nav-item-admin') || isElevated);
    btn.classList.toggle('nav-locked', !permitido);
    btn.title = permitido ? '' : 'No tienes permiso para esta función';
  });

  document.querySelectorAll('[data-permiso]').forEach(el => {
    if (el.classList.contains('nav-item')) return;
    const permisos = (el.dataset.permiso || '').split(',').filter(Boolean);
    const permitido = permisos.length === 0 || permisos.some(tienePermiso);
    el.classList.toggle('permiso-oculto', !permitido);
  });
}

/* =========================================================================
   Auth
   ========================================================================= */
async function login(username, password) {
  try {
    const data = await api('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
      silent: true,
    });
    state.token = data.access_token;
    localStorage.setItem('pos_token', data.access_token);

    const payload = JSON.parse(atob(data.access_token.split('.')[1]));
    state.user = {
      id: parseInt(payload.sub),
      username: payload.username,
      rol: payload.rol,
      puesto: payload.puesto || null,
      permisos: Array.isArray(payload.permisos) ? payload.permisos : [],
    };
    localStorage.setItem('pos_user', JSON.stringify(state.user));

    updateUserBadges();
    applyRoleRestrictions();
    showApp();
    showAttendancePanel();
    loadTurnos();
    await aplicarDestinoSolicitado();
    iniciarIntervalosSesion();
    void sincronizarEstadoPush();
    showToast(`Bienvenido, ${state.user.username}`);
  } catch (e) {
    const esErrorDeConexion = e?.name === 'TypeError'
      || e?.message === 'SIN_CONEXION'
      || /fetch|network|load failed|net::/i.test(e?.message || '');
    if (esErrorDeConexion) {
      showToast('No se pudo conectar con el sistema. Revisa tu conexión e inténtalo de nuevo.', 'error');
      return;
    }
    const serverMsg = e && typeof e.message === 'string'
      && e.message !== 'Error del servidor'
      ? e.message : null;
    showToast(serverMsg || 'Usuario o contraseña incorrectos', 'error');
    return;
  }
}

function logout() {
  void cerrarTodasCamaras();
  if (state.cameraClipObjectUrl) cerrarClipModal();
  if (state.heartbeatInterval) { clearInterval(state.heartbeatInterval); state.heartbeatInterval = null; }
  if (state.sessionPollInterval) { clearInterval(state.sessionPollInterval); state.sessionPollInterval = null; }
  if (state.attendanceReminderInterval) { clearInterval(state.attendanceReminderInterval); state.attendanceReminderInterval = null; }
  if (state.kdsRefreshInterval) { clearInterval(state.kdsRefreshInterval); state.kdsRefreshInterval = null; }
  state.token = null;
  state.user = null;
  state.currentAsistencia = null;
  state.attendanceSynced = false;
  state.turnos = [];
  localStorage.removeItem('pos_token');
  localStorage.removeItem('pos_user');
  localStorage.removeItem('pos_asistencia');
  hideAttendancePanel();
  showLogin();
}

function updateUserBadges() {
  const initial = (state.user?.username || 'U')[0].toUpperCase();
  const name = state.user?.username || 'Usuario';
  const rol = state.user?.rol || 'Rol';

  document.getElementById('user-avatar').textContent = initial;
  document.getElementById('user-name').textContent = name;
  document.getElementById('user-role').textContent = rol;

  const roleBadge = document.getElementById('cuenta-role-badge');
  if (roleBadge) roleBadge.textContent = rol;
}

/* =========================================================================
   Attendance — Shift Control
   ========================================================================= */
async function iniciarTurno(turnoId) {
  try {
    const data = await api(`/asistencia/turnos/iniciar/${turnoId}`, {
      method: 'POST',
      silent: true,
    });
    state.currentAsistencia = data;
    localStorage.setItem('pos_asistencia', JSON.stringify(data));
    marcarInicioTurnoNotificado(turnoId);
    renderAttendanceStatus();
    showToast('Turno iniciado con éxito', 'success');
    enviarHeartbeat();
    verificarAvisosTurno();
    return data;
  } catch (e) {
    if (!ERRORES_SESION.includes(e.message)) showToast(e.message, 'error');
    throw e;
  }
}

async function finalizarTurno() {
  try {
    await api('/asistencia/check-out', {
      method: 'POST',
      silent: true,
    });
    state.currentAsistencia = null;
    localStorage.removeItem('pos_asistencia');
    renderAttendanceStatus();
    showToast('Turno finalizado con éxito', 'success');
    verificarAvisosTurno();
    return null;
  } catch (e) {
    const msg = (e && typeof e.message === 'string') ? e.message : '';
    const yaCerrado = msg.includes('ya fue cerrado');
    if (msg.includes('no tiene un turno activo') || yaCerrado) {
      state.currentAsistencia = null;
      localStorage.removeItem('pos_asistencia');
      renderAttendanceStatus();
    }
    if (yaCerrado) {
      showToast(msg, 'error', 9000);
    } else if (!ERRORES_SESION.includes(msg)) {
      showToast(msg, 'error');
    }
    throw e;
  }
}

/* --- Doble confirmación al finalizar el turno --- */
function openConfirmarFinalizarTurno() {
  const detalle = document.getElementById('finalizar-turno-entrada');
  if (detalle) {
    const hora = state.currentAsistencia
      ? formatLocalTime(state.currentAsistencia.hora_entrada_real)
      : '—';
    detalle.textContent = `Entrada registrada: ${hora}`;
  }
  document.getElementById('modal-confirmar-finalizar-turno')?.classList.add('show');
}

function closeConfirmarFinalizarTurno() {
  document.getElementById('modal-confirmar-finalizar-turno')?.classList.remove('show');
}

async function confirmarFinalizarTurno() {
  if (state.turnoAccionEnCurso) return;
  state.turnoAccionEnCurso = true;
  closeConfirmarFinalizarTurno();
  const toggle = document.getElementById('btn-attendance-toggle');
  if (toggle) {
    toggle.disabled = true;
    toggle.innerHTML = '<span class="material-symbols-outlined text-sm">stop</span> ⏳ Finalizando…';
  }
  try {
    await finalizarTurno();
  } catch { /* handled by finalizarTurno */ }
  finally {
    state.turnoAccionEnCurso = false;
    if (toggle) { toggle.disabled = false; renderAttendanceStatus(); }
  }
}

/* --- Attendance Panel UI --- */
function showAttendancePanel() {
  const panel = document.getElementById('attendance-panel');
  if (panel) panel.style.display = 'flex';
  renderAttendanceStatus();
}

function hideAttendancePanel() {
  const panel = document.getElementById('attendance-panel');
  if (panel) panel.style.display = 'none';
}

function renderAttendanceStatus() {
  const statusEl = document.getElementById('attendance-status');
  const toggle = document.getElementById('btn-attendance-toggle');
  const select = document.getElementById('turno-select');

  if (state.currentAsistencia) {
    if (statusEl) {
      const hora = formatLocalTime(state.currentAsistencia.hora_entrada_real);
      statusEl.innerHTML = `🟢 Turno activo — entrada ${hora}`;
      statusEl.style.color = '#5EEAD4';
    }
    if (toggle) {
      toggle.classList.add('btn-stop');
      toggle.classList.remove('btn-turquoise');
      toggle.innerHTML = '<span class="material-symbols-outlined text-sm">stop</span> Finalizar Turno';
      toggle.disabled = false;
    }
    if (select) { select.disabled = true; select.value = state.currentAsistencia.turno_id; }
  } else {
    if (statusEl) { statusEl.innerHTML = '⚪ Sin turno activo'; statusEl.style.color = '#94a3b8'; }
    if (toggle) {
      toggle.classList.add('btn-turquoise');
      toggle.classList.remove('btn-stop');
      toggle.innerHTML = '<span class="material-symbols-outlined text-sm">schedule</span> Iniciar Turno';
      toggle.disabled = false;
    }
    if (select) { select.disabled = false; }
  }
}

async function loadTurnos() {
  try {
    const data = await api('/asistencia/turnos');
    state.turnos = data;
    const select = document.getElementById('turno-select');
    if (!select) return;
    const current = select.value;
    select.innerHTML = '<option value="">Seleccionar turno…</option>';
    data.forEach(t => {
      select.innerHTML += `<option value="${t.id}">${t.nombre} (${t.hora_entrada}–${t.hora_salida})</option>`;
    });
    const savedTurno = localStorage.getItem(`pos_turno_seleccionado_${state.user?.id}`);
    select.value = current || savedTurno || '';
    verificarAvisosTurno();
  } catch {
    state.turnos = [];
  }
}

function leerHoraTurno(value) {
  const [hours, minutes] = String(value || '').split(':').map(Number);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)
      || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function obtenerAhoraManagua() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Managua',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  const fecha = `${values.year}-${values.month}-${values.day}`;
  const minutos = Number(values.hour) * 60 + Number(values.minute);
  const [year, month, day] = fecha.split('-').map(Number);
  return {
    fecha,
    minutos,
    absoluto: Math.floor(Date.UTC(year, month - 1, day) / 60_000) + minutos,
  };
}

function desplazarFecha(fecha, dias) {
  const [year, month, day] = fecha.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + dias)).toISOString().slice(0, 10);
}

function fechaInicioTurnoActual(turno, ahora) {
  const entrada = leerHoraTurno(turno.hora_entrada);
  const salida = leerHoraTurno(turno.hora_salida);
  if (entrada === null || salida === null) return ahora.fecha;
  const cruzaMedianoche = salida <= entrada;
  return cruzaMedianoche && ahora.minutos < entrada && ahora.minutos < salida
    ? desplazarFecha(ahora.fecha, -1)
    : ahora.fecha;
}

function claveAvisoInicio(turnoId, fecha) {
  return `pos_aviso_inicio_turno_${state.user?.id}_${turnoId}_${fecha}`;
}

function marcarInicioTurnoNotificado(turnoId) {
  const turno = state.turnos.find(item => item.id === turnoId);
  if (!turno) return;
  const fecha = fechaInicioTurnoActual(turno, obtenerAhoraManagua());
  localStorage.setItem(claveAvisoInicio(turnoId, fecha), '1');
}

function emitirAvisoTurno(key, title, body) {
  if (localStorage.getItem(key)) return;
  new Notification(title, { body, tag: key });
  localStorage.setItem(key, '1');
}

function verificarAvisosTurno() {
  if (!state.token || !state.user || !state.attendanceSynced
      || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;

  const ahora = obtenerAhoraManagua();
  if (state.currentAsistencia) {
    const asistencia = state.currentAsistencia;
    const turno = state.turnos.find(item => item.id === asistencia.turno_id);
    const entrada = leerHoraTurno(turno?.hora_entrada);
    const salida = leerHoraTurno(turno?.hora_salida);
    const fechaEntrada = String(asistencia.hora_entrada_real || '').slice(0, 10);
    if (turno && entrada !== null && salida !== null && /^\d{4}-\d{2}-\d{2}$/.test(fechaEntrada)) {
      const fechaSalida = desplazarFecha(fechaEntrada, salida <= entrada ? 1 : 0);
      const [year, month, day] = fechaSalida.split('-').map(Number);
      const salidaAbsoluta = Math.floor(Date.UTC(year, month - 1, day) / 60_000) + salida;
      const key = `pos_aviso_salida_turno_${state.user.id}_${asistencia.id}`;
      if (ahora.absoluto >= salidaAbsoluta) {
        emitirAvisoTurno(
          key,
          'Es hora de finalizar tu turno',
          `El turno ${turno.nombre} terminó a las ${String(turno.hora_salida).slice(0, 5)}. Recuerda registrar tu salida.`,
        );
      }
    }
    return;
  }

  const select = document.getElementById('turno-select');
  const turno = state.turnos.find(item => item.id === Number(select?.value));
  const entrada = leerHoraTurno(turno?.hora_entrada);
  const salida = leerHoraTurno(turno?.hora_salida);
  if (!turno || entrada === null || salida === null) return;

  let fechaInicio = ahora.fecha;
  let inicioAbsoluto = Math.floor(Date.UTC(
    Number(fechaInicio.slice(0, 4)),
    Number(fechaInicio.slice(5, 7)) - 1,
    Number(fechaInicio.slice(8, 10)),
  ) / 60_000) + entrada;
  if (inicioAbsoluto > ahora.absoluto) {
    fechaInicio = desplazarFecha(fechaInicio, -1);
    inicioAbsoluto -= 24 * 60;
  }
  const duracion = (salida - entrada + 24 * 60) % (24 * 60) || 24 * 60;
  const transcurrido = ahora.absoluto - inicioAbsoluto;
  if (transcurrido >= 0 && transcurrido < duracion) {
    const key = claveAvisoInicio(turno.id, fechaInicio);
    emitirAvisoTurno(
      key,
      'Tu turno ya comenzó',
      `El turno ${turno.nombre} inicia a las ${String(turno.hora_entrada).slice(0, 5)}. Recuerda registrar tu entrada.`,
    );
  }
}

function actualizarBotonAvisosTurno() {
  const button = document.getElementById('btn-enable-attendance-notifications');
  if (!button) return;
  if (typeof Notification === 'undefined') {
    button.hidden = true;
    return;
  }
  button.hidden = false;
  if (Notification.permission === 'granted') {
    button.textContent = 'Avisos de turno activados';
    button.disabled = true;
  } else {
    button.textContent = Notification.permission === 'denied'
      ? 'Permite avisos en el navegador'
      : 'Activar avisos de turno';
    button.disabled = false;
  }
}

async function activarAvisosTurno() {
  if (typeof Notification === 'undefined') {
    showToast('Este navegador no admite notificaciones del sistema.', 'error');
    return;
  }
  if (Notification.permission === 'denied') {
    showToast('Los avisos están bloqueados. Permítelos desde la configuración del navegador para este sitio.', 'warning', 5000);
    return;
  }
  try {
    const permission = Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();
    actualizarBotonAvisosTurno();
    if (permission === 'granted') {
      showToast('Avisos de turno activados', 'success');
      verificarAvisosTurno();
    } else {
      showToast('No se activaron los avisos de turno.', 'warning');
    }
  } catch (error) {
    showToast(`No se pudieron activar los avisos: ${error.message}`, 'error', 5000);
  }
}

/* --- Turnos CRUD (Gestión de Turnos modal) --- */
function calcularHoraSalida() {
  const entrada = document.getElementById('turno-entrada').value;
  const horas = parseInt(document.getElementById('turno-horas').value) || 0;
  if (!entrada || horas <= 0) return;
  const [h, m] = entrada.split(':').map(Number);
  const totalMin = ((h * 60 + m) + horas * 60) % (24 * 60);
  const sh = String(Math.floor(totalMin / 60)).padStart(2, '0');
  const sm = String(totalMin % 60).padStart(2, '0');
  document.getElementById('turno-salida').value = `${sh}:${sm}`;
}

function openTurnosModal() {
  document.getElementById('turno-edit-id').value = '';
  document.getElementById('turno-form-title').textContent = 'Nuevo Turno';
  document.getElementById('turno-save-btn').textContent = 'Crear Turno';
  document.getElementById('turno-cancel-edit').style.display = 'none';
  document.getElementById('turno-nombre').value = '';
  document.getElementById('turno-entrada').value = '08:00';
  document.getElementById('turno-salida').value = '16:00';
  document.getElementById('turno-horas').value = '8';
  calcularHoraSalida();
  renderTurnosTable();
  document.getElementById('modal-turnos').classList.add('show');
}

function renderTurnosTable() {
  const container = document.getElementById('turnos-table-container');
  if (!state.turnos.length) {
    container.innerHTML = '<div style="text-align:center;color:var(--text-muted);font-size:13px;padding:16px 0;">No hay turnos registrados</div>';
    return;
  }
  container.innerHTML = `<table class="data-table"><thead><tr>
    <th>Nombre</th><th>Entrada</th><th>Salida</th><th>Horas</th><th style="width:80px;"></th>
  </tr></thead><tbody>${state.turnos.map(t => `<tr>
    <td style="font-weight:600;">${t.nombre}</td>
    <td>${t.hora_entrada}</td>
    <td>${t.hora_salida}</td>
    <td>${t.horas_teoricas}h</td>
    <td style="text-align:right;">
      <button class="btn-icon-sm" onclick="editTurno(${t.id})" title="Editar">✏️</button>
      <button class="btn-icon-sm" onclick="deleteTurno(${t.id}, '${t.nombre}')" title="Eliminar">🗑️</button>
    </td>
  </tr>`).join('')}</tbody></table>`;
}

function editTurno(id) {
  const t = state.turnos.find(x => x.id === id);
  if (!t) return;
  document.getElementById('turno-edit-id').value = t.id;
  document.getElementById('turno-form-title').textContent = `Editar: ${t.nombre}`;
  document.getElementById('turno-save-btn').textContent = 'Guardar Cambios';
  document.getElementById('turno-cancel-edit').style.display = '';
  document.getElementById('turno-nombre').value = t.nombre;
  document.getElementById('turno-entrada').value = t.hora_entrada;
  document.getElementById('turno-horas').value = t.horas_teoricas;
  calcularHoraSalida();
}

async function deleteTurno(id, nombre) {
  if (!confirm(`¿Eliminar el turno "${nombre}"?`)) return;
  try {
    await api(`/asistencia/turnos/${id}`, { method: 'DELETE' });
    showToast('Turno eliminado');
    await loadTurnos();
    renderTurnosTable();
  } catch { /* handled */ }
}

async function saveTurno() {
  const editId = document.getElementById('turno-edit-id').value;
  const payload = {
    nombre: document.getElementById('turno-nombre').value.trim(),
    hora_entrada: document.getElementById('turno-entrada').value + ':00',
    hora_salida: document.getElementById('turno-salida').value + ':00',
    horas_teoricas: parseInt(document.getElementById('turno-horas').value) || 8,
  };
  if (!payload.nombre) return showToast('Ingresa el nombre del turno', 'warning');
  try {
    if (editId) {
      await api(`/asistencia/turnos/${editId}`, { method: 'PUT', body: JSON.stringify(payload) });
      showToast('Turno actualizado');
    } else {
      await api('/asistencia/turnos', { method: 'POST', body: JSON.stringify(payload) });
      showToast('Turno creado');
    }
    await loadTurnos();
    renderTurnosTable();
    document.getElementById('turno-edit-id').value = '';
    document.getElementById('turno-form-title').textContent = 'Nuevo Turno';
    document.getElementById('turno-save-btn').textContent = 'Crear Turno';
    document.getElementById('turno-cancel-edit').style.display = 'none';
    document.getElementById('turno-nombre').value = '';
    document.getElementById('turno-entrada').value = '08:00';
    document.getElementById('turno-horas').value = '8';
    calcularHoraSalida();
  } catch { /* handled */ }
}

/* --- Heartbeat (keepalive cada 2 min, solo Vendedor con turno activo) --- */
async function enviarHeartbeat() {
  if (!state.token || !state.user) return;
  if (state.user.rol !== 'Vendedor') return;
  if (!state.currentAsistencia) return;
  try {
    await api(`/asistencia/turnos/heartbeat/${state.currentAsistencia.id}`, {
      method: 'POST',
      keepalive: true,
      silent: true,
    });
  } catch (e) {
    const msg = (e && typeof e.message === 'string') ? e.message : '';
    const cerrado = msg.includes('salida') || msg.includes('No se encontró la asistencia');
    if (cerrado) {
      state.currentAsistencia = null;
      localStorage.removeItem('pos_asistencia');
      renderAttendanceStatus();
      showToast('Tu turno se cerró automáticamente. Contacta a gerencia.', 'warning');
    }
  }
}

/* --- Realineación del turno activo contra la BD (login/restore/foco) --- */
async function syncAsistenciaActiva() {
  if (!state.token || !state.user) return;
  try {
    const data = await api('/asistencia/activa', { silent: true });
    const previa = state.currentAsistencia;
    if (data) {
      state.currentAsistencia = data;
      localStorage.setItem('pos_asistencia', JSON.stringify(data));
    } else {
      state.currentAsistencia = null;
      localStorage.removeItem('pos_asistencia');
      if (previa && !previa.hora_salida_real && state.avisoCierreAutomatico !== previa.id) {
        state.avisoCierreAutomatico = previa.id;
        showToast(
          'Tu turno fue cerrado automáticamente y ya no está activo. Si la hora de salida no es correcta, pide a gerencia que la ajuste con Editar Horarios.',
          'error',
          10000,
        );
      }
    }
    state.attendanceSynced = true;
    renderAttendanceStatus();
    verificarAvisosTurno();
  } catch { /* el interceptor ya maneja 403/401; silencio */ }
}

/* --- Verificación de sesión (polling cada 60s) ---
   Consulta GET /auth/me; si la gerencia deshabilitó el turno (403
   TURNO_DESHABILITADO) o el usuario fue desactivado (403
   USUARIO_DESACTIVADO), el interceptor de api() hace logout automático. */
async function verificarSesionTurno() {
  if (!state.token || !state.user) return;
  try {
    await api('/auth/me', { silent: true });
  } catch { /* el interceptor ya manejó el cierre de sesión */ }
}

/* --- Intervalos de sesión: heartbeat + poll de validez + sync inicial --- */
function iniciarIntervalosSesion() {
  if (state.heartbeatInterval) clearInterval(state.heartbeatInterval);
  if (state.sessionPollInterval) clearInterval(state.sessionPollInterval);
  if (state.attendanceReminderInterval) clearInterval(state.attendanceReminderInterval);
  if (state.kdsRefreshInterval) clearInterval(state.kdsRefreshInterval);
  state.attendanceSynced = false;
  state.heartbeatInterval = setInterval(enviarHeartbeat, 120_000);
  state.sessionPollInterval = setInterval(verificarSesionTurno, 60_000);
  state.attendanceReminderInterval = setInterval(verificarAvisosTurno, 30_000);
  state.kdsRefreshInterval = setInterval(() => {
    if (state.currentScreen === 'comandero' && !document.hidden) loadCocinaOrdenes();
  }, 15_000);
  actualizarBotonAvisosTurno();
  syncAsistenciaActiva();
  verificarNovedadesAlEntrar();
}

/* =========================================================================
   Gastos — CRUD
   ========================================================================= */
const CATEGORIA_LABELS = {
  OPERATIVO: '🔧 Operativo',
  MANTENIMIENTO: '🛠️ Mantenimiento',
  SUMINISTROS: '📦 Suministros',
  SERVICIOS: '⚙️ Servicios',
  IMPUESTOS: '🏛️ Impuestos',
  OTROS: '📋 Otros',
};

async function loadGastos() {
  const tbody = document.getElementById('gastos-tbody');
  if (!tbody) return;
  try {
    state.allGastos = await api('/gastos/');
    renderGastoFilters();
    renderGastosTable();
  } catch {
    tbody.innerHTML = '<tr><td colspan="6" class="px-4 py-10 text-center text-[#C54320]">Error al cargar gastos</td></tr>';
  }
}

async function loadAuditoria() {
  const tbody = document.getElementById('auditoria-tbody');
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="6" class="px-4 py-10 text-center text-slate-400">Cargando bitácora…</td></tr>';
  const params = new URLSearchParams({
    limit: String(state.auditLimit),
    offset: String(state.auditOffset),
  });
  const desde = document.getElementById('auditoria-desde')?.value;
  const hasta = document.getElementById('auditoria-hasta')?.value;
  if (desde) params.set('desde', desde);
  if (hasta) params.set('hasta', hasta);
  try {
    state.auditPage = await api(`/auditoria/?${params.toString()}`);
    renderAuditoria();
  } catch (error) {
    tbody.innerHTML = `<tr><td colspan="6" class="px-4 py-10 text-center text-[#C54320]">${escHtml(error.message || 'No se pudo cargar la bitácora')}</td></tr>`;
  }
}

function renderAuditoria() {
  const tbody = document.getElementById('auditoria-tbody');
  if (!tbody || !state.auditPage) return;
  const { items, total, limit, offset } = state.auditPage;
  const totalEl = document.getElementById('auditoria-total');
  const pageEl = document.getElementById('auditoria-pagina');
  const previous = document.getElementById('btn-auditoria-anterior');
  const next = document.getElementById('btn-auditoria-siguiente');
  if (totalEl) totalEl.textContent = `${total} registro${total === 1 ? '' : 's'}`;
  if (pageEl) pageEl.textContent = total
    ? `Mostrando ${offset + 1}–${Math.min(offset + items.length, total)} de ${total}`
    : 'Sin registros';
  if (previous) previous.disabled = offset <= 0;
  if (next) next.disabled = offset + limit >= total;
  if (!items.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="px-4 py-10 text-center text-slate-400">No hay cambios registrados en este período.</td></tr>';
    return;
  }
  const labels = {
    PRECIO_ASIGNADO: 'Precio asignado',
    PRECIO_ACTUALIZADO: 'Precio actualizado',
    DESCUENTO_APLICADO: 'Descuento aplicado',
    DESCUENTO_GLOBAL_APLICADO: 'Descuento global',
    DESCUENTO_RETIRADO: 'Descuento retirado',
    ORDEN_ANULADA: 'Pedido anulado',
    ITEM_DEVUELTO: 'Platillo devuelto',
    GASTO_EDITADO: 'Gasto modificado',
    GASTO_ELIMINADO: 'Gasto eliminado',
    TURNO_CERRADO_AUTOMATICAMENTE: 'Turno cerrado automáticamente',
    AUDITORIA_ELIMINADA: 'Registro de auditoría borrado',
  };
  tbody.innerHTML = items.map(event => {
    const stamp = String(event.ocurrido_en || '').replace('T', ' ').slice(0, 16);
    return `<tr class="border-b border-slate-100 align-top">
      <td class="px-4 py-3 whitespace-nowrap text-slate-600">${escHtml(stamp)}</td>
      <td class="px-4 py-3 whitespace-nowrap"><strong class="text-slate-800">${escHtml(event.actor_username)}</strong><span class="block text-xs text-slate-500">${escHtml(event.actor_rol)}</span></td>
      <td class="px-4 py-3 whitespace-nowrap"><span class="rounded-full bg-sky-50 text-sky-800 px-2 py-1 text-xs font-semibold">${escHtml(labels[event.accion] || event.accion)}</span></td>
      <td class="px-4 py-3 text-slate-700">${escHtml(event.descripcion)}</td>
      <td class="px-4 py-3">${renderAuditData(event.antes, event.despues)}</td>
      <td class="px-4 py-3 admin-only whitespace-nowrap">
        <button type="button" class="btn-action btn-action-danger" title="Borrar este registro de la bitácora"
                data-borrar-auditoria="${event.id}">🗑️</button>
      </td>
    </tr>`;
  }).join('');
}

function openEliminarAuditoria(id) {
  const registro = (state.auditPage?.items || []).find(x => String(x.id) === String(id));
  if (!registro) return showToast('No se encontró el registro de auditoría', 'warning');
  const stamp = String(registro.ocurrido_en || '').replace('T', ' ').slice(0, 16);
  document.getElementById('del-auditoria-id').value = registro.id;
  document.getElementById('del-auditoria-texto').textContent =
    `#${registro.id} · ${stamp} · ${registro.actor_username} · ${registro.accion}`;
  document.getElementById('del-auditoria-motivo').value = '';
  document.getElementById('modal-eliminar-auditoria')?.classList.add('show');
}

function closeEliminarAuditoriaModal() {
  document.getElementById('modal-eliminar-auditoria')?.classList.remove('show');
}

async function confirmarEliminarAuditoria() {
  const id = document.getElementById('del-auditoria-id').value;
  const motivo = document.getElementById('del-auditoria-motivo').value.trim();
  if (!motivo) return showToast('El motivo del borrado es obligatorio', 'warning');

  const btn = document.getElementById('confirm-del-auditoria-btn');
  btn.disabled = true;
  btn.textContent = 'Borrando…';
  try {
    await api(`/auditoria/${id}`, {
      method: 'DELETE',
      body: JSON.stringify({ motivo }),
    });
    closeEliminarAuditoriaModal();
    showToast('Registro de auditoría borrado', 'success');
    loadAuditoria();
  } catch { /* handled by api() */ }
  finally {
    btn.disabled = false;
    btn.textContent = 'Borrar registro';
  }
}

const AUDIT_FIELD_LABELS = {
  concepto: 'Descripción',
  monto: 'Monto',
  precio: 'Precio',
  categoria: 'Categoría',
  fecha: 'Fecha',
  motivo: 'Motivo',
  eliminado: 'Eliminado',
  moneda: 'Moneda',
  insumo_id: 'Insumo',
  cierre_caja_id: 'Cierre de caja',
  total_anterior: 'Total anterior',
  total_nuevo: 'Total nuevo',
  total: 'Total',
  subtotal: 'Subtotal',
  descuento_total: 'Descuento total',
  descuento_monto: 'Descuento',
  descuento_porcentaje: 'Descuento %',
  cantidad: 'Cantidad',
  cantidad_devuelta: 'Cantidad devuelta',
  detalle_id: 'Línea',
  producto: 'Platillo',
  detalle: 'Detalle',
  producto_id: 'Platillo',
  mesa_id: 'Mesa',
  orden_id: 'Pedido',
  tipo: 'Tipo',
  valor: 'Valor',
  estado: 'Estado',
  entrada: 'Entrada',
  salida: 'Salida',
  horas_extras: 'Horas extras',
};

function auditFieldLabel(key) {
  if (AUDIT_FIELD_LABELS[key]) return AUDIT_FIELD_LABELS[key];
  return String(key).replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase());
}

function auditValueText(key, value) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Sí' : 'No';
  if (key === 'monto' || key === 'precio' || key === 'total' || key === 'subtotal' ||
      key === 'descuento_total' || key === 'descuento_monto' || key === 'total_anterior' ||
      key === 'total_nuevo') {
    const n = parseFloat(value);
    if (!isNaN(n)) return `C$${n.toFixed(2)}`;
  }
  if (key === 'fecha' || key === 'entrada' || key === 'salida') {
    return String(value).replace('T', ' ').slice(0, 16);
  }
  if (key === 'moneda') return 'C$';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function renderAuditData(antes, despues) {
  if (!antes && !despues) return '<span class="text-slate-400 text-xs">—</span>';
  const before = antes && typeof antes === 'object' ? antes : {};
  const after = despues && typeof despues === 'object' ? despues : {};
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  const rows = keys.map(key => {
    const b = auditValueText(key, before[key]);
    const a = auditValueText(key, after[key]);
    const soloAlta = !(key in before);
    const soloBaja = !(key in after);
    let valueHtml;
    if (soloAlta) {
      valueHtml = `<span class="text-[#0B7A6E] font-bold">${escHtml(a)}</span>`;
    } else if (soloBaja) {
      valueHtml = `<span class="text-[#B42318] line-through">${escHtml(b)}</span>`;
    } else if (b !== a) {
      valueHtml = `<span class="text-slate-400 line-through">${escHtml(b)}</span> <span class="text-slate-400">→</span> <span class="text-[#0B7A6E] font-bold">${escHtml(a)}</span>`;
    } else {
      valueHtml = `<span class="text-slate-600">${escHtml(b)}</span>`;
    }
    return `<tr><td class="py-0.5 pr-3 align-top text-xs font-semibold text-slate-500 whitespace-nowrap">${escHtml(auditFieldLabel(key))}</td><td class="py-0.5 align-top text-xs">${valueHtml}</td></tr>`;
  }).join('');
  const count = keys.filter(k => auditValueText(k, before[k]) !== auditValueText(k, after[k])).length;
  return `<details><summary class="cursor-pointer text-[#0F3B66] font-semibold text-xs select-none">${count ? `${count} cambio${count === 1 ? '' : 's'}` : 'Ver datos'}</summary><table class="mt-2 border-collapse">${rows}</table></details>`;
}

const CATEGORIA_BADGE = {
  OPERATIVO: 'bg-[#FFE8E3] text-[#B42318]',
  MANTENIMIENTO: 'bg-sky-100 text-sky-800',
  SUMINISTROS: 'bg-amber-100 text-amber-800',
  SERVICIOS: 'bg-teal-100 text-teal-800',
  IMPUESTOS: 'bg-indigo-100 text-indigo-800',
  OTROS: 'bg-slate-200 text-slate-700',
};

function renderGastoFilters() {
  const container = document.getElementById('gasto-cat-filters');
  if (!container) return;
  const cats = Object.keys(CATEGORIA_LABELS);
  container.innerHTML = `<button class="chip ${state.activeGastoFilter === null ? 'active' : ''}" data-cat="all" onclick="applyGastoFilter(null)">Todos</button>`
    + cats.map(c => `<button class="chip ${state.activeGastoFilter === c ? 'active' : ''}" data-cat="${c}" onclick="applyGastoFilter('${c}')">${CATEGORIA_LABELS[c]}</button>`).join('');
}

function applyGastoFilter(cat) {
  state.activeGastoFilter = cat;
  renderGastoFilters();
  renderGastosTable();
}

function renderGastoResumen() {
  if (!state.allGastos) return;
  let totalHoy = 0;
  const hoyKey = new Date().toLocaleDateString('en-CA');
  state.allGastos.forEach(g => {
    if (new Date(g.fecha).toLocaleDateString('en-CA') === hoyKey) totalHoy += parseFloat(g.monto);
  });
  const elTotal = document.getElementById('gasto-total-hoy');
  const elMov = document.getElementById('gasto-movimientos');
  if (elTotal) elTotal.textContent = 'C$' + totalHoy.toFixed(2);
  if (elMov) elMov.textContent = state.allGastos.length;
}

function renderGastosTable() {
  const tbody = document.getElementById('gastos-tbody');
  if (!tbody) return;
  const filtered = state.activeGastoFilter
    ? state.allGastos.filter(g => g.categoria === state.activeGastoFilter)
    : state.allGastos;
  renderGastoResumen();
  if (!filtered.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="px-4 py-10 text-center text-slate-400">No hay gastos registrados</td></tr>';
    return;
  }
  tbody.innerHTML = filtered.map(g => `
    <tr style="border-bottom:1px solid color-mix(in srgb, #f1f5f9 var(--mix-border-pct), var(--mix-border-base));" onmouseenter="this.style.background='var(--hover-bg)'" onmouseleave="this.style.background=''">
      <td style="padding:12px 16px;font-weight:600;color:color-mix(in srgb, #0F3B66 var(--mix-ink-pct), var(--mix-ink-base));white-space:nowrap;">#${g.id}</td>
      <td style="padding:12px 16px;color:color-mix(in srgb, #374151 var(--mix-ink-pct), var(--mix-ink-base));white-space:nowrap;">${new Date(g.fecha).toLocaleDateString('es-NI', { day:'2-digit', month:'short', year:'numeric' })}</td>
      <td style="padding:12px 16px;"><span class="inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-bold ${CATEGORIA_BADGE[g.categoria] || 'bg-slate-100 text-slate-600'}">${CATEGORIA_LABELS[g.categoria] || g.categoria}</span></td>
      <td style="padding:12px 16px;color:color-mix(in srgb, #374151 var(--mix-ink-pct), var(--mix-ink-base));max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escHtml(g.concepto)}</td>
      <td style="padding:12px 16px;text-align:right;font-weight:700;color:color-mix(in srgb, #C54320 var(--mix-ink-pct), var(--mix-ink-base));white-space:nowrap;">C$${parseFloat(g.monto).toFixed(2)}</td>
      <td style="padding:12px 16px;color:color-mix(in srgb, #6b7280 var(--mix-ink-pct), var(--mix-ink-base));font-size:13px;white-space:nowrap;">${g.registrado_por ? 'Usuario #' + g.registrado_por : '—'}</td>
      <td class="admin-only" style="padding:8px 12px;white-space:nowrap;text-align:right;">
        <button type="button" class="btn-action" title="Editar gasto" onclick="openEditarGasto(${g.id})">✏️</button>
        <button type="button" class="btn-action btn-action-danger" title="Eliminar gasto" onclick="openEliminarGasto(${g.id})">🗑️</button>
      </td>
    </tr>
  `).join('');
}

function openEditarGasto(id) {
  const g = (state.allGastos || []).find(x => x.id === id);
  if (!g) return showToast('No se encontró el gasto', 'warning');
  document.getElementById('edit-gasto-id').value = g.id;
  document.getElementById('edit-gasto-concepto').value = g.concepto;
  document.getElementById('edit-gasto-monto').value = parseFloat(g.monto).toFixed(2);
  document.getElementById('edit-gasto-categoria').value = g.categoria;
  document.getElementById('edit-gasto-fecha').value = String(g.fecha).slice(0, 10);
  document.getElementById('edit-gasto-motivo').value = '';
  document.getElementById('modal-editar-gasto')?.classList.add('show');
}

function closeEditarGastoModal() {
  document.getElementById('modal-editar-gasto')?.classList.remove('show');
}

async function confirmarEditarGasto() {
  const id = document.getElementById('edit-gasto-id').value;
  const concepto = document.getElementById('edit-gasto-concepto').value.trim();
  const monto = parseFloat(document.getElementById('edit-gasto-monto').value);
  const categoria = document.getElementById('edit-gasto-categoria').value;
  const fecha = document.getElementById('edit-gasto-fecha').value;
  const motivo = document.getElementById('edit-gasto-motivo').value.trim();

  if (!concepto) return showToast('Ingresa una descripción', 'warning');
  if (!monto || monto <= 0) return showToast('Ingresa un monto válido', 'warning');
  if (!motivo) return showToast('El motivo de la modificación es obligatorio', 'warning');

  const btn = document.getElementById('save-editar-gasto-btn');
  btn.disabled = true;
  btn.textContent = 'Guardando…';
  try {
    await api(`/gastos/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ concepto, monto, categoria, fecha, motivo }),
    });
    closeEditarGastoModal();
    showToast('Gasto modificado y registrado en auditoría', 'success');
    loadGastos();
  } catch { /* handled by api() */ }
  finally {
    btn.disabled = false;
    btn.textContent = 'Guardar Cambios';
  }
}

function openEliminarGasto(id) {
  const g = (state.allGastos || []).find(x => x.id === id);
  if (!g) return showToast('No se encontró el gasto', 'warning');
  document.getElementById('del-gasto-id').value = g.id;
  document.getElementById('del-gasto-texto').textContent =
    `#${g.id} · ${g.concepto} · C$${parseFloat(g.monto).toFixed(2)}`;
  document.getElementById('del-gasto-motivo').value = '';
  document.getElementById('modal-eliminar-gasto')?.classList.add('show');
}

function closeEliminarGastoModal() {
  document.getElementById('modal-eliminar-gasto')?.classList.remove('show');
}

async function confirmarEliminarGasto() {
  const id = document.getElementById('del-gasto-id').value;
  const motivo = document.getElementById('del-gasto-motivo').value.trim();
  if (!motivo) return showToast('El motivo de la eliminación es obligatorio', 'warning');

  const btn = document.getElementById('confirm-del-gasto-btn');
  btn.disabled = true;
  btn.textContent = 'Eliminando…';
  try {
    await api(`/gastos/${id}`, {
      method: 'DELETE',
      body: JSON.stringify({ motivo }),
    });
    closeEliminarGastoModal();
    showToast('Gasto eliminado y registrado en auditoría', 'success');
    loadGastos();
  } catch { /* handled by api() */ }
  finally {
    btn.disabled = false;
    btn.textContent = 'Eliminar Gasto';
  }
}

function openGastosModal() {
  document.getElementById('gasto-form')?.reset();
  const fechaInput = document.getElementById('gasto-fecha');
  if (fechaInput) {
    fechaInput.value = obtenerAhoraManagua().fecha;
  }
  document.getElementById('modal-registrar-gasto')?.classList.add('show');
}

function closeGastosModal() {
  document.getElementById('modal-registrar-gasto')?.classList.remove('show');
}

/* =========================================================================
   Calendar — planning events + real attendance
   ========================================================================= */
function calendarDateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function calendarDateFromKey(key) {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year, month - 1, day);
}

function calendarTimeLabel(value) {
  if (!value) return '';
  return formatLocalTime(`2000-01-01T${value}`);
}

function calendarManager() {
  return ['Administrador', 'Gerente'].includes(state.user?.rol);
}

function calendarEventColor(event) {
  const colors = ['azul', 'turquesa', 'ambar', 'rosa', 'violeta', 'gris'];
  return colors.includes(event.color_etiqueta)
    ? event.color_etiqueta
    : event.tipo === 'LLEGADA_INSUMO' ? 'ambar' : 'azul';
}

function toggleCalendarSelectedDate(dateKey) {
  if (state.calendarSelectedDays.has(dateKey)) {
    state.calendarSelectedDays.delete(dateKey);
  } else {
    state.calendarSelectedDays.add(dateKey);
  }
  state.calendarSelectedDay = dateKey;
}

function exitCalendarMultiSelect() {
  clearTimeout(state.calendarPressTimer);
  state.calendarMultiSelecting = false;
  state.calendarSelectedDays.clear();
  state.calendarBulkDates = [];
  renderCalendario();
}

function calendarGridRange(month) {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7;
  const start = new Date(first.getFullYear(), first.getMonth(), first.getDate() - offset);
  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0);
  const endOffset = 6 - ((last.getDay() + 6) % 7);
  const end = new Date(last.getFullYear(), last.getMonth(), last.getDate() + endOffset);
  return { start, end };
}

async function loadCalendario() {
  const grid = document.getElementById('calendar-grid');
  if (!grid) return;
  grid.innerHTML = '<div class="calendar-loading">Cargando calendario…</div>';
  const { start, end } = calendarGridRange(state.calendarMonth);
  const params = new URLSearchParams({
    desde: calendarDateKey(start),
    hasta: calendarDateKey(end),
  });
  try {
    const data = await api(`/calendario/?${params}`, { silent: true });
    state.calendarEvents = data.eventos || [];
    state.calendarAttendances = data.asistencias || [];
    renderCalendario();
  } catch (e) {
    console.error('[Calendario] Error cargando:', e);
    const msg = e?.message || 'Error desconocido';
    grid.innerHTML = `<div class="calendar-empty calendar-load-error">No se pudo cargar el calendario: ${escHtml(msg)}. <button type="button" onclick="loadCalendario()" class="btn-retry">Reintentar</button></div>`;
  }
}

function renderCalendario() {
  const title = document.getElementById('calendar-month-title');
  const grid = document.getElementById('calendar-grid');
  const summary = document.getElementById('calendar-summary');
  if (!grid || !title || !summary) return;

  title.textContent = state.calendarMonth.toLocaleDateString('es-NI', {
    month: 'long',
    year: 'numeric',
  });
  const manager = calendarManager();
  const readOnlyNotice = document.getElementById('calendar-readonly-notice');
  if (readOnlyNotice) readOnlyNotice.hidden = manager;
  const dayEvents = new Map();
  const dayAttendances = new Map();
  state.calendarEvents.forEach(event => {
    const start = calendarDateFromKey(event.fecha_inicio);
    const end = calendarDateFromKey(event.fecha_fin || event.fecha_inicio);
    for (let day = new Date(start); day <= end; day.setDate(day.getDate() + 1)) {
      const key = calendarDateKey(day);
      if (!dayEvents.has(key)) dayEvents.set(key, []);
      dayEvents.get(key).push(event);
    }
  });
  state.calendarAttendances.forEach(attendance => {
    if (!dayAttendances.has(attendance.fecha)) dayAttendances.set(attendance.fecha, []);
    dayAttendances.get(attendance.fecha).push(attendance);
  });

  const range = calendarGridRange(state.calendarMonth);
  const rangeStart = calendarDateKey(range.start);
  const rangeEnd = calendarDateKey(range.end);
  if (state.calendarSelectedDay < rangeStart || state.calendarSelectedDay > rangeEnd) {
    state.calendarSelectedDay = calendarDateKey(new Date(
      state.calendarMonth.getFullYear(),
      state.calendarMonth.getMonth(),
      1,
    ));
  }
  const dayHeaders = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']
    .map(day => `<div class="calendar-weekday">${day}</div>`).join('');
  const dayCells = [];
  for (const day = new Date(range.start); day <= range.end; day.setDate(day.getDate() + 1)) {
    const key = calendarDateKey(day);
    const isCurrentMonth = day.getMonth() === state.calendarMonth.getMonth();
    const isToday = key === calendarDateKey(new Date());
    const events = dayEvents.get(key) || [];
    const attendances = dayAttendances.get(key) || [];
    const eventMarkup = events.slice(0, 3).map(event => {
      const kind = event.tipo === 'LLEGADA_INSUMO' ? 'delivery' : 'dish';
      const color = calendarEventColor(event);
      const related = event.tipo === 'LLEGADA_INSUMO' ? event.insumo_nombre : event.menu_item_nombre;
      const time = event.hora_inicio ? `${calendarTimeLabel(event.hora_inicio)} ` : '';
      const status = event.estado === 'CANCELADO' ? ' · Cancelado' : event.estado === 'REALIZADO' ? ' · Realizado' : '';
      const text = `${time}${event.titulo}${related ? ` · ${related}` : ''}${status}`;
      const safeText = escHtml(text);
      return manager
        ? `<button type="button" class="calendar-event-chip ${kind} color-${color} ${event.estado.toLowerCase()}" data-calendar-event="${event.id}" title="${safeText}">${safeText}</button>`
        : `<div class="calendar-event-chip ${kind} color-${color} ${event.estado.toLowerCase()}" title="${safeText}">${safeText}</div>`;
    }).join('');
    const attendanceMarkup = attendances.slice(0, 2).map(attendance => {
      const time = formatLocalTime(attendance.hora_entrada_real);
      const text = `${time} ${attendance.empleado_nombre} · ${attendance.turno_nombre}`;
      return `<div class="calendar-attendance-chip" title="${escHtml(text)}">${escHtml(text)}</div>`;
    }).join('');
    const hiddenCount = Math.max(0, events.length - 3) + Math.max(0, attendances.length - 2);
    const more = hiddenCount
      ? `<span class="calendar-more">+${hiddenCount} más</span>` : '';
    const dayAction = manager
      ? `<button type="button" class="calendar-day-add" data-calendar-date="${key}" aria-label="Crear evento el ${key}">+</button>`
      : '';
    const isSelected = state.calendarMultiSelecting
      ? state.calendarSelectedDays.has(key)
      : key === state.calendarSelectedDay;
    dayCells.push(`
      <div class="calendar-day ${isCurrentMonth ? '' : 'outside-month'} ${isToday ? 'today' : ''} ${isSelected ? 'selected' : ''} ${state.calendarMultiSelecting ? 'multi-selecting' : ''}">
        <div class="calendar-day-header">
          <button type="button" class="calendar-day-select" data-calendar-detail-date="${key}" aria-label="${state.calendarMultiSelecting ? 'Seleccionar' : 'Ver detalles del'} ${key}" aria-pressed="${isSelected}">${day.getDate()}</button>${dayAction}
        </div>
        <div class="calendar-day-items">${eventMarkup}${attendanceMarkup}${more}</div>
      </div>
    `);
  }
  grid.innerHTML = `${dayHeaders}${dayCells.join('')}`;
  const monthEvents = state.calendarEvents.filter(event => {
    const start = calendarDateFromKey(event.fecha_inicio);
    const end = calendarDateFromKey(event.fecha_fin || event.fecha_inicio);
    return start.getMonth() === state.calendarMonth.getMonth()
      || end.getMonth() === state.calendarMonth.getMonth()
      || (start < range.start && end > range.start);
  });
  summary.innerHTML = `
    <span><strong>${monthEvents.length}</strong> evento${monthEvents.length === 1 ? '' : 's'} de planificación</span>
    <span><strong>${state.calendarAttendances.length}</strong> asistencia${state.calendarAttendances.length === 1 ? '' : 's'} registrada${state.calendarAttendances.length === 1 ? '' : 's'} en la vista</span>
  `;
  const selectionToolbar = document.getElementById('calendar-selection-toolbar');
  const selectionCount = document.getElementById('calendar-selection-count');
  const createSelectionButton = document.getElementById('calendar-selection-create');
  if (selectionToolbar && selectionCount && createSelectionButton) {
    const count = state.calendarSelectedDays.size;
    selectionToolbar.hidden = !state.calendarMultiSelecting;
    selectionCount.textContent = `${count} día${count === 1 ? '' : 's'} seleccionado${count === 1 ? '' : 's'}`;
    createSelectionButton.disabled = count < 2;
  }
  grid.querySelectorAll('[data-calendar-event]').forEach(button => {
    button.addEventListener('click', () => openCalendarEventModal(Number(button.dataset.calendarEvent)));
  });
  grid.querySelectorAll('[data-calendar-date]').forEach(button => {
    button.addEventListener('click', () => openCalendarEventModal(null, button.dataset.calendarDate));
  });
  grid.querySelectorAll('[data-calendar-detail-date]').forEach(button => {
    const dateKey = button.dataset.calendarDetailDate;
    button.addEventListener('pointerdown', () => {
      state.calendarSuppressClickDate = null;
      if (!manager || state.calendarMultiSelecting) return;
      clearTimeout(state.calendarPressTimer);
      state.calendarPressTimer = setTimeout(() => {
        state.calendarMultiSelecting = true;
        state.calendarSelectedDays.add(dateKey);
        state.calendarSelectedDay = dateKey;
        state.calendarSuppressClickDate = dateKey;
        renderCalendario();
      }, 450);
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(type => {
      button.addEventListener(type, () => clearTimeout(state.calendarPressTimer));
    });
    button.addEventListener('click', event => {
      if (state.calendarSuppressClickDate === dateKey) {
        state.calendarSuppressClickDate = null;
        return;
      }
      if (state.calendarMultiSelecting || (manager && event.shiftKey)) {
        state.calendarMultiSelecting = true;
        toggleCalendarSelectedDate(dateKey);
        renderCalendario();
        return;
      }
      state.calendarSelectedDay = button.dataset.calendarDetailDate;
      renderCalendario();
    });
  });
  renderCalendarDayDetails(state.calendarSelectedDay);
}

function renderCalendarDayDetails(dateKey) {
  const details = document.getElementById('calendar-day-details');
  const title = document.getElementById('calendar-day-title');
  const content = document.getElementById('calendar-day-content');
  if (!details || !title || !content) return;
  details.hidden = false;
  if (state.calendarMultiSelecting) {
    details.hidden = true;
    return;
  }
  title.textContent = calendarDateFromKey(dateKey).toLocaleDateString('es-NI', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const events = state.calendarEvents.filter(event =>
    event.fecha_inicio <= dateKey && (event.fecha_fin || event.fecha_inicio) >= dateKey
  );
  const attendances = state.calendarAttendances.filter(item => item.fecha === dateKey);
  const eventRows = events.map(event => {
    const arrival = event.tipo === 'LLEGADA_INSUMO';
    const color = calendarEventColor(event);
    const related = arrival ? event.insumo_nombre : event.menu_item_nombre;
    const time = event.hora_inicio
      ? `${calendarTimeLabel(event.hora_inicio)}–${calendarTimeLabel(event.hora_fin)}`
      : 'Todo el día';
    const dateRange = event.fecha_fin && event.fecha_fin !== event.fecha_inicio
      ? `${calendarDateFromKey(event.fecha_inicio).toLocaleDateString('es-NI')} – ${calendarDateFromKey(event.fecha_fin).toLocaleDateString('es-NI')}`
      : '';
    const quantity = event.cantidad_esperada
      ? `${event.cantidad_esperada} ${event.insumo_unidad_medida || ''}`.trim()
      : '';
    const status = event.estado === 'REALIZADO' ? 'Realizado' : event.estado === 'CANCELADO' ? 'Cancelado' : 'Planificado';
    const item = `
      <span class="calendar-detail-icon ${arrival ? 'delivery' : 'dish'} color-${color} material-symbols-outlined">${arrival ? 'local_shipping' : 'restaurant'}</span>
      <span class="calendar-detail-copy">
        <strong>${escHtml(event.titulo)}</strong>
        <span>${escHtml(related || '')}${quantity ? ` · ${escHtml(quantity)}` : ''}${event.proveedor_nombre ? ` · ${escHtml(event.proveedor_nombre)}` : ''}</span>
        <span>${escHtml(time)}${dateRange ? ` · ${escHtml(dateRange)}` : ''} · ${status}</span>
        ${event.descripcion ? `<span class="calendar-detail-note">${escHtml(event.descripcion)}</span>` : ''}
      </span>`;
    return calendarManager()
      ? `<button type="button" class="calendar-detail-row calendar-event-detail" data-calendar-event="${event.id}">${item}</button>`
      : `<div class="calendar-detail-row">${item}</div>`;
  }).join('');
  const attendanceRows = attendances.map(attendance => `
    <div class="calendar-detail-row attendance">
      <span class="calendar-detail-icon attendance material-symbols-outlined">badge</span>
      <span class="calendar-detail-copy">
        <strong>${escHtml(attendance.empleado_nombre)}</strong>
        <span>Turno ${escHtml(attendance.turno_nombre)}</span>
        <span>Entrada ${escHtml(formatLocalTime(attendance.hora_entrada_real))} · Salida ${attendance.hora_salida_real ? escHtml(formatLocalTime(attendance.hora_salida_real)) : 'En curso'}</span>
      </span>
    </div>
  `).join('');
  content.innerHTML = eventRows + attendanceRows
    || '<p class="calendar-day-empty">No hay eventos ni asistencias registrados para este día.</p>';
  content.querySelectorAll('[data-calendar-event]').forEach(button => {
    button.addEventListener('click', () => openCalendarEventModal(Number(button.dataset.calendarEvent)));
  });
}

async function loadCalendarCatalogs() {
  if (state.calendarCatalogsLoaded) return;
  const [menuItems, insumos, proveedores] = await Promise.all([
    api('/menu/items?incluir_inactivos=true'),
    api('/inventario/insumos'),
    api('/inventario/proveedores'),
  ]);
  state.calendarMenuItems = menuItems;
  state.calendarInsumos = insumos;
  state.calendarProveedores = proveedores;
  state.calendarCatalogsLoaded = true;
}

function fillCalendarSelect(id, rows, placeholder) {
  const select = document.getElementById(id);
  if (!select) return;
  select.innerHTML = `<option value="">${escHtml(placeholder)}</option>`
    + rows.map(row => `<option value="${row.id}">${escHtml(row.nombre)}</option>`).join('');
}

function setCalendarEventTypeFields() {
  const arrival = document.getElementById('calendar-event-type')?.value === 'LLEGADA_INSUMO';
  document.querySelectorAll('.calendar-arrival-fields').forEach(el => { el.hidden = !arrival; });
  document.querySelectorAll('.calendar-dish-field').forEach(el => { el.hidden = arrival; });
}

function updateCalendarQuantityUnit() {
  const select = document.getElementById('calendar-event-insumo');
  const hint = document.getElementById('calendar-quantity-unit');
  if (!select || !hint) return;
  const insumo = state.calendarInsumos.find(item => item.id === Number(select.value));
  hint.textContent = insumo?.unidad_medida
    ? `La cantidad se registra en ${insumo.unidad_medida}.`
    : 'La cantidad se registra en la unidad base del insumo.';
}

async function openCalendarEventModal(eventId = null, dateKey = null, bulkDates = []) {
  if (!calendarManager()) return;
  try {
    await loadCalendarCatalogs();
  } catch {
    return;
  }
  if (!eventId && bulkDates.length < 2 && state.calendarMultiSelecting) {
    state.calendarMultiSelecting = false;
    state.calendarSelectedDays.clear();
    renderCalendario();
  }
  fillCalendarSelect('calendar-event-dish', state.calendarMenuItems, 'Selecciona un platillo');
  fillCalendarSelect('calendar-event-insumo', state.calendarInsumos, 'Selecciona un insumo');
  fillCalendarSelect('calendar-event-provider', state.calendarProveedores, 'Sin proveedor asignado');

  const form = document.getElementById('calendar-event-form');
  form.reset();
  const existing = eventId
    ? state.calendarEvents.find(event => event.id === eventId)
    : null;
  document.getElementById('calendar-event-id').value = existing?.id || '';
  document.getElementById('calendar-event-title').textContent = existing ? 'Editar evento' : 'Nuevo evento';
  state.calendarBulkDates = existing ? [] : [...bulkDates].sort();
  const bulkHint = document.getElementById('calendar-bulk-hint');
  const dateRange = document.getElementById('calendar-event-date-range');
  bulkHint.hidden = state.calendarBulkDates.length < 2;
  bulkHint.textContent = state.calendarBulkDates.length >= 2
    ? `Se creará una copia del evento únicamente en estos ${state.calendarBulkDates.length} días seleccionados.`
    : '';
  dateRange.hidden = state.calendarBulkDates.length >= 2;
  document.querySelector(`input[name="calendar-event-color"][value="${calendarEventColor(existing || {})}"]`).checked = true;
  document.getElementById('calendar-event-type').value = existing?.tipo || 'DISPONIBILIDAD_PLATILLO';
  document.getElementById('calendar-event-dish').value = existing?.menu_item_id || '';
  document.getElementById('calendar-event-insumo').value = existing?.insumo_id || '';
  updateCalendarQuantityUnit();
  document.getElementById('calendar-event-provider').value = existing?.proveedor_id || '';
  document.getElementById('calendar-event-quantity').value = existing?.cantidad_esperada || '';
  document.getElementById('calendar-event-name').value = existing?.titulo || '';
  document.getElementById('calendar-event-start').value = existing?.fecha_inicio || state.calendarBulkDates[0] || dateKey || calendarDateKey(new Date());
  document.getElementById('calendar-event-end').value = existing?.fecha_fin || '';
  document.getElementById('calendar-event-time-start').value = existing?.hora_inicio?.slice(0, 5) || '';
  document.getElementById('calendar-event-time-end').value = existing?.hora_fin?.slice(0, 5) || '';
  document.getElementById('calendar-event-status').value = existing?.estado || 'PLANIFICADO';
  document.getElementById('calendar-event-description').value = existing?.descripcion || '';
  document.getElementById('delete-calendar-event').style.display = existing ? 'inline-flex' : 'none';
  setCalendarEventTypeFields();
  document.getElementById('modal-calendar-event').classList.add('show');
}

function closeCalendarEventModal() {
  document.getElementById('modal-calendar-event')?.classList.remove('show');
  state.calendarBulkDates = [];
  const bulkHint = document.getElementById('calendar-bulk-hint');
  const dateRange = document.getElementById('calendar-event-date-range');
  if (bulkHint) bulkHint.hidden = true;
  if (dateRange) dateRange.hidden = false;
}

async function saveCalendarEvent(event) {
  event.preventDefault();
  const id = document.getElementById('calendar-event-id').value;
  const tipo = document.getElementById('calendar-event-type').value;
  const fechaInicio = document.getElementById('calendar-event-start').value;
  const fechaFin = document.getElementById('calendar-event-end').value;
  const horaInicio = document.getElementById('calendar-event-time-start').value;
  const horaFin = document.getElementById('calendar-event-time-end').value;
  const titulo = document.getElementById('calendar-event-name').value.trim();
  if (!titulo || !fechaInicio) return showToast('Completa el título y la fecha inicial', 'warning');
  if (Boolean(horaInicio) !== Boolean(horaFin)) return showToast('Indica ambas horas o deja el evento sin horario', 'warning');
  if (fechaFin && fechaFin < fechaInicio) return showToast('La fecha final no puede ser anterior a la inicial', 'warning');
  if (horaInicio && (!fechaFin || fechaFin === fechaInicio) && horaFin <= horaInicio) {
    return showToast('La hora final debe ser posterior a la inicial', 'warning');
  }
  const menuItemId = document.getElementById('calendar-event-dish').value;
  const insumoId = document.getElementById('calendar-event-insumo').value;
  const proveedorId = document.getElementById('calendar-event-provider').value;
  if (tipo === 'DISPONIBILIDAD_PLATILLO' && !menuItemId) return showToast('Selecciona el platillo', 'warning');
  if (tipo === 'LLEGADA_INSUMO' && !insumoId) return showToast('Selecciona el insumo', 'warning');

  const quantity = document.getElementById('calendar-event-quantity').value;
  const body = {
    tipo,
    titulo,
    color_etiqueta: document.querySelector('input[name="calendar-event-color"]:checked')?.value || 'azul',
    descripcion: document.getElementById('calendar-event-description').value.trim() || null,
    fecha_inicio: fechaInicio,
    fecha_fin: fechaFin || null,
    hora_inicio: horaInicio || null,
    hora_fin: horaFin || null,
    estado: document.getElementById('calendar-event-status').value,
    menu_item_id: tipo === 'DISPONIBILIDAD_PLATILLO' ? Number(menuItemId) : null,
    insumo_id: tipo === 'LLEGADA_INSUMO' ? Number(insumoId) : null,
    proveedor_id: tipo === 'LLEGADA_INSUMO' && proveedorId ? Number(proveedorId) : null,
    cantidad_esperada: tipo === 'LLEGADA_INSUMO' && quantity ? Number(quantity) : null,
  };
  const button = document.getElementById('save-calendar-event');
  button.disabled = true;
  try {
    const bulk = !id && state.calendarBulkDates.length >= 2;
    if (bulk) {
      body.fecha_inicio = state.calendarBulkDates[0];
      body.fecha_fin = null;
      body.fechas = state.calendarBulkDates;
    }
    await api(id ? `/calendario/eventos/${id}` : bulk ? '/calendario/eventos/masivo' : '/calendario/eventos', {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(body),
    });
    closeCalendarEventModal();
    if (bulk) exitCalendarMultiSelect();
    showToast(id ? 'Evento actualizado' : bulk ? `Evento creado en ${body.fechas.length} días` : 'Evento creado', 'success');
    await loadCalendario();
  } catch {
    // api() reports the request error.
  } finally {
    button.disabled = false;
  }
}

async function deleteCalendarEvent() {
  const id = document.getElementById('calendar-event-id').value;
  if (!id || !window.confirm('¿Eliminar este evento del calendario?')) return;
  const button = document.getElementById('delete-calendar-event');
  button.disabled = true;
  try {
    await api(`/calendario/eventos/${id}`, { method: 'DELETE' });
    closeCalendarEventModal();
    showToast('Evento eliminado', 'success');
    await loadCalendario();
  } catch {
    // api() reports the request error.
  } finally {
    button.disabled = false;
  }
}

async function guardarGasto() {
  const fecha = document.getElementById('gasto-fecha')?.value;
  const categoria = document.getElementById('gasto-categoria')?.value;
  const monto = parseFloat(document.getElementById('gasto-monto')?.value);
  const concepto = document.getElementById('gasto-descripcion')?.value.trim();

  if (!fecha) return showToast('Selecciona una fecha', 'warning');
  if (!categoria) return showToast('Selecciona una categoría', 'warning');
  if (!monto || monto <= 0) return showToast('Ingresa un monto válido', 'warning');
  if (!concepto) return showToast('Ingresa una descripción', 'warning');

  const btn = document.getElementById('save-gasto-btn');
  btn.disabled = true;
  btn.textContent = 'Guardando…';
  try {
    await api('/gastos/', {
      method: 'POST',
      body: JSON.stringify({ categoria, monto, concepto, fecha }),
    });
    closeGastosModal();
    showToast('Gasto registrado con éxito', 'success');
    loadGastos();
  } catch { /* handled by api() */ }
  finally {
    btn.disabled = false;
    btn.textContent = 'Guardar Gasto';
  }
}

/* =========================================================================
   Descuentos Predeterminados (Administración)
   ========================================================================= */
let descuentoEditandoId = null;
let descModalTipo = 'PORCENTAJE';

async function loadDescuentos() {
  const cont = document.getElementById('descuentos-list');
  if (!cont) return;
  cont.innerHTML = '<p style="color:color-mix(in srgb, #9ca3af var(--mix-ink-pct), var(--mix-ink-base));padding:12px;grid-column:1/-1;">Cargando descuentos…</p>';
  try {
    const lista = await api('/descuentos/');
    if (!Array.isArray(lista) || !lista.length) {
      cont.innerHTML = '<p style="color:color-mix(in srgb, #9ca3af var(--mix-ink-pct), var(--mix-ink-base));padding:12px;grid-column:1/-1;">No hay descuentos creados. Toca "Nuevo Descuento".</p>';
      return;
    }
    cont.innerHTML = lista.map(d => {
      const val = d.tipo === 'PORCENTAJE' ? `${parseFloat(d.valor)}%` : `C$${parseFloat(d.valor).toFixed(2)}`;
      const tipoLabel = d.tipo === 'PORCENTAJE' ? 'Porcentaje' : 'Monto fijo';
      const inactivo = !d.activo;
      return `
      <div class="rounded-2xl bg-white border border-slate-100 p-4 shadow-sm" style="${inactivo ? 'opacity:0.6;' : ''}">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <p class="font-display text-lg font-extrabold text-brand-navy break-words">${escHtml(d.nombre)}</p>
            <p class="text-[12px] text-slate-500 mt-0.5">${tipoLabel}</p>
          </div>
          <span class="shrink-0 inline-flex items-center rounded-full px-3 py-1 text-[13px] font-extrabold" style="background:var(--turquesa-ola);color:color-mix(in srgb, #fff var(--mix-ink-pct), var(--mix-ink-base));">${val}</span>
        </div>
        ${inactivo ? '<p class="text-[11px] font-bold text-slate-400 mt-2">⏸️ NO DISPONIBLE</p>' : ''}
        <div class="flex gap-2 mt-3">
          <button class="btn btn-secondary" style="flex:1;min-height:36px;" onclick="openEditarDescuento(${d.id})">✏️ Editar</button>
          <button class="btn btn-secondary" style="flex:1;min-height:36px;color:var(--rojo-cangrejo);" onclick="eliminarDescuento(${d.id})">🗑️ Eliminar</button>
        </div>
      </div>`;
    }).join('');
    state.descuentosList = lista;
  } catch {
    cont.innerHTML = '<p style="color:color-mix(in srgb, #C54320 var(--mix-ink-pct), var(--mix-ink-base));padding:12px;grid-column:1/-1;">Error al cargar descuentos</p>';
  }
}

function setDescModalTipo(tipo) {
  descModalTipo = tipo;
  document.querySelectorAll('#desc-toggle .oc-disc-tab').forEach(t => {
    t.classList.toggle('active', t.dataset.tipo === tipo);
  });
  const label = document.getElementById('desc-valor-label');
  if (label) label.textContent = tipo === 'PORCENTAJE' ? 'Valor (%)' : 'Valor (C$)';
}
window.setDescModalTipo = setDescModalTipo;

function openNuevoDescuento() {
  descuentoEditandoId = null;
  descModalTipo = 'PORCENTAJE';
  document.getElementById('descuento-modal-title').textContent = '🏷️ Nuevo Descuento';
  document.getElementById('desc-nombre').value = '';
  document.getElementById('desc-valor').value = '';
  document.getElementById('desc-activo-group').style.display = 'none';
  setDescModalTipo('PORCENTAJE');
  document.getElementById('modal-descuento').classList.add('show');
}
window.openNuevoDescuento = openNuevoDescuento;

function openEditarDescuento(id) {
  const d = (state.descuentosList || []).find(x => x.id === id);
  if (!d) return;
  descuentoEditandoId = id;
  document.getElementById('descuento-modal-title').textContent = '✏️ Editar Descuento';
  document.getElementById('desc-nombre').value = d.nombre;
  document.getElementById('desc-valor').value = parseFloat(d.valor);
  document.getElementById('desc-activo').checked = !!d.activo;
  document.getElementById('desc-activo-group').style.display = '';
  setDescModalTipo(d.tipo === 'PORCENTAJE' ? 'PORCENTAJE' : 'MONTO');
  document.getElementById('modal-descuento').classList.add('show');
}
window.openEditarDescuento = openEditarDescuento;

function closeDescuentoModal() {
  document.getElementById('modal-descuento').classList.remove('show');
}
window.closeDescuentoModal = closeDescuentoModal;

async function guardarDescuento(e) {
  if (e) e.preventDefault();
  const nombre = document.getElementById('desc-nombre')?.value.trim();
  const valor = parseFloat(document.getElementById('desc-valor')?.value);
  if (!nombre) return showToast('Ingresa un nombre', 'warning');
  if (!valor || valor <= 0) return showToast('Ingresa un valor válido', 'warning');
  if (descModalTipo === 'PORCENTAJE' && valor > 100) return showToast('El porcentaje no puede ser mayor a 100', 'warning');

  const btn = document.getElementById('save-descuento-btn');
  btn.disabled = true;
  btn.textContent = 'Guardando…';
  try {
    if (descuentoEditandoId) {
      const activo = document.getElementById('desc-activo')?.checked;
      await api(`/descuentos/${descuentoEditandoId}`, {
        method: 'PUT',
        body: JSON.stringify({ nombre, tipo: descModalTipo, valor, activo }),
      });
      showToast('Descuento actualizado', 'success');
    } else {
      await api('/descuentos/', {
        method: 'POST',
        body: JSON.stringify({ nombre, tipo: descModalTipo, valor }),
      });
      showToast('Descuento creado', 'success');
    }
    closeDescuentoModal();
    loadDescuentos();
  } catch { /* handled by api() */ }
  finally {
    btn.disabled = false;
    btn.textContent = 'Guardar';
  }
}
window.guardarDescuento = guardarDescuento;

async function eliminarDescuento(id) {
  const d = (state.descuentosList || []).find(x => x.id === id);
  if (!confirm(`¿Eliminar el descuento "${d ? d.nombre : id}"?`)) return;
  try {
    await api(`/descuentos/${id}`, { method: 'DELETE' });
    showToast('Descuento eliminado', 'success');
    loadDescuentos();
  } catch { /* handled by api() */ }
}
window.eliminarDescuento = eliminarDescuento;

/*    =========================================================================
   Tables (Salón)
   ========================================================================= */
let activeEstadoFilter = 'all';
let activeZonaFilter = 'all';
let activeMgmtCatFilter = 'all';
let activeMgmtStatusFilter = 'activos';
let activeCartaCatFilter = 'all';
let cartaSearch = '';

async function loadTables() {
  try {
    const [zonas, mesasFlat] = await Promise.all([
      api('/salon/zonas'),
      api('/salon/mesas'),
    ]);
    state.zonas = zonas;
    state.tables = mesasFlat.map(m => {
      const zona = zonas.find(z => z.id === m.zona_id);
      return { ...m, zona_nombre: zona?.nombre || 'Zona ' + m.zona_id };
    });
    state.tablesLoaded = true;
    renderZonasFilters(zonas);
    applyTableFilters();
    actualizarOcupacion();
    enriquecerMesasOcupadas();
  } catch { state.tables = []; state.tablesLoaded = false; renderTables([]); actualizarOcupacion(); }
}

function renderZonasFilters(zonas) {
  const container = document.getElementById('zona-filters');
  if (!container) return;
  container.innerHTML = `
    <button type="button" class="shrink-0 flex items-center gap-1.5 h-8 px-3.5 rounded-full text-xs font-semibold border-2 border-slate-200 bg-white text-slate-600 aria-selected:bg-brand-coral aria-selected:text-white aria-selected:border-brand-coral" data-zona="all" role="tab" aria-selected="true">🗺️ Todas las Zonas</button>
    ${zonas.map(z => `<button type="button" class="shrink-0 flex items-center gap-1.5 h-8 px-3.5 rounded-full text-xs font-semibold border-2 border-slate-200 bg-white text-slate-600 aria-selected:bg-brand-coral aria-selected:text-white aria-selected:border-brand-coral" data-zona="${z.id}" role="tab" aria-selected="false">📍 ${z.nombre}</button>`).join('')}
  `;
  container.querySelectorAll('[data-zona]').forEach(chip => {
    chip.addEventListener('click', () => {
      container.querySelectorAll('[data-zona]').forEach(c => {
        c.classList.remove('active');
        c.setAttribute('aria-selected', 'false');
      });
      chip.classList.add('active');
      chip.setAttribute('aria-selected', 'true');
      activeZonaFilter = chip.dataset.zona;
      applyTableFilters();
    });
  });
}

function applyTableFilters() {
  let filtered = state.tables;
  if (activeEstadoFilter !== 'all') {
    filtered = filtered.filter(t => t.estado === activeEstadoFilter);
  }
  if (activeZonaFilter !== 'all') {
    filtered = filtered.filter(t => String(t.zona_id) === activeZonaFilter);
  }
  renderTables(filtered);
}

const ESTADO_MESA = {
  LIBRE: {
    label: 'Libre', border: 'border-emerald-200', iconBox: 'bg-emerald-50 text-emerald-600', icon: 'table_restaurant',
    badge: 'border-emerald-100 text-emerald-700', dot: 'bg-emerald-500',
    statusClass: 'text-emerald-600', statusIcon: 'check_circle', statusText: 'Lista p/ asignar',
    rows: [
      { icon: 'chair', text: m => `Capacidad ${m.capacidad} personas` },
      { icon: 'cleaning_services', text: () => 'Limpia y montada' },
    ],
    footer: 'border-2 border-slate-200 text-brand-navy bg-white', footerIcon: 'add', footerText: 'Abrir comanda', extra: 'add_circle',
  },
  OCUPADA: {
    label: 'Ocupada', border: 'border-brand-coral/25', iconBox: 'bg-brand-coral/10 text-brand-coral', icon: 'restaurant',
    badge: 'border-brand-coral/15 text-brand-coral', dot: 'bg-brand-coral',
    statusClass: 'text-brand-coral', statusIcon: 'timer', statusText: 'En atención',
    rows: [
      { icon: 'person', text: () => '<span class="oc-mesero">Asignando…</span>' },
      { icon: 'groups', text: m => `Hasta ${m.capacidad} comensales` },
    ],
    footer: 'bg-brand-turquoise text-white', footerIcon: 'receipt_long', footerText: m => `Cuenta: <span class="oc-total">C$ —</span>`, extra: '',
  },
  RESERVADA: {
    label: 'Reservada', border: 'border-brand-sun/40', iconBox: 'bg-brand-sun/15 text-amber-500', icon: 'event_available',
    badge: 'border-brand-sun/40 text-amber-600', dot: 'bg-amber-400',
    statusClass: 'text-amber-500', statusIcon: 'schedule', statusText: 'Apartada',
    rows: [
      { icon: 'event', text: () => 'Reserva activa' },
    ],
    footer: 'border-2 border-brand-sun/40 text-amber-600 bg-white', footerIcon: 'lock', footerText: 'Reservada', extra: '',
  },
  MANTENIMIENTO: {
    label: 'Mantenimiento', border: 'border-slate-200', iconBox: 'bg-slate-100 text-slate-500', icon: 'build',
    badge: 'border-slate-200 text-slate-500', dot: 'bg-slate-400',
    statusClass: 'text-slate-500', statusIcon: 'warning', statusText: 'Fuera de servicio',
    rows: [
      { icon: 'construction', text: () => 'En reparación' },
    ],
    footer: 'border-2 border-slate-200 text-slate-400 bg-white opacity-80', footerIcon: 'settings', footerText: 'Mantenimiento', extra: '',
  },
};

function tableCardHTML(m) {
  const estado = m.estado || 'LIBRE';
  const s = ESTADO_MESA[estado] || ESTADO_MESA.LIBRE;
  const zona = m.zona_nombre || 'Zona ' + m.zona_id;
  const fusionColor = /^#[0-9a-fA-F]{6}$/.test(m.color_fusion || '')
    ? normalizarColorFusion(m.color_fusion, m.grupo_fusion_id)
    : '';
  const esFusion = Boolean(m.grupo_fusion_id && fusionColor);
  const seleccionadaParaFusion = state.fusionSeleccionIds.includes(m.id);
  const fusionTitle = esFusion
    ? (state.tables || [])
        .filter(t => t.grupo_fusion_id === m.grupo_fusion_id)
        .map(t => `Mesa ${t.numero}`)
        .join(' · ')
    : '';
  const rows = s.rows.map(r => `
        <div class="tm-detail flex items-center gap-1.5 text-xs text-slate-600">
          <span class="material-symbols-outlined text-[14px] text-slate-400">${r.icon}</span><span>${r.text(m)}</span>
        </div>`).join('');
  const footerText = typeof s.footerText === 'function' ? s.footerText(m) : s.footerText;
  const fusionAction = ['LIBRE', 'OCUPADA'].includes(estado)
    ? `<button type="button" class="tm-fusion-action${seleccionadaParaFusion ? ' selected' : ''}" data-fusion-start="${m.id}" ${seleccionadaParaFusion ? 'aria-pressed="true"' : ''}>
        <span class="material-symbols-outlined">${seleccionadaParaFusion ? 'check' : 'table_bar'}</span>
        ${state.fusionSeleccionando ? seleccionadaParaFusion ? 'Mesa seleccionada' : 'Elegir mesa' : 'Fusionar'}
      </button>`
    : '';
  const desfusionAction = esFusion
    ? `<button type="button" class="tm-unfusion-action" data-unfusion="${m.id}">
        <span class="material-symbols-outlined">link_off</span>Quitar fusión
      </button>`
    : '';
  return `
      <article class="relative flex flex-col justify-between gap-2 bg-white rounded-2xl p-2.5 sm:p-3.5 ${s.border} border-2 cursor-pointer shadow-[0_1px_2px_rgba(15,23,42,0.05)] transition active:scale-[0.98]${esFusion ? ' mesa-fusionada' : ''}${seleccionadaParaFusion ? ' fusion-mesa-seleccionada' : ''}"
               data-mesa-id="${m.id}" data-estado="${estado}" data-zona-id="${m.zona_id}" role="button" tabindex="0"
               ${esFusion ? `style="--fusion-color:${fusionColor};--fusion-ink:${textoContrasteFusion(fusionColor)};"` : ''}
               aria-label="Mesa ${m.numero}${m.apodo ? ', ' + m.apodo : ''}, ${estado.toLowerCase()}${esFusion ? ', fusionada' : ''}">
        <div class="tm-head flex items-start gap-2.5 flex-wrap">
          <div class="tm-icon grid place-items-center w-8 h-8 rounded-lg shrink-0 ${s.iconBox}">
            <span class="material-symbols-outlined text-[18px]">${s.icon}</span>
          </div>
          <div class="min-w-0 flex-1 leading-tight">
            <h3 class="tm-name font-display font-bold text-sm sm:text-base text-slate-900 whitespace-nowrap">Mesa ${m.numero}</h3>
            <span class="tm-zona block text-[11px] font-medium text-slate-400">${zona}</span>
            ${m.apodo ? `<span class="oc-apodo mt-0.5 inline-flex items-center gap-0.5 text-[11px] font-bold text-brand-coral"><span class="material-symbols-outlined text-[12px]">tag</span>${escHtml(m.apodo)}</span>` : ''}
            ${esFusion ? `<span class="tm-fusion-badge" title="${escHtml(fusionTitle)}"><span class="material-symbols-outlined text-[12px]">link</span>${m.mesa_principal_id === null ? 'Principal' : 'Fusión'}</span>` : ''}
          </div>
          <span class="tm-badge ml-auto shrink-0 inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border ${s.badge}">
            <span class="w-1.5 h-1.5 rounded-full ${s.dot}${estado === 'OCUPADA' ? ' animate-ping' : ''}"></span>${s.label}
          </span>
        </div>
        <div class="flex items-center gap-1.5 text-xs font-semibold ${s.statusClass}">
          <span class="material-symbols-outlined text-[15px] mb-0.5">${s.statusIcon}</span><span class="oc-status">${s.statusText}</span>
        </div>
        <div class="space-y-1">${rows}</div>
        <div class="tm-foot mt-0.5 flex items-center justify-between py-1.5 px-2 rounded-lg text-xs font-semibold ${s.footer}">
          <span class="flex items-center gap-1.5"><span class="material-symbols-outlined text-[16px]">${s.footerIcon}</span>${footerText}</span>
          ${s.extra ? `<span class="material-symbols-outlined text-[16px]">${s.extra}</span>` : ''}
        </div>
        ${fusionAction}
        ${desfusionAction}
      </article>`;
}

function renderTables(mesas) {
  const grid = document.getElementById('table-grid');
  if (!grid) return;
  if (!mesas || mesas.length === 0) {
    grid.innerHTML = '<p class="text-center text-slate-400" style="grid-column:1/-1;padding:32px;font-size:13px;">No hay mesas configuradas</p>';
    return;
  }
  grid.innerHTML = mesas.map(tableCardHTML).join('');

  grid.querySelectorAll('[data-mesa-id]').forEach(card => {
    card.querySelector('[data-fusion-start]')?.addEventListener('click', event => {
      event.stopPropagation();
      const mesaId = Number(event.currentTarget.dataset.fusionStart);
      if (state.fusionSeleccionando) {
        seleccionarMesaEnMapaParaFusion(mesaId);
      } else {
        iniciarSeleccionFusionEnMapa(mesaId);
      }
    });
    card.querySelector('[data-unfusion]')?.addEventListener('click', event => {
      event.stopPropagation();
      void deshacerFusionMesas(Number(event.currentTarget.dataset.unfusion));
    });
    card.addEventListener('click', () => {
      const mesaId = parseInt(card.dataset.mesaId);
      if (state.fusionSeleccionando) {
        seleccionarMesaEnMapaParaFusion(mesaId);
        return;
      }
      const estado = card.dataset.estado;
      const mesa = state.tables.find(t => t.id === mesaId);
      if (estado === 'LIBRE') {
        openOrderModal(mesaId, mesa?.numero || '?');
      } else if (estado === 'OCUPADA') {
        openDetalleMesaOcupada(mesaId);
      } else {
        showToast(`Mesa ${mesa?.numero || '?'} está ${estado.toLowerCase()}`, 'warning');
      }
    });
  });
}

function actualizarOcupacion() {
  const ts = state.tables || [];
  const total = ts.length;
  const ocupadas = ts.filter(t => t.estado === 'OCUPADA').length;
  const pct = total ? Math.round((ocupadas / total) * 100) : 0;
  const set2 = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set2('cnt-all', total);
  set2('cnt-libre', ts.filter(t => t.estado === 'LIBRE').length);
  set2('cnt-ocupada', ocupadas);
  set2('cnt-reservada', ts.filter(t => t.estado === 'RESERVADA').length);
  set2('occupancy-pct', pct + '%');
  set2('occupancy-count', ocupadas + '/' + total);
  const bar = document.getElementById('occupancy-bar');
  if (bar) bar.style.width = pct + '%';
}

function enriquecerMesasOcupadas() {
  const ocupadas = state.tables.filter(t => t.estado === 'OCUPADA' && t.id);
  const principales = ocupadas.filter(m => !m.grupo_fusion_id || m.mesa_principal_id === null);
  principales.forEach(m => {
    const grupo = m.grupo_fusion_id
      ? ocupadas.filter(t => t.grupo_fusion_id === m.grupo_fusion_id)
      : [m];
    const ids = [...new Set(grupo.map(t => t.id).filter(Boolean))];
    Promise.all(ids.map(id => api('/ordenes/?mesa_id=' + id).catch(() => [])))
      .then(respuestas => {
        const mapa = new Map();
        respuestas.flat().forEach(o => {
          if (!o || ['PAGADA', 'CANCELADA'].includes(o.estado) || o.anulada) return;
          mapa.set(o.id, o);
        });
        const activas = [...mapa.values()].sort((a, b) =>
          new Date(a.fecha_creacion || 0) - new Date(b.fecha_creacion || 0) || a.id - b.id
        );
        grupo.forEach(t => {
          t._ordenes = activas;
          t._orden = activas[0] || null;
          if (activas.length) actualizarCardOcupada(t, activas);
        });
      })
      .catch(() => {});
  });
}

function actualizarCardOcupada(m, ordenes) {
  const card = document.querySelector(`#table-grid [data-mesa-id="${m.id}"]`);
  if (!card) return;

  const lista = (Array.isArray(ordenes) ? ordenes : [ordenes]).filter(Boolean);
  if (!lista.length) return;
  const primera = lista[0];
  const totalCuenta = lista.reduce((n, o) => n + parseFloat(o.total || 0), 0);

  const time = card.querySelector('.oc-status');
  const mesero = card.querySelector('.oc-mesero');
  const total = card.querySelector('.oc-total');

  if (time) {
    const hace = getTiempoTranscurrido(primera.fecha_creacion);
    time.textContent = lista.length > 1
      ? `${lista.length} comandas · ${hace}`
      : 'Hace ' + hace;
  }
  const nombreMesero = primera.mesero?.nombre || primera.mesero?.username || '';
  if (mesero) mesero.textContent = nombreMesero || 'Sin asignar';
  if (total) total.textContent = 'C$' + totalCuenta.toFixed(2);
}

/* =========================================================================
   Table Filtering (Estado)
   ========================================================================= */
document.querySelectorAll('[data-filter]').forEach(chip => {
  chip.addEventListener('click', () => {
    document.querySelectorAll('[data-filter]').forEach(c => {
      c.classList.remove('active');
      c.setAttribute('aria-selected', 'false');
    });
    chip.classList.add('active');
    chip.setAttribute('aria-selected', 'true');
    activeEstadoFilter = chip.dataset.filter;
    applyTableFilters();
  });
});

/* =========================================================================
   Salon Management (Gestionar Mesas)
   ========================================================================= */
function openGestionMesas() {
  document.getElementById('gestion-mesa-id').value = '';
  document.getElementById('gestion-mesa-numero').value = '';
  document.getElementById('gestion-mesa-capacidad').value = '4';
  document.getElementById('gestion-form-title').textContent = 'Nueva Mesa';
  document.getElementById('gestion-cancelar-edicion').style.display = 'none';
  const panel = document.getElementById('zonas-panel');
  if (panel) panel.style.display = 'none';
  document.getElementById('modal-gestion-mesas').classList.add('show');
  loadGestionMesas();
}

function closeGestionMesas() {
  document.getElementById('modal-gestion-mesas').classList.remove('show');
}

async function loadGestionMesas() {
  try {
    const zonas = await api('/salon/zonas');
    state.zonas = zonas;
    const zonaSelect = document.getElementById('gestion-mesa-zona');
    zonaSelect.innerHTML = zonas.map(z =>
      `<option value="${z.id}">${z.nombre}</option>`
    ).join('');

    renderZonasList(zonas);

    const mesas = await api('/salon/mesas');
    renderGestionMesasList(mesas);
  } catch { /* handled by api() */ }
}

function renderZonasList(zonas) {
  const list = document.getElementById('zonas-list');
  if (!list) return;
  if (!zonas || zonas.length === 0) {
    list.innerHTML = '<p style="font-size:12px;color:color-mix(in srgb, #9ca3af var(--mix-ink-pct), var(--mix-ink-base));text-align:center;padding:8px;">No hay zonas creadas</p>';
    return;
  }
  list.innerHTML = zonas.map(z => {
    const count = (z.mesas || []).length;
    return `
      <div style="display:flex;align-items:center;gap:8px;padding:6px 10px;background:color-mix(in srgb, #fff var(--mix-surface-pct), var(--mix-surface-base));border:1px solid color-mix(in srgb, #e5e7eb var(--mix-border-pct), var(--mix-border-base));border-radius:8px;margin-bottom:4px;">
        <span style="flex:1;font-size:13px;font-weight:600;">📍 ${z.nombre}</span>
        <span style="font-size:11px;color:color-mix(in srgb, #9ca3af var(--mix-ink-pct), var(--mix-ink-base));">${count} mesa(s)</span>
        <button class="btn btn-secondary" style="font-size:11px;padding:3px 8px;color:#C54320;${count > 0 ? 'opacity:0.4;pointer-events:none;' : ''}" onclick="eliminarZona(${z.id}, '${z.nombre.replace(/'/g, "\\'")}')" title="${count > 0 ? 'Tiene mesas — no se puede eliminar' : 'Eliminar zona'}">🗑</button>
      </div>`;
  }).join('');
}

function renderGestionMesasList(mesas) {
  const list = document.getElementById('gestion-mesas-list');
  if (!mesas || mesas.length === 0) {
    list.innerHTML = '<p class="text-center text-muted" style="padding:16px;">No hay mesas registradas</p>';
    return;
  }
  const estadoColors = {
    LIBRE: 'background:#dcfce7;color:#166534;',
    OCUPADA: 'background:#fee2e2;color:#991b1b;',
    RESERVADA: 'background:#fef9c3;color:#854d0e;',
    MANTENIMIENTO: 'background:#e5e7eb;color:#374151;',
  };
  list.innerHTML = mesas.map(m => `
    <div style="display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid color-mix(in srgb, #e5e7eb var(--mix-border-pct), var(--mix-border-base));border-radius:10px;margin-bottom:6px;">
      <div style="flex:1;">
        <span style="font-weight:600;font-size:14px;">Mesa ${m.numero}</span>
        <span style="font-size:12px;color:color-mix(in srgb, #6b7280 var(--mix-ink-pct), var(--mix-ink-base));margin-left:6px;">ID: ${m.id}</span>
      </div>
      <span style="font-size:12px;padding:2px 8px;border-radius:999px;${estadoColors[m.estado] || ''}">${m.estado}</span>
      <span style="font-size:12px;color:color-mix(in srgb, #6b7280 var(--mix-ink-pct), var(--mix-ink-base));">👥 ${m.capacidad}</span>
      <button class="btn btn-secondary" style="font-size:12px;padding:4px 10px;" onclick="editarMesa(${m.id})">✏️</button>
      <button class="btn btn-secondary" style="font-size:12px;padding:4px 10px;color:color-mix(in srgb, #C54320 var(--mix-ink-pct), var(--mix-ink-base));" onclick="eliminarMesa(${m.id}, ${m.numero})">🗑</button>
    </div>`).join('');
}

async function editarMesa(mesaId) {
  try {
    const mesas = await api('/salon/mesas');
    const mesa = mesas.find(m => m.id === mesaId);
    if (!mesa) return showToast('Mesa no encontrada', 'error');

    document.getElementById('gestion-mesa-id').value = mesa.id;
    document.getElementById('gestion-mesa-numero').value = mesa.numero;
    document.getElementById('gestion-mesa-capacidad').value = mesa.capacidad;
    document.getElementById('gestion-form-title').textContent = `Editar Mesa #${mesa.numero}`;
    document.getElementById('gestion-cancelar-edicion').style.display = '';

    const zonaSelect = document.getElementById('gestion-mesa-zona');
    if (zonaSelect.querySelector(`option[value="${mesa.zona_id}"]`)) {
      zonaSelect.value = mesa.zona_id;
    }
  } catch { /* handled */ }
}

async function eliminarMesa(mesaId, numero) {
  if (!confirm(`¿Eliminar la Mesa ${numero}?`)) return;
  try {
    await api(`/salon/mesas/${mesaId}`, { method: 'DELETE' });
    showToast(`Mesa ${numero} eliminada`, 'success');
    await loadGestionMesas();
    await loadTables();
  } catch { /* handled by api() */ }
}

/* --- Zonas CRUD (within Gestionar Mesas modal) --- */
function toggleZonasPanel() {
  const panel = document.getElementById('zonas-panel');
  if (!panel) return;
  panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
}

async function guardarZona() {
  const input = document.getElementById('zona-nueva-nombre');
  const nombre = input?.value.trim();
  if (!nombre) return showToast('Ingresa un nombre para la zona', 'warning');
  try {
    await api('/salon/zonas', {
      method: 'POST',
      body: JSON.stringify({ nombre }),
    });
    input.value = '';
    showToast(`Zona '${nombre}' creada`, 'success');
    await loadGestionMesas();
    await loadTables();
  } catch { /* handled by api() */ }
}

async function eliminarZona(zonaId, nombre) {
  if (!confirm(`¿Eliminar la zona "${nombre}"? Solo se puede si no tiene mesas.`)) return;
  try {
    await api(`/salon/zonas/${zonaId}`, { method: 'DELETE' });
    showToast(`Zona '${nombre}' eliminada`, 'success');
    await loadGestionMesas();
    await loadTables();
  } catch { /* handled by api() */ }
}

async function guardarMesa() {
  const id = document.getElementById('gestion-mesa-id').value;
  const numero = parseInt(document.getElementById('gestion-mesa-numero').value);
  const capacidad = parseInt(document.getElementById('gestion-mesa-capacidad').value) || 4;
  const zona_id = parseInt(document.getElementById('gestion-mesa-zona').value);

  if (!numero || numero <= 0) return showToast('Ingresa un número válido', 'warning');
  if (!zona_id) return showToast('Selecciona una zona', 'warning');

  try {
    if (id) {
      await api(`/salon/mesas/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ numero, capacidad, zona_id }),
      });
      showToast('Mesa actualizada', 'success');
    } else {
      await api('/salon/mesas', {
        method: 'POST',
        body: JSON.stringify({ numero, capacidad, zona_id }),
      });
      showToast('Mesa creada', 'success');
    }
    document.getElementById('gestion-mesa-id').value = '';
    document.getElementById('gestion-mesa-numero').value = '';
    document.getElementById('gestion-mesa-capacidad').value = '4';
    document.getElementById('gestion-form-title').textContent = 'Nueva Mesa';
    document.getElementById('gestion-cancelar-edicion').style.display = 'none';
    await loadGestionMesas();
    await loadTables();
  } catch { /* handled by api() */ }
}

/* =========================================================================
   KDS — Kitchen Display System
   ========================================================================= */
let cocinaTab = 'cocina';
let cocinaOrdenes = [];
let cocinaHistorial = [];

const ESTADO_PILL_KDS = {
  PENDIENTE:   { label: 'Nueva',          cls: 'bg-brand-coral/10 text-brand-coral' },
  PREPARANDO:  { label: 'En Preparación', cls: 'bg-brand-turquoise/10 text-brand-turquoise' },
  ENTREGADA:   { label: 'Lista',          cls: 'bg-emerald-50 text-emerald-600' },
  PAGADA:      { label: 'Pagada',         cls: 'bg-slate-100 text-slate-500' },
  CANCELADA:   { label: 'Cancelada',      cls: 'bg-slate-100 text-slate-400' },
};

function renderCocinaTabCounts() {
  const set2 = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  const enCocina = cocinaOrdenes.filter(o => o.estado === 'PENDIENTE' || o.estado === 'PREPARANDO').length;
  const listas = cocinaOrdenes.filter(o => o.estado === 'ENTREGADA').length;
  set2('kc-count-cocina', enCocina);
  set2('kc-count-lista', listas);
}

async function loadCocinaOrdenes() {
  const grid = document.getElementById('cocina-grid');
  if (!grid) return;
  try {
    if (!state.tablesLoaded) {
      state.tables = await api('/salon/mesas');
      state.tablesLoaded = true;
    }
    // Solo las comandas vivas: el historial (PAGADA/CANCELADA) se pide
    // únicamente cuando el usuario abre esa pestaña, para que el refresco
    // automático no traiga toda la venta histórica cada 15 segundos.
    const activas = await api('/ordenes/?solo_activas=true');
    if (cocinaTab === 'historial') {
      const [pagadas, canceladas] = await Promise.all([
        api('/ordenes/?estado=PAGADA').catch(() => []),
        api('/ordenes/?estado=CANCELADA').catch(() => []),
      ]);
      cocinaHistorial = [...pagadas, ...canceladas];
    }
    cocinaOrdenes = [...activas, ...cocinaHistorial];
    renderCocinaCards();
    renderCocinaTabCounts();
  } catch {
    grid.innerHTML = '<p style="grid-column:1/-1;text-align:center;color:color-mix(in srgb, #C54320 var(--mix-ink-pct), var(--mix-ink-base));padding:32px;">Error al cargar órdenes</p>';
  }
}

function renderCocinaCards() {
  const grid = document.getElementById('cocina-grid');
  if (!grid) return;

  let filtered;
  if (cocinaTab === 'cocina') {
    filtered = cocinaOrdenes.filter(o => o.estado === 'PENDIENTE' || o.estado === 'PREPARANDO');
  } else if (cocinaTab === 'lista') {
    filtered = cocinaOrdenes.filter(o => o.estado === 'ENTREGADA');
  } else {
    filtered = cocinaOrdenes.filter(o => o.estado === 'PAGADA' || o.estado === 'CANCELADA');
  }

  if (!filtered.length) {
    const emptyMsg = cocinaTab === 'cocina'
      ? 'No hay órdenes en cocina'
      : cocinaTab === 'lista'
        ? 'No hay órdenes listas para servir'
        : 'No hay historial de órdenes';
    grid.innerHTML = `<div class="text-center text-slate-400 py-12 text-[13px]" style="grid-column:1/-1;">${emptyMsg}</div>`;
    return;
  }

  grid.innerHTML = filtered.map(o => {
    const esParaLlevar = !o.mesa_id;
    const mesaOrden = esParaLlevar
      ? null
      : state.tables.find(m => m.id === o.mesa_id);
    const zona = esParaLlevar ? 'Salón' : (o.mesa?.zona?.nombre || '—');
    const mesaLabel = esParaLlevar
      ? 'Para Llevar'
      : mesaOrden
        ? textoMesasGrupo(mesaOrden)
        : `Mesa ${o.mesa?.numero || o.mesa_id}`;
    const mesero = o.mesero?.username || `Usuario #${o.mesero_id}`;
    const tiempo = getTiempoTranscurrido(o.fecha_creacion);
    const minutos = getMinutosTranscurrido(o.fecha_creacion);
    const tiempoClass = minutos > 20 ? 'kc-tiempo-urgente' : minutos > 8 ? 'kc-tiempo-ok' : 'kc-tiempo-calmado';
    const pill = ESTADO_PILL_KDS[o.estado] || ESTADO_PILL_KDS.PENDIENTE;
    const showActions = o.estado !== 'PAGADA' && o.estado !== 'CANCELADA';

    const itemsHtml = (o.detalles || []).map(d => {
      const nombre = d.producto_nombre || `Producto #${d.producto_id}`;
      const bebida = d.es_bebida
        ? '<span class="kc-tag-bebida" title="Bebida: no pasa por cocina">Listo para servir</span>'
        : '';
      const notas = d.notas ? `
            <span class="kc-notas"><span class="material-symbols-outlined text-[12px]">info</span>${d.notas}</span>` : '';
      return `
          <li class="flex items-start justify-between gap-2 px-3.5 py-2 border-b border-slate-100 last:border-none">
            <span class="kc-qty">${d.cantidad}×</span>
            <span class="min-w-0 flex-1">
              <span class="block text-[13px] font-semibold text-slate-700 leading-snug">${nombre}${bebida}</span>
              ${notas}
            </span>
          </li>`;
    }).join('');

    const actionsHtml = showActions ? (() => {
      const cobrarBtn = `<button type="button" class="kc-btn-cobrar" onclick="cobrarOrden(${o.id})"><span class="material-symbols-outlined text-[18px]">payments</span>Cobrar</button>`;
      const cancelBtn = `<button type="button" class="kc-btn-cancelar" onclick="cambiarEstadoKDS(${o.id}, 'CANCELADA')" title="Cancelar orden"><span class="material-symbols-outlined text-[16px]">close</span>Cancelar</button>`;
      const editarBtn = `<button type="button" class="kc-btn-editar" onclick="editarOrdenKDS(${o.id})" title="Agregar o modificar ítems"><span class="material-symbols-outlined text-[18px]">edit_note</span>Editar</button>`;
      if (o.estado === 'PENDIENTE') {
        return `<div class="kc-actions">
            <button type="button" class="kc-btn-entregar kc-btn-coral kc-btn-principal" onclick="cambiarEstadoKDS(${o.id}, 'PREPARANDO')"><span class="material-symbols-outlined">local_fire_department</span>Empezar Preparación</button>
            ${editarBtn}
            ${cobrarBtn}
            ${cancelBtn}
          </div>`;
      }
      if (o.estado === 'PREPARANDO') {
        return `<div class="kc-actions">
            <button type="button" class="kc-btn-entregar kc-btn-turquoise kc-btn-principal" onclick="cambiarEstadoKDS(${o.id}, 'ENTREGADA')"><span class="material-symbols-outlined">room_service</span>¡Listo! Avisar al Mesero</button>
            ${editarBtn}
            ${cobrarBtn}
            ${cancelBtn}
          </div>`;
      }
      return `<div class="kc-actions">
          ${editarBtn}
          ${cobrarBtn}
          ${cancelBtn}
        </div>`;
    })() : '';

    return `
      <article class="kc-card animate-in">
        <header class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <span class="material-symbols-outlined text-[16px] text-slate-400 shrink-0">${esParaLlevar ? 'shopping_bag' : 'table_restaurant'}</span>
              <h3 class="font-display font-extrabold text-sm text-brand-navy truncate">${mesaLabel}</h3>
            </div>
            <p class="text-[11px] font-medium text-slate-500 mt-0.5 truncate">📍 ${zona} · 🧑‍🍳 ${mesero} · Orden #${o.id}</p>
          </div>
          <div class="shrink-0 flex flex-col items-end gap-1">
            <span class="kc-tiempo ${tiempoClass}"><span class="material-symbols-outlined text-[14px]">timer</span>${tiempo}</span>
            <span class="text-[9px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${pill.cls}">${pill.label}</span>
          </div>
        </header>
        <ul class="kc-items mt-2.5">${itemsHtml}</ul>
        <div class="flex items-center justify-between mt-3 px-3.5">
          <span class="text-[13px] font-extrabold text-brand-navy">C$${parseFloat(o.total || 0).toFixed(2)}</span>
          <span class="text-[10px] font-semibold text-slate-400 uppercase tracking-wide">${(o.detalles || []).length} ítem${(o.detalles || []).length === 1 ? '' : 's'}</span>
        </div>
        ${actionsHtml}
      </article>`;
  }).join('');
}

function getTiempoTranscurrido(fechaCreacion) {
  const diff = Date.now() - new Date(fechaCreacion).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Ahora';
  if (mins < 60) return `${mins}min`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}min`;
}

function getMinutosTranscurrido(fechaCreacion) {
  return Math.floor((Date.now() - new Date(fechaCreacion).getTime()) / 60000);
}

async function cambiarEstadoKDS(ordenId, nuevoEstado) {
  if (nuevoEstado === 'CANCELADA'
    && !confirm(`¿Cancelar la Orden #${ordenId}? Los pagos parciales se registrarán como reembolso.`)) return;
  try {
    await api(`/ordenes/${ordenId}/estado`, {
      method: 'PATCH',
      body: JSON.stringify({ estado: nuevoEstado }),
    });
    showToast(
      nuevoEstado === 'CANCELADA'
        ? `Orden #${ordenId} cancelada; reembolso registrado si tenía pagos.`
        : `Orden #${ordenId} → ${nuevoEstado}`,
      'success',
    );
    await loadCocinaOrdenes();
  } catch { /* handled by api() */ }
}

async function cobrarOrden(ordenId) {
  const orden = cocinaOrdenes.find(item => item.id === ordenId);
  openMetodoPago(orden || { id: ordenId, total: 0 }, 'kds');
}

/* Editar una orden desde el KDS (agregar/quitar ítems) — solo órdenes no pagadas */
async function editarOrdenKDS(ordenId) {
  const orden = cocinaOrdenes.find(item => item.id === ordenId);
  if (!orden) return showToast('No se encontró la orden', 'error');
  if (['PAGADA', 'CANCELADA'].includes(orden.estado)) {
    return showToast('Esta orden ya no se puede modificar', 'warning');
  }

  if (orden.mesa_id) {
    state.currentOcupada = { mesaId: orden.mesa_id, orden };
    await agregarAlPedido();
    return;
  }

  openOrderModal(null, null, orden);
}
window.editarOrdenKDS = editarOrdenKDS;

const BOTONES_PAGO_LOCAL = ['btn-pago-efectivo', 'btn-pago-tarjeta', 'btn-pago-transferencia'];

function setBotonesPagoLocal(deshabilitados) {
  BOTONES_PAGO_LOCAL.forEach(id => {
    const boton = document.getElementById(id);
    if (boton) boton.disabled = deshabilitados;
  });
}

function openMetodoPago(orden, origen) {
  if (!orden?.id) return showToast('No se encontró la orden que deseas cobrar', 'error');
  state.paymentOrder = { id: orden.id, total: Number(orden.total || 0), origen };
  state.paymentBusy = false;
  state.paymentLoading = true;
  state.paymentSummary = null;
  state.paymentSelection = null;
  state.paymentQuote = null;
  state.paymentItemSelection = {};
  state.paymentItemsById = {};
  clearTimeout(state.paymentQuoteTimer);
  state.paymentMode = 'saldo';
  state.paymentOnlineAvailable = false;
  document.getElementById('payment-amount').value = '';
  document.getElementById('payment-order-total').textContent =
    `C$${state.paymentOrder.total.toFixed(2)}`;
  document.getElementById('payment-order-paid').textContent = 'C$0.00';
  document.getElementById('payment-order-balance').textContent =
    `C$${state.paymentOrder.total.toFixed(2)}`;
  const onlineButton = document.getElementById('btn-pago-online');
  onlineButton.disabled = true;
  document.getElementById('payment-online-status').textContent =
    'Verificando disponibilidad…';
  setBotonesPagoLocal(true);
  actualizarControlesPago();
  document.getElementById('modal-metodo-pago').classList.add('show');
  actualizarResumenPagos();
  verificarDisponibilidadPagoOnline();
}

async function actualizarResumenPagos() {
  const orden = state.paymentOrder;
  if (!orden) return;
  try {
    const resumen = await api(`/ordenes/${orden.id}/pagos`, { silent: true });
    if (state.paymentOrder?.id !== orden.id) return;
    state.paymentSummary = resumen;
    state.paymentLoading = false;
    pintarTotalesPago(resumen);
    renderPaymentItems(resumen);
    renderPaymentDivisions(resumen);
    renderPaymentHistory(resumen);
    actualizarControlesPago();
  } catch {
    showToast('No se pudo consultar el saldo y los pagos de la comanda', 'error');
  }
}

function pintarTotalesPago(resumen) {
  if (!resumen) return;
  document.getElementById('payment-order-total').textContent =
    `C$${Number(resumen.total).toFixed(2)}`;
  document.getElementById('payment-order-paid').textContent =
    `C$${Number(resumen.pagado_total).toFixed(2)}`;
  document.getElementById('payment-order-balance').textContent =
    `C$${Number(resumen.saldo_pendiente).toFixed(2)}`;
}

function renderPaymentItems(resumen) {
  const contenedor = document.getElementById('payment-items-groups');
  const items = resumen.items || [];
  state.paymentItemsById = {};
  const seleccionPrevia = state.paymentItemSelection || {};
  const seleccion = {};

  items.forEach(item => {
    const id = Number(item.detalle_id);
    state.paymentItemsById[id] = item;
    const pedidas = Number(seleccionPrevia[id] || 0);
    if (pedidas > 0) {
      seleccion[id] = Math.min(pedidas, Number(item.cantidad_disponible) || 0);
    }
  });
  state.paymentItemSelection = seleccion;

  if (!items.length) {
    contenedor.innerHTML =
      '<p class="payment-items-vacio">Ya se cobraron todos los ítems de esta comanda.</p>';
    pintarResumenSeleccionPago();
    return;
  }

  const grupos = [
    { titulo: 'Platos', clave: 'platos', items: items.filter(item => !item.es_bebida) },
    { titulo: 'Bebidas', clave: 'bebidas', items: items.filter(item => item.es_bebida) },
  ].filter(grupo => grupo.items.length);

  contenedor.innerHTML = grupos.map(grupo => `
    <div class="payment-items-group">
      <div class="payment-items-group-head">
        <strong>${grupo.titulo}</strong>
        <button type="button" data-payment-group="${grupo.clave}">Todos</button>
      </div>
      ${grupo.items.map(filaItemPago).join('')}
    </div>`).join('');

  contenedor.querySelectorAll('[data-payment-item-check]').forEach(casilla => {
    casilla.addEventListener('change', () => {
      alternarItemPago(Number(casilla.dataset.paymentItemCheck), casilla.checked);
    });
  });
  contenedor.querySelectorAll('[data-payment-item-menos]').forEach(boton => {
    boton.addEventListener('click', () => moverUnidadesPago(Number(boton.dataset.paymentItemMenos), -1));
  });
  contenedor.querySelectorAll('[data-payment-item-mas]').forEach(boton => {
    boton.addEventListener('click', () => moverUnidadesPago(Number(boton.dataset.paymentItemMas), 1));
  });
  contenedor.querySelectorAll('[data-payment-group]').forEach(boton => {
    boton.addEventListener('click', () => alternarGrupoPago(boton.dataset.paymentGroup));
  });

  pintarResumenSeleccionPago();
}

function filaItemPago(item) {
  const id = Number(item.detalle_id);
  const disponible = Number(item.cantidad_disponible) || 0;
  const pedidas = Number(state.paymentItemSelection?.[id] || 0);
  const marcado = pedidas > 0;

  return `
    <div class="payment-item-row ${marcado ? 'on' : ''}" data-payment-row="${id}">
      <label class="payment-item-main">
        <input type="checkbox" data-payment-item-check="${id}" ${marcado ? 'checked' : ''}>
        <span class="payment-item-name">${escHtml(item.producto_nombre)}</span>
        <strong class="payment-item-amount" data-payment-item-amount="${id}">C$${montoFilaPago(item, pedidas || disponible).toFixed(2)}</strong>
      </label>
      <div class="payment-item-foot">
        <span class="payment-item-available">${disponible} disponible${disponible === 1 ? '' : 's'}</span>
        <div class="payment-item-stepper" data-payment-item-stepper="${id}" ${marcado && disponible > 1 ? '' : 'hidden'}>
          <button type="button" data-payment-item-menos="${id}" aria-label="Quitar una unidad">−</button>
          <span data-payment-item-quantity="${id}">${pedidas || disponible}</span>
          <button type="button" data-payment-item-mas="${id}" aria-label="Agregar una unidad">+</button>
        </div>
      </div>
    </div>`;
}

function precioUnitarioPago(item) {
  const disponible = Number(item?.cantidad_disponible) || 0;
  if (!disponible) return 0;
  return Number(item.monto_disponible) / disponible;
}

function montoFilaPago(item, unidades) {
  return precioUnitarioPago(item) * (Number(unidades) || 0);
}

function montoSeleccionPago() {
  let total = 0;
  Object.entries(state.paymentItemSelection || {}).forEach(([id, unidades]) => {
    const item = state.paymentItemsById?.[id];
    if (!item) return;
    total += montoFilaPago(item, unidades);
  });
  return Math.round(total * 100) / 100;
}

function unidadesSeleccionadasPago() {
  return Object.values(state.paymentItemSelection || {})
    .reduce((total, unidades) => total + Number(unidades || 0), 0);
}

function alternarItemPago(id, marcado) {
  const item = state.paymentItemsById?.[id];
  if (!item) return;
  if (marcado) {
    state.paymentItemSelection[id] = Number(item.cantidad_disponible) || 0;
  } else {
    delete state.paymentItemSelection[id];
  }
  pintarFilaPago(id);
  pintarResumenSeleccionPago();
}

function moverUnidadesPago(id, delta) {
  const item = state.paymentItemsById?.[id];
  if (!item) return;
  const disponible = Number(item.cantidad_disponible) || 0;
  const actuales = Number(state.paymentItemSelection?.[id] || 0);
  const nuevas = Math.min(Math.max(actuales + delta, 0), disponible);
  if (nuevas === 0) {
    delete state.paymentItemSelection[id];
  } else {
    state.paymentItemSelection[id] = nuevas;
  }
  pintarFilaPago(id);
  pintarResumenSeleccionPago();
}

function alternarGrupoPago(clave) {
  const items = Object.values(state.paymentItemsById || {}).filter(
    item => Boolean(item.es_bebida) === (clave === 'bebidas')
  );
  const todosMarcados = items.length > 0
    && items.every(item => Number(state.paymentItemSelection?.[item.detalle_id] || 0) > 0);
  items.forEach(item => {
    if (todosMarcados) {
      delete state.paymentItemSelection[item.detalle_id];
    } else {
      state.paymentItemSelection[item.detalle_id] = Number(item.cantidad_disponible) || 0;
    }
    pintarFilaPago(Number(item.detalle_id));
  });
  pintarResumenSeleccionPago();
}

function pintarFilaPago(id) {
  const fila = document.querySelector(`[data-payment-row="${id}"]`);
  const item = state.paymentItemsById?.[id];
  if (!fila || !item) return;
  const pedidas = Number(state.paymentItemSelection?.[id] || 0);
  const disponible = Number(item.cantidad_disponible) || 0;
  fila.classList.toggle('on', pedidas > 0);
  const casilla = fila.querySelector('[data-payment-item-check]');
  if (casilla) casilla.checked = pedidas > 0;
  const cantidad = fila.querySelector('[data-payment-item-quantity]');
  if (cantidad) cantidad.textContent = String(pedidas || disponible);
  const stepper = fila.querySelector('[data-payment-item-stepper]');
  if (stepper) stepper.hidden = !(pedidas > 0 && disponible > 1);
  const monto = fila.querySelector('[data-payment-item-amount]');
  if (monto) monto.textContent = `C$${montoFilaPago(item, pedidas || disponible).toFixed(2)}`;
}

function pintarResumenSeleccionPago() {
  const resumen = document.getElementById('payment-items-summary');
  if (!resumen) return;
  const unidades = unidadesSeleccionadasPago();
  const total = montoSeleccionPago();
  resumen.textContent = unidades > 0
    ? `Se cobran ${unidades} ítem${unidades === 1 ? '' : 's'} · C$${total.toFixed(2)}`
    : 'No has seleccionado ítems.';
  resumen.classList.toggle('on', unidades > 0);
  const botonTodos = document.getElementById('payment-items-all');
  const items = Object.values(state.paymentItemsById || {});
  const todos = items.length > 0
    && items.every(item => Number(state.paymentItemSelection?.[item.detalle_id] || 0) > 0);
  if (botonTodos) botonTodos.textContent = todos ? 'Quitar selección' : 'Seleccionar todo';
  actualizarControlesPago();
}

function renderPaymentDivisions(resumen) {
  const container = document.getElementById('payment-open-portions');
  const portions = [];
  (resumen.divisiones || []).forEach(division => {
    division.partes.filter(part => !part.pagada).forEach(part => {
      portions.push({ division, part });
    });
  });
  container.hidden = portions.length === 0;
  container.innerHTML = portions.length
    ? `<div class="payment-history-title">Partes de ítems pendientes</div>${portions.map(({ division, part }) => `
        <button type="button" data-payment-division="${division.id}" data-payment-part="${part.numero}">
          ${escHtml(division.producto_nombre)} · Persona ${part.numero} · ${part.cantidad} uds · C$${Number(part.monto).toFixed(2)}
        </button>`).join('')}`
    : '';
  container.querySelectorAll('[data-payment-division]').forEach(button => {
    button.addEventListener('click', () => {
      state.paymentSelection = {
        divisionId: Number(button.dataset.paymentDivision),
        parte: Number(button.dataset.paymentPart),
        label: button.textContent.trim(),
      };
      actualizarControlesPago();
    });
  });
}

function renderPaymentHistory(resumen) {
  const container = document.getElementById('payment-history');
  const pagos = resumen.pagos || [];
  container.hidden = pagos.length === 0;
  container.innerHTML = pagos.length
    ? `<div class="payment-history-title">Pagos registrados</div>${pagos.map(pago => `
        <div class="payment-history-item">
          <div class="payment-history-copy">
            <span>${Number(pago.monto) < 0 ? 'Reembolso · ' : ''}${escHtml(pago.metodo_pago)} · ${escHtml(pago.cobrador)}</span>
            ${pago.folio_factura ? `<small class="payment-history-folio">${escHtml(pago.folio_factura)}</small>` : ''}
          </div>
          <strong>${Number(pago.monto) < 0 ? '−' : ''}C$${Math.abs(Number(pago.monto)).toFixed(2)}</strong>
          ${pago.folio_factura ? `<button type="button" class="payment-invoice-button" data-payment-invoice="${pago.id}">Imprimir factura</button>` : ''}
        </div>`).join('')}`
    : '';
  container.querySelectorAll('[data-payment-invoice]').forEach(button => {
    button.addEventListener('click', () => imprimirFacturaPago(Number(button.dataset.paymentInvoice)));
  });
}

function imprimirFacturaPago(pagoId) {
  const orden = state.paymentOrder;
  const pago = state.paymentSummary?.pagos?.find(item => item.id === pagoId);
  if (!orden || !pago?.folio_factura || Number(pago.monto) <= 0) {
    return showToast('No se encontró la factura de este pago.', 'error');
  }
  const popup = window.open('', '_blank', 'width=420,height=700');
  if (!popup) {
    return showToast('Permite las ventanas emergentes para imprimir la factura.', 'warning');
  }

  const division = pago.division_id
    ? state.paymentSummary.divisiones?.find(item => item.id === pago.division_id)
    : null;
  const concepto = division
    ? `${division.producto_nombre} · Persona ${pago.parte} · ${pago.cantidad} unidad(es)`
    : `Pago de la comanda #${orden.id}`;
  const fecha = String(pago.creado_en || '').replace('T', ' ').slice(0, 19);
  popup.document.write(`<!doctype html>
    <html lang="es">
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Factura ${escHtml(pago.folio_factura)}</title>
        <style>
          * { box-sizing: border-box; }
          body { max-width: 360px; margin: 24px auto; padding: 18px; color: #17212b; font: 14px Arial, sans-serif; }
          header, footer { text-align: center; }
          h1 { margin: 0 0 5px; font-size: 19px; }
          h2 { margin: 18px 0 12px; font-size: 15px; }
          p { margin: 6px 0; }
          .folio { margin: 12px 0; padding: 10px; border: 1px dashed #536878; font: bold 15px monospace; letter-spacing: .08em; }
          .linea { display: flex; justify-content: space-between; gap: 12px; padding: 12px 0; border-top: 1px solid #ccd3d9; border-bottom: 1px solid #ccd3d9; }
          .total { display: flex; justify-content: space-between; margin-top: 14px; font-size: 18px; font-weight: bold; }
          footer { margin-top: 22px; color: #536878; font-size: 11px; }
          @media print { body { margin: 0 auto; padding: 8px; } .print { display: none; } }
        </style>
      </head>
      <body>
        <header><h1>Sazón Caribeño</h1><p>Factura interna / comprobante de pago</p></header>
        <div class="folio">Folio seguro: ${escHtml(pago.folio_factura)}</div>
        <p><strong>Comanda:</strong> #${Number(orden.id)}</p>
        <p><strong>Fecha:</strong> ${escHtml(fecha)}</p>
        <p><strong>Atendió:</strong> ${escHtml(pago.cobrador)}</p>
        <h2>Detalle del pago</h2>
        <div class="linea"><span>${escHtml(concepto)}<br>${escHtml(pago.metodo_pago)}</span><strong>C$${Number(pago.monto).toFixed(2)}</strong></div>
        <div class="total"><span>Total pagado</span><span>C$${Number(pago.monto).toFixed(2)}</span></div>
        <footer>Comprobante interno del pago aplicado a la comanda. No sustituye una factura fiscal autorizada.</footer>
        <button class="print" type="button" onclick="window.print()">Imprimir</button>
      </body>
    </html>`);
  popup.document.close();
  popup.focus();
  popup.setTimeout(() => popup.print(), 250);
}

function actualizarControlesPago() {
  const mode = state.paymentMode;
  document.getElementById('payment-amount-field').hidden = mode !== 'abono';
  document.getElementById('payment-items-panel').hidden =
    mode !== 'items' || Boolean(state.paymentSelection);
  const selectedPortion = document.getElementById('payment-selected-portion');
  selectedPortion.hidden = !state.paymentSelection;
  selectedPortion.innerHTML = state.paymentSelection
    ? `<strong>Parte pendiente seleccionada</strong><span>${escHtml(state.paymentSelection.label)}</span>
       <button type="button" class="payment-change-portion" data-payment-clear-division>Quitar</button>`
    : '';
  document.querySelectorAll('[data-payment-mode]').forEach(button => {
    const active = button.dataset.paymentMode === mode;
    button.classList.toggle('selected', active);
    button.setAttribute('aria-pressed', String(active));
  });
  const summary = state.paymentSummary;
  const balance = Number(summary?.saldo_pendiente ?? state.paymentOrder?.total ?? 0);
  const amount = Number(document.getElementById('payment-amount').value);
  const totalSeleccion = montoSeleccionPago();
  const pagoValido = state.paymentSelection
    ? true
    : mode === 'saldo'
      ? balance > 0
      : mode === 'abono'
        ? Number.isFinite(amount) && amount > 0 && amount <= balance
        : totalSeleccion > 0 && totalSeleccion <= balance + 0.001;
  document.getElementById('btn-pago-online').disabled =
    state.paymentLoading || mode !== 'saldo' || balance <= 0
    || Boolean(state.paymentSelection)
    || !state.paymentOnlineAvailable;
  setBotonesPagoLocal(state.paymentLoading || state.paymentBusy || !pagoValido);
}

function seleccionarModoPago(modo) {
  if (!['saldo', 'abono', 'items'].includes(modo)) return;
  state.paymentMode = modo;
  state.paymentSelection = null;
  if (modo !== 'items') {
    state.paymentItemSelection = {};
    document.querySelectorAll('[data-payment-row]').forEach(fila => {
      fila.classList.remove('on');
      const casilla = fila.querySelector('[data-payment-item-check]');
      if (casilla) casilla.checked = false;
    });
    pintarResumenSeleccionPago();
  }
  actualizarControlesPago();
}

function alternarSeleccionTotalPago() {
  const items = Object.values(state.paymentItemsById || {});
  const todos = items.length > 0
    && items.every(item => Number(state.paymentItemSelection?.[item.detalle_id] || 0) > 0);
  items.forEach(item => {
    if (todos) {
      delete state.paymentItemSelection[item.detalle_id];
    } else {
      state.paymentItemSelection[item.detalle_id] = Number(item.cantidad_disponible) || 0;
    }
    pintarFilaPago(Number(item.detalle_id));
  });
  pintarResumenSeleccionPago();
}

async function verificarDisponibilidadPagoOnline() {
  const button = document.getElementById('btn-pago-online');
  const statusText = document.getElementById('payment-online-status');
  try {
    const disponibilidad = await api('/pagos/disponibilidad', { silent: true });
    state.paymentOnlineAvailable = Boolean(disponibilidad.habilitado);
    statusText.textContent = disponibilidad.habilitado
      ? `Disponible${disponibilidad.proveedor_configurado ? ` · ${disponibilidad.proveedor_configurado}` : ''}`
      : 'Aún no está configurado el proveedor de pagos.';
    actualizarControlesPago();
  } catch {
    state.paymentOnlineAvailable = false;
    actualizarControlesPago();
    statusText.textContent = 'No se pudo verificar. Intenta de nuevo.';
  }
}

function cerrarMetodoPago() {
  document.getElementById('modal-metodo-pago').classList.remove('show');
  state.paymentOrder = null;
  state.paymentBusy = false;
  state.paymentLoading = false;
  state.paymentSummary = null;
  state.paymentSelection = null;
  state.paymentQuote = null;
  state.paymentItemSelection = {};
  state.paymentItemsById = {};
  state.paymentOnlineAvailable = false;
  clearTimeout(state.paymentQuoteTimer);
  setBotonesPagoLocal(false);
  document.getElementById('btn-pago-online').disabled = true;
}

async function confirmarPagoLocal(metodo = 'EFECTIVO') {
  const orden = state.paymentOrder;
  const resumen = state.paymentSummary;
  if (!orden || !resumen || state.paymentBusy) return;
  const etiquetas = {
    EFECTIVO: 'efectivo',
    TARJETA: 'tarjeta',
    TRANSFERENCIA: 'transferencia',
  };
  const etiqueta = etiquetas[metodo] || 'en el local';
  let body = { metodo_pago: metodo };
  let monto;
  if (state.paymentMode === 'saldo') {
    monto = Number(resumen.saldo_pendiente);
    body.monto = monto;
  } else if (state.paymentMode === 'abono') {
    monto = Number(document.getElementById('payment-amount').value);
    if (!Number.isFinite(monto) || monto <= 0 || monto > Number(resumen.saldo_pendiente)) {
      return showToast('Indica un abono válido que no supere el saldo pendiente', 'warning');
    }
    body.monto = monto;
  } else if (state.paymentSelection) {
    const selected = (resumen.divisiones || [])
      .find(d => d.id === state.paymentSelection.divisionId)
      ?.partes.find(p => p.numero === state.paymentSelection.parte);
    if (!selected || selected.pagada) {
      return showToast('Esa parte ya fue pagada o dejó de estar disponible', 'warning');
    }
    monto = Number(selected.monto);
    body.division_id = state.paymentSelection.divisionId;
    body.parte = state.paymentSelection.parte;
  } else if (state.paymentMode === 'items') {
    const items = Object.entries(state.paymentItemSelection || {}).map(([detalleId, cantidad]) => ({
      detalle_id: Number(detalleId),
      cantidad: Number(cantidad),
    }));
    if (!items.length) {
      return showToast('Marca al menos un ítem para cobrar', 'warning');
    }
    monto = montoSeleccionPago();
    if (!Number.isFinite(monto) || monto <= 0 || monto > Number(resumen.saldo_pendiente) + 0.001) {
      return showToast('La selección no puede superar el saldo pendiente', 'warning');
    }
    body.items = items;
  }
  if (!confirm(`¿Confirmas registrar C$${monto.toFixed(2)} de la Orden #${orden.id} en ${etiqueta}?`)) return;
  state.paymentBusy = true;
  actualizarControlesPago();
  try {
    const actualizado = await api(`/ordenes/${orden.id}/pagos`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
    state.paymentBusy = false;
    state.paymentSummary = actualizado;
    state.paymentSelection = null;
    state.paymentQuote = null;
    state.paymentItemSelection = {};
    state.paymentMode = 'saldo';
    document.getElementById('payment-amount').value = '';
    state.paymentLoading = false;
    pintarTotalesPago(actualizado);
    renderPaymentItems(actualizado);
    renderPaymentDivisions(actualizado);
    renderPaymentHistory(actualizado);
    actualizarControlesPago();
    const facturaActual = [...(actualizado.pagos || [])]
      .reverse()
      .find(pago => Number(pago.monto) > 0);
    const mensajeFactura = facturaActual?.folio_factura
      ? ` · Factura ${facturaActual.folio_factura} disponible para imprimir`
      : '';
    if (actualizado.completada) {
      showToast(`Orden #${orden.id} pagada por completo${mensajeFactura}`, 'success');
      const detalleAbierto = orden.origen === 'mesa' && state.currentOcupada?.orden?.id === orden.id;
      if (detalleAbierto) {
        await loadTables();
        if (state.currentOcupada) {
          const mesa = state.tables.find(t => t.id === state.currentOcupada.mesaId);
          if (mesa?.estado === 'OCUPADA') {
            await loadOcupadaOrdenes(state.currentOcupada.mesaId);
          } else {
            closeDetalleMesaOcupada();
          }
        }
      } else {
        await loadCocinaOrdenes();
      }
    } else {
      showToast(`Pago registrado · Saldo pendiente C$${Number(actualizado.saldo_pendiente).toFixed(2)}${mensajeFactura}`, 'success');
      actualizarControlesPago();
    }
  } catch {
    state.paymentBusy = false;
    actualizarControlesPago();
  }
}

function crearClaveIdempotencia(ordenId) {
  const random = globalThis.crypto?.randomUUID?.()
    || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `pos-${ordenId}-${random}`;
}

async function iniciarPagoOnline() {
  const orden = state.paymentOrder;
  if (!orden || state.paymentBusy) return;
  const checkoutWindow = window.open('about:blank', '_blank');
  if (!checkoutWindow) {
    showToast('Permite las ventanas emergentes para abrir el pago en línea.', 'warning', 5000);
    return;
  }

  state.paymentBusy = true;
  document.getElementById('btn-pago-online').disabled = true;
  setBotonesPagoLocal(true);
  document.getElementById('payment-online-status').textContent =
    'Preparando el checkout seguro…';
  try {
    const result = await api(`/pagos/ordenes/${orden.id}/checkout`, {
      method: 'POST',
      headers: { 'Idempotency-Key': crearClaveIdempotencia(orden.id) },
    });
    const checkoutUrl = result?.pago?.checkout_url;
    let checkoutAddress;
    try {
      checkoutAddress = new URL(checkoutUrl);
    } catch {
      showToast('El proveedor no devolvió una dirección de pago válida.', 'error', 5000);
      throw new Error('URL de checkout inválida');
    }
    if (checkoutAddress.protocol !== 'https:') {
      showToast('El proveedor no devolvió una dirección de pago segura.', 'error', 5000);
      throw new Error('El proveedor no devolvió una dirección de pago segura.');
    }
    checkoutWindow.location.replace(checkoutAddress.href);
    cerrarMetodoPago();
    showToast(
      'Checkout abierto. La orden se marcará pagada solo al confirmar el proveedor.',
      'success',
      6000,
    );
  } catch {
    checkoutWindow.close();
    state.paymentBusy = false;
    document.getElementById('btn-pago-online').disabled = false;
    setBotonesPagoLocal(false);
  }
}
window.cobrarOrden = cobrarOrden;

function getCategoryEmoji(nombre) {
  const n = (nombre || '').toLowerCase();
  if (n.includes('bebida'))    return '🥤';
  if (n.includes('ceviche') || n.includes('marisco')) return '🐟';
  if (n.includes('fuerte') || n.includes('plato') || n.includes('carne') || n.includes('pollo')) return '🍛';
  if (n.includes('postre'))    return '🍰';
  if (n.includes('entrada'))   return '🥗';
  return '🍽️';
}

function renderMenuItems(items, containerId) {
  const grid = document.getElementById(containerId);
  if (!grid) return;
  if (!items || items.length === 0) {
    grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:32px;">
      <span class="material-symbols-outlined text-[34px] text-slate-300">restaurant_menu</span>
      <p class="text-[13px] font-medium text-slate-400 mt-2">No hay productos disponibles</p>
    </div>`;
    return;
  }
  grid.innerHTML = items.map(item => {
    const media = getMenuMedia(item.categoria?.nombre);
    const cat = item.categoria?.nombre || 'Sin categoría';
    const catTagBg = /bebida/i.test(cat) ? 'bg-brand-turquoise/10 text-brand-turquoise'
      : /marisco|ceviche|pescado/i.test(cat) ? 'bg-brand-coral/10 text-brand-coral'
      : /postre/i.test(cat) ? 'bg-amber-100 text-amber-600'
      : 'bg-slate-100 text-slate-500';
    return `
      <article class="menu-card animate-in h-full" data-item-id="${item.id}">
        <div class="menu-card-media grid place-items-center ${media.bg}" aria-hidden="true">
          <span class="material-symbols-outlined text-[40px] ${media.color}">${media.icon}</span>
        </div>
        <div class="p-3 flex flex-col gap-1.5 flex-1">
          <span class="inline-flex self-start items-center text-[9px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${catTagBg}">${cat}</span>
          <h3 class="text-[13px] font-bold leading-snug text-brand-navy line-clamp-2">${item.nombre}</h3>
          <div class="mt-auto pt-1 flex items-center justify-between">
            <span class="font-display font-extrabold text-[15px] text-brand-navy">C$${parseFloat(item.precio).toFixed(2)}</span>
            <button type="button" class="grid place-items-center w-8 h-8 rounded-full bg-brand-coral text-white shadow-sm shadow-brand-coral/30 active:scale-90 transition"
                    aria-label="Agregar ${item.nombre}" onclick="openOrderModal(null, null)">+</button>
          </div>
        </div>
      </article>`;
  }).join('');
}

function getMenuMedia(cat) {
  const n = (cat || '').toLowerCase();
  if (n.includes('bebida')) return { bg: 'bg-brand-turquoise/15', color: 'text-brand-turquoise', icon: 'local_cafe' };
  if (n.includes('marisco') || n.includes('ceviche') || n.includes('pescado')) return { bg: 'bg-brand-coral/10', color: 'text-brand-coral', icon: 'set_meal' };
  if (n.includes('postre')) return { bg: 'bg-amber-50', color: 'text-amber-500', icon: 'icecream' };
  if (n.includes('entrada')) return { bg: 'bg-emerald-50', color: 'text-emerald-600', icon: 'eco' };
  return { bg: 'bg-brand-sun/15', color: 'text-amber-500', icon: 'restaurant_menu' };
}

// Tinte e ícono del platillo con clases CSS reales (la carta del POS no usa Tailwind)
function getDishTint(cat) {
  const n = (cat || '').toLowerCase();
  if (n.includes('bebida') || n.includes('café') || n.includes('jugo')) return { cls: 'tint-turquoise', icon: 'local_cafe' };
  if (n.includes('marisco') || n.includes('ceviche') || n.includes('pescado')) return { cls: 'tint-coral', icon: 'set_meal' };
  if (n.includes('postre')) return { cls: 'tint-amber', icon: 'icecream' };
  if (n.includes('entrada') || n.includes('ensalada')) return { cls: 'tint-emerald', icon: 'eco' };
  if (n.includes('carne') || n.includes('res') || n.includes('cerdo') || n.includes('pollo') || n.includes('parrilla')) return { cls: 'tint-coral', icon: 'outdoor_grill' };
  return { cls: 'tint-navy', icon: 'restaurant_menu' };
}

/* =========================================================================
   Order Modal (Tomar Comanda)
   ========================================================================= */
let orderModalCategory = 'all';
let orderModalSearch = '';
let dishSheetItemId = null;
let dishSheetQty = 1;

async function renderOrderModalCategories() {
  const container = document.getElementById('order-modal-categories');
  if (!container) return;

  if (!state.categories || !state.categories.length) {
    try { state.categories = await api('/menu/categorias'); } catch { state.categories = []; }
  }

  // Carrusel horizontal de categorías (scroll + snap)
  const items = state.menuItems || [];
  const countFor = (id) => items.filter(i => i.categoria_id === id).length;
  let html = `<button type="button" class="cat-chip active" data-om-cat="all" role="tab" aria-selected="true">🍽️ Todas <span class="cat-chip-count">${items.length}</span></button>`;
  state.categories.forEach(cat => {
    const n = countFor(cat.id);
    html += `<button type="button" class="cat-chip" data-om-cat="${cat.id}" role="tab" aria-selected="false">${getCategoryEmoji(cat.nombre)} ${cat.nombre}${n ? ` <span class="cat-chip-count">${n}</span>` : ''}</button>`;
  });
  container.innerHTML = html;
  container.querySelectorAll('.cat-chip').forEach(chip => {
    chip.addEventListener('click', () => filterOrderModalByCategory(chip.dataset.omCat));
  });
  scrollActiveCategoryChip();
}

function scrollActiveCategoryChip() {
  const container = document.getElementById('order-modal-categories');
  if (!container) return;
  const active = container.querySelector('.cat-chip.active');
  if (active && active.scrollIntoView) {
    try {
      active.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    } catch {
      active.scrollIntoView(false);
    }
  }
}

function openOrderModal(mesaId, mesaNumero, ordenExistente) {
  state.currentOrder = { mesaId, items: [] };
  state.selectedMesa = mesaId;
  orderModalCategory = 'all';
  orderModalSearch = '';

  // Modo edición: precargar ítems de la orden existente
  if (ordenExistente) {
    state.currentOrder._addToExisting = true;
    state.currentOrder._ordenId = ordenExistente.id;
    state.currentOrder._ordenOriginal = ordenExistente;
    (ordenExistente.detalles || []).forEach(d => {
      const descMonto = parseFloat(d.descuento_monto || 0);
      const item = {
        _detalleId: d.id,
        producto_id: d.producto_id,
        nombre: d.producto_nombre || (state.menuItems || []).find(mi => mi.id === d.producto_id)?.nombre || `#${d.producto_id}`,
        precio_unitario: parseFloat(d.precio_unitario || 0),
        cantidad: d.cantidad,
        notas: d.notas || null,
      };
      if (descMonto > 0) {
        item._descuentoMonto = descMonto;
        if (d.descuento_porcentaje) {
          item._descuentoTipo = 'PORCENTAJE';
          item._descuentoValor = parseFloat(d.descuento_porcentaje);
        } else {
          item._descuentoTipo = 'MONTO';
          item._descuentoValor = descMonto;
        }
        item._descuentoMotivo = d.motivo_descuento || null;
      }
      state.currentOrder.items.push(item);
    });
  }

  const titleEl = document.getElementById('order-modal-mesa');
  const clienteRow = document.getElementById('order-modal-cliente-row');
  const cobrarRow = document.getElementById('order-modal-cobrar-row');
  if (mesaId) {
    const mesa = state.tables.find(t => t.id === mesaId);
    titleEl.textContent = mesa ? textoMesasGrupo(mesa) : `Mesa ${mesaNumero}`;
    if (clienteRow) clienteRow.style.display = 'none';
    if (cobrarRow) cobrarRow.style.display = 'none';
  } else {
    titleEl.textContent = '🛍️ Para Llevar';
    if (clienteRow) clienteRow.style.display = '';
    if (cobrarRow) cobrarRow.style.display = 'flex';
  }

  // Reset UI
  document.getElementById('order-modal-count').textContent = '0';
  document.getElementById('order-modal-subtotal').textContent = 'C$0.00';
  document.getElementById('order-modal-descuento-row').style.display = 'none';
  document.getElementById('order-modal-total').textContent = 'C$0.00';

  const searchInput = document.getElementById('order-modal-search');
  if (searchInput) searchInput.value = '';
  const searchClear = document.getElementById('order-modal-search-clear');
  if (searchClear) searchClear.style.display = 'none';
  const clienteInput = document.getElementById('order-modal-cliente');
  if (clienteInput) {
    clienteInput.value = ordenExistente?.nombre_cliente || '';
    if (!mesaId) setTimeout(() => clienteInput.focus(), 300);
  }

  document.getElementById('order-modal-cart').innerHTML =
    '<p style="text-align:center;color:color-mix(in srgb, #9ca3af var(--mix-ink-pct), var(--mix-ink-base));padding:16px;font-size:13px;">Vacío — toca + para agregar</p>';
  document.getElementById('order-modal-menu').innerHTML =
    '<p class="order-card-empty">Cargando menú…</p>';

  // Ocultar barra de comanda, carrito y detalle de platillo al abrir
  const cartbar = document.getElementById('order-modal-fab');
  const sheet = document.getElementById('order-modal-cart-sheet');
  const dishSheet = document.getElementById('order-dish-sheet');
  if (cartbar) cartbar.style.display = 'none';
  if (sheet) sheet.style.display = 'none';
  if (dishSheet) dishSheet.style.display = 'none';

  document.getElementById('modal-order').classList.add('show');
  renderOrderModalCategories();

  // Modo edición: mostrar los ítems ya cargados y abrir "Tu comanda"
  if (ordenExistente && state.currentOrder.items.length) {
    renderOrderModalCart();
    updateOrderModalTotals();
    loadOrderModalMenu().then(() => openOrderCartSheet());
  } else {
    loadOrderModalMenu();
  }
}

function abrirOrdenParaLlevar() {
  openOrderModal(null, null);
}
window.abrirOrdenParaLlevar = abrirOrdenParaLlevar;
function openParaLlevarModal() {
  abrirOrdenParaLlevar();
}

function closeOrderModal() {
  const modal = document.getElementById('modal-order');
  modal?.classList.remove('show');
  modal?.classList.remove('cart-open');
  const dishSheet = document.getElementById('order-dish-sheet');
  if (dishSheet) dishSheet.style.display = 'none';
  dishSheetItemId = null;
  state.currentOrder = { mesaId: null, items: [], _addToExisting: false, _ordenId: null };
}

async function loadOrderModalMenu() {
  try {
    state.menuItems = await api('/menu/items');
    renderOrderModalMenu(state.menuItems);
    renderOrderModalCategories();
  } catch {
    document.getElementById('order-modal-menu').innerHTML =
      '<p class="order-card-empty">Error al cargar menú</p>';
  }
}

function renderOrderModalMenu(items) {
  const list = document.getElementById('order-modal-menu');
  if (!list) return;
  const prevScroll = list.scrollTop;
  let filtered = items || [];

  if (orderModalCategory !== 'all') {
    const catId = parseInt(orderModalCategory, 10);
    filtered = filtered.filter(i => i.categoria_id === catId);
  }

  if (orderModalSearch) {
    const q = orderModalSearch.toLowerCase();
    filtered = filtered.filter(i => i.nombre.toLowerCase().includes(q));
  }

  if (filtered.length === 0) {
    list.innerHTML = '<p class="order-card-empty">No hay productos disponibles</p>';
    return;
  }

  // Orden estable: por categoría y luego por nombre (grid escaneable)
  filtered = filtered.slice().sort((a, b) => {
    const ca = (a.categoria?.nombre || '').localeCompare(b.categoria?.nombre || '', 'es');
    if (ca !== 0) return ca;
    return (a.nombre || '').localeCompare(b.nombre || '', 'es');
  });

  const showCat = orderModalCategory === 'all';
  let lastCat = null;
  let html = '';

  filtered.forEach(item => {
    const cat = item.categoria?.nombre || 'Sin categoría';
    if (showCat && cat !== lastCat) {
      html += `<div class="order-card-group">${escHtml(cat)}</div>`;
      lastCat = cat;
    }

    const tint = getDishTint(cat);
    const inOrder = state.currentOrder.items.find(i => i.producto_id === item.id);
    const qty = inOrder ? inOrder.cantidad : 0;
    const itemDescuento = inOrder && inOrder._descuentoMonto ? inOrder._descuentoMonto : 0;

    const thumb = item.imagen_url
      ? `<img src="${escHtml(item.imagen_url)}" alt="" loading="lazy" decoding="async">`
      : `<span class="material-symbols-outlined">${tint.icon}</span>`;

    const badge = qty > 0
      ? `<span class="oc-badge qty">×${qty}</span>`
      : (item.tiempo_preparacion ? `<span class="oc-badge">${item.tiempo_preparacion}m</span>` : '');

    html += `
      <article class="order-card ${qty > 0 ? 'selected' : ''}" data-item-id="${item.id}" role="listitem" onclick="tapOrderCard(${item.id})">
        <div class="oc-media ${tint.cls}">
          ${thumb}
          ${badge}
          ${showCat ? '' : `<span class="oc-tag">${escHtml(cat)}</span>`}
        </div>
        <div class="oc-body">
          <div class="oc-name">${escHtml(item.nombre)}</div>
          <div class="oc-price">C$${parseFloat(item.precio).toFixed(2)}</div>
          <div class="oc-foot">
            ${qty > 0 ? `<div class="oc-stepper">
              <button type="button" class="oc-step-btn" aria-label="Quitar uno de ${escHtml(item.nombre)}" onclick="event.stopPropagation(); changeOrderModalQty(${item.id}, -1);">
                <span class="material-symbols-outlined">remove</span>
              </button>
              <span class="oc-step-qty">${qty}</span>
              <button type="button" class="oc-step-btn" aria-label="Agregar uno de ${escHtml(item.nombre)}" onclick="event.stopPropagation(); changeOrderModalQty(${item.id}, 1);">
                <span class="material-symbols-outlined">add</span>
              </button>
            </div>` : `<button type="button" class="oc-add" aria-label="Agregar ${escHtml(item.nombre)}" onclick="event.stopPropagation(); changeOrderModalQty(${item.id}, 1);">
              <span class="material-symbols-outlined">add</span>
              <span class="oc-add-label">Agregar</span>
            </button>`}
            <button type="button" class="oc-disc-btn ${itemDescuento ? 'on' : ''}" aria-label="Descuento en ${escHtml(item.nombre)}" title="${itemDescuento ? `Descuento: -C$${itemDescuento.toFixed(2)}` : 'Aplicar descuento'}" onclick="event.stopPropagation(); openMenuItemDiscount(${item.id});">
              <span class="material-symbols-outlined">sell</span>
            </button>
          </div>
        </div>
      </article>`;
  });

  list.innerHTML = html;
  list.scrollTop = prevScroll;
}

/* --- Detalle de platillo (sheet) --- */
function openDishSheet(itemId) {
  const item = (state.menuItems || []).find(i => i.id === itemId);
  if (!item) return;
  const dishSheet = document.getElementById('order-dish-sheet');
  if (!dishSheet) return;

  dishSheetItemId = itemId;
  const existing = state.currentOrder.items.find(i => i.producto_id === itemId);
  dishSheetQty = existing ? existing.cantidad : 1;

  const cat = item.categoria?.nombre || 'Sin categoría';
  const tint = getDishTint(cat);

  const mediaEl = document.getElementById('dish-sheet-media');
  mediaEl.className = `dish-sheet-media ${tint.cls}`;
  mediaEl.innerHTML = item.imagen_url
    ? `<img src="${escHtml(item.imagen_url)}" alt="" loading="lazy" decoding="async">`
    : `<span class="material-symbols-outlined">${tint.icon}</span>`;

  document.getElementById('dish-sheet-cat').textContent = cat;
  document.getElementById('dish-sheet-name').textContent = item.nombre;
  document.getElementById('dish-sheet-desc').textContent = item.descripcion || '';

  const meta = [];
  meta.push(`<span>💵 C$${parseFloat(item.precio).toFixed(2)}</span>`);
  if (item.tiempo_preparacion) meta.push(`<span>⏱️ ~${item.tiempo_preparacion} min</span>`);
  document.getElementById('dish-sheet-meta').innerHTML = meta.join('');

  const notesEl = document.getElementById('dish-sheet-notes');
  notesEl.value = (existing && existing.notas) || '';

  updateDishSheetQty();
  dishSheet.style.display = 'flex';
  const bar = document.getElementById('order-modal-fab');
  if (bar) bar.style.display = 'none';
}

function updateDishSheetQty() {
  const qtyEl = document.getElementById('dish-sheet-qty');
  if (qtyEl) qtyEl.textContent = dishSheetQty;
  const addBtn = document.getElementById('dish-sheet-add');
  if (addBtn) {
    const item = (state.menuItems || []).find(i => i.id === dishSheetItemId);
    const precio = item ? parseFloat(item.precio) : 0;
    addBtn.textContent = `Agregar · C$${(precio * dishSheetQty).toFixed(2)}`;
  }
}

function changeDishSheetQty(delta) {
  dishSheetQty = Math.max(1, dishSheetQty + delta);
  updateDishSheetQty();
}

function closeDishSheet() {
  const dishSheet = document.getElementById('order-dish-sheet');
  if (dishSheet) dishSheet.style.display = 'none';
  dishSheetItemId = null;
  updateOrderModalCartUI();
}

function confirmDishSheet() {
  const itemId = dishSheetItemId;
  if (itemId == null) return;
  const item = (state.menuItems || []).find(i => i.id === itemId);
  if (!item) return;

  const notes = (document.getElementById('dish-sheet-notes')?.value || '').trim() || null;
  const existing = state.currentOrder.items.find(i => i.producto_id === itemId);

  if (existing) {
    existing.cantidad = dishSheetQty;
    existing.notas = notes;
    if (existing._descuentoMonto) {
      const linea = existing.precio_unitario * existing.cantidad;
      if (existing._descuentoMonto > linea) existing._descuentoMonto = linea;
    }
  } else {
    state.currentOrder.items.push({
      producto_id: itemId, nombre: item.nombre,
      precio_unitario: parseFloat(item.precio), cantidad: dishSheetQty, notas,
    });
  }

  closeDishSheet();
  renderOrderModalMenu(state.menuItems);
  renderOrderModalCart();
  updateOrderModalTotals();
  updateOrderModalCartUI();
}
window.openDishSheet = openDishSheet;
window.changeDishSheetQty = changeDishSheetQty;
window.closeDishSheet = closeDishSheet;
window.confirmDishSheet = confirmDishSheet;

/* Tocar la fila del platillo: agrega 1 unidad y abre "Tu comanda" para editar */
function tapOrderCard(itemId) {
  changeOrderModalQty(itemId, 1);
  openOrderCartSheet();
}
window.tapOrderCard = tapOrderCard;

function changeOrderModalQty(itemId, delta) {
  const item = (state.menuItems || []).find(i => i.id === itemId);
  if (!item) return;

  const existing = state.currentOrder.items.find(i => i.producto_id === itemId);
  if (existing) {
    existing.cantidad += delta;
    if (existing.cantidad <= 0) {
      state.currentOrder.items = state.currentOrder.items.filter(i => i.producto_id !== itemId);
    } else if (existing._descuentoMonto) {
      const linea = existing.precio_unitario * existing.cantidad;
      if (existing._descuentoMonto > linea) existing._descuentoMonto = linea;
    }
  } else if (delta > 0) {
    state.currentOrder.items.push({
      producto_id: itemId, nombre: item.nombre,
      precio_unitario: parseFloat(item.precio), cantidad: 1, notas: null,
    });
  }

  renderOrderModalMenu(state.menuItems);
  renderOrderModalCart();
  updateOrderModalTotals();
  updateOrderModalCartUI();
}

function renderOrderModalCart() {
  const cart = document.getElementById('order-modal-cart');
  const items = state.currentOrder.items;

  if (items.length === 0) {
    cart.innerHTML = '<p style="text-align:center;color:color-mix(in srgb, #9ca3af var(--mix-ink-pct), var(--mix-ink-base));padding:16px;font-size:13px;">Vacío — toca un platillo para agregarlo</p>';
    return;
  }

  cart.innerHTML = items.map((item, idx) => {
    const desc = item._descuentoMonto || 0;
    const linea = item.precio_unitario * item.cantidad;
    const descLabel = item._descuentoTipo === 'PORCENTAJE'
      ? `${item._descuentoValor}%`
      : `C$${desc.toFixed(2)}`;
    const sub = desc > 0
      ? `<span style="text-decoration:line-through;">C$${linea.toFixed(2)}</span> <span class="oc-item-desc">-${descLabel}</span>`
      : `C$${item.precio_unitario.toFixed(2)} c/u`;
    return `
    <div class="oc-item-row">
      <div class="oc-item-info">
        <div class="oc-item-name">${escHtml(item.nombre)}</div>
        <div class="oc-item-sub">${sub}</div>
      </div>
      <div class="oc-item-stepper">
        <button class="oc-item-btn" onclick="changeOrderModalQty(${item.producto_id}, -1)" aria-label="Menos">
          <span class="material-symbols-outlined">remove</span>
        </button>
        <span class="oc-item-qty">${item.cantidad}</span>
        <button class="oc-item-btn" onclick="changeOrderModalQty(${item.producto_id}, 1)" aria-label="Más">
          <span class="material-symbols-outlined">add</span>
        </button>
        <button class="oc-item-btn oc-item-disc ${desc > 0 ? 'on' : ''}" onclick="openItemDiscountSheet(${idx})" title="Descuento" aria-label="Descuento">
          <span class="material-symbols-outlined">sell</span>
        </button>
        <button class="oc-item-btn oc-item-del" onclick="deleteOrderItem(${idx})" title="Eliminar" aria-label="Eliminar">
          <span class="material-symbols-outlined">delete</span>
        </button>
      </div>
    </div>`;
  }).join('');
}

function deleteOrderItem(idx) {
  state.currentOrder.items.splice(idx, 1);
  renderOrderModalMenu(state.menuItems);
  renderOrderModalCart();
  updateOrderModalTotals();
  updateOrderModalCartUI();
}

/* ===== Descuento por ítem (panel propio) ===== */
let itemDiscountIdx = null;
let itemDiscountTipo = 'PORCENTAJE';

function openItemDiscountSheet(idx) {
  const item = state.currentOrder.items[idx];
  if (!item) return;
  itemDiscountIdx = idx;
  itemDiscountTipo = item._descuentoTipo || 'PORCENTAJE';
  const sheet = document.getElementById('order-item-disc-sheet');
  if (!sheet) return;

  document.getElementById('oid-title').textContent = item.nombre;
  document.getElementById('oid-subtotal').textContent = `Subtotal: C$${(item.precio_unitario * item.cantidad).toFixed(2)}`;
  document.querySelectorAll('#oid-toggle .oc-disc-tab').forEach(t => {
    t.classList.toggle('active', t.dataset.tipo === itemDiscountTipo);
  });
  document.getElementById('oid-prefix').textContent = itemDiscountTipo === 'PORCENTAJE' ? '%' : 'C$';
  document.getElementById('oid-value').value = item._descuentoValor != null ? item._descuentoValor : '';
  document.getElementById('oid-motivo').value = item._descuentoMotivo || '';
  renderItemDiscountQuick();
  document.getElementById('oid-clear').style.display = item._descuentoMonto ? '' : 'none';
  sheet.style.display = 'flex';
}
window.openItemDiscountSheet = openItemDiscountSheet;

function openMenuItemDiscount(productoId) {
  let idx = state.currentOrder.items.findIndex(i => i.producto_id === productoId);
  if (idx === -1) {
    const item = (state.menuItems || []).find(i => i.id === productoId);
    if (!item) return;
    state.currentOrder.items.push({
      producto_id: productoId, nombre: item.nombre,
      precio_unitario: parseFloat(item.precio), cantidad: 1,
    });
    idx = state.currentOrder.items.length - 1;
    renderOrderModalMenu(state.menuItems);
    renderOrderModalCart();
    updateOrderModalTotals();
    updateOrderModalCartUI();
  }
  openItemDiscountSheet(idx);
}
window.openMenuItemDiscount = openMenuItemDiscount;

function closeItemDiscountSheet() {
  const sheet = document.getElementById('order-item-disc-sheet');
  if (sheet) sheet.style.display = 'none';
  itemDiscountIdx = null;
}
window.closeItemDiscountSheet = closeItemDiscountSheet;

function setItemDiscountTipo(tipo) {
  itemDiscountTipo = tipo;
  document.querySelectorAll('#oid-toggle .oc-disc-tab').forEach(t => {
    t.classList.toggle('active', t.dataset.tipo === tipo);
  });
  document.getElementById('oid-prefix').textContent = tipo === 'PORCENTAJE' ? '%' : 'C$';
  renderItemDiscountQuick();
}
window.setItemDiscountTipo = setItemDiscountTipo;

function renderItemDiscountQuick() {
  const cont = document.getElementById('oid-quick');
  if (!cont) return;
  if (itemDiscountTipo === 'PORCENTAJE') {
    cont.innerHTML = [5, 10, 15, 20, 25, 50].map(v =>
      `<button type="button" class="oc-disc-chip" onclick="setItemDiscountValue(${v})">${v}%</button>`
    ).join('');
  } else {
    cont.innerHTML = [10, 20, 50, 100].map(v =>
      `<button type="button" class="oc-disc-chip" onclick="setItemDiscountValue(${v})">C$${v}</button>`
    ).join('');
  }
}

function setItemDiscountValue(v) {
  const input = document.getElementById('oid-value');
  if (input) input.value = v;
}
window.setItemDiscountValue = setItemDiscountValue;

function applyItemDiscount() {
  const idx = itemDiscountIdx;
  const item = state.currentOrder.items[idx];
  if (!item) return;
  const valor = parseFloat(document.getElementById('oid-value').value);
  const motivo = (document.getElementById('oid-motivo').value || '').trim() || null;
  if (!valor || valor <= 0) return showToast('Ingresa un valor de descuento válido', 'warning');

  const linea = item.precio_unitario * item.cantidad;
  let monto;
  if (itemDiscountTipo === 'PORCENTAJE') {
    if (valor > 100) return showToast('El porcentaje no puede ser mayor a 100', 'warning');
    monto = linea * (valor / 100);
  } else {
    monto = valor;
  }
  if (monto > linea) return showToast(`El descuento no puede exceder C$${linea.toFixed(2)}`, 'warning');

  item._descuentoTipo = itemDiscountTipo;
  item._descuentoValor = valor;
  item._descuentoMonto = Math.round(monto * 100) / 100;
  item._descuentoMotivo = motivo;

  closeItemDiscountSheet();
  renderOrderModalMenu(state.menuItems);
  renderOrderModalCart();
  updateOrderModalTotals();
  updateOrderModalCartUI();
  showToast(`Descuento aplicado a "${item.nombre}"`, 'success');
}
window.applyItemDiscount = applyItemDiscount;

function clearItemDiscount() {
  const item = state.currentOrder.items[itemDiscountIdx];
  if (item) {
    delete item._descuentoTipo;
    delete item._descuentoValor;
    delete item._descuentoMonto;
    delete item._descuentoMotivo;
  }
  closeItemDiscountSheet();
  renderOrderModalMenu(state.menuItems);
  renderOrderModalCart();
  updateOrderModalTotals();
  updateOrderModalCartUI();
  showToast('Descuento eliminado', 'success');
}
window.clearItemDiscount = clearItemDiscount;

/* ===== Descuento global (toda la orden) + promos del catálogo ===== */
let cartDiscountTipo = 'porcentaje';

function normalizarTipoDescuento(tipo) {
  const t = String(tipo || '').toLowerCase().trim();
  return t === 'monto' ? 'monto' : 'porcentaje';
}

function setCartDiscountTipo(tipo) {
  cartDiscountTipo = normalizarTipoDescuento(tipo);
  const tipoUi = cartDiscountTipo === 'porcentaje' ? 'PORCENTAJE' : 'MONTO';
  document.querySelectorAll('#oc-cart-disc-toggle .oc-disc-tab').forEach(t => {
    t.classList.toggle('active', t.dataset.tipo === tipoUi);
  });
  document.getElementById('oc-cart-disc-prefix').textContent = cartDiscountTipo === 'porcentaje' ? '%' : 'C$';
  renderCartDiscountQuick();
}
window.setCartDiscountTipo = setCartDiscountTipo;

function renderCartDiscountQuick() {
  const cont = document.getElementById('oc-cart-disc-quick');
  if (!cont) return;
  const vals = cartDiscountTipo === 'porcentaje' ? [5, 10, 15, 20, 25, 50] : [10, 20, 50, 100];
  cont.innerHTML = vals.map(v =>
    `<button type="button" class="oc-disc-chip" onclick="setCartDiscountValue(${v})">${cartDiscountTipo === 'porcentaje' ? v + '%' : 'C$' + v}</button>`
  ).join('');
}

function setCartDiscountValue(v) {
  const input = document.getElementById('oc-cart-disc-value');
  if (input) input.value = v;
}
window.setCartDiscountValue = setCartDiscountValue;

function applyCartDiscount(options = {}) {
  const { silent = false } = options;
  const valor = parseFloat(document.getElementById('oc-cart-disc-value').value);
  const motivo = (document.getElementById('oc-cart-disc-motivo').value || '').trim() || null;
  if (!valor || valor <= 0) {
    if (silent) return false;
    return showToast('Ingresa un valor de descuento válido', 'warning');
  }

  const items = state.currentOrder.items || [];
  const subtotal = items.reduce((s, i) => s + i.precio_unitario * i.cantidad, 0);
  const descItem = items.reduce((s, i) => s + (i._descuentoMonto || 0), 0);
  const baseDisponible = Math.max(subtotal - descItem, 0);
  let monto;
  if (cartDiscountTipo === 'porcentaje') {
    if (valor > 100) {
      if (silent) return false;
      return showToast('El porcentaje no puede ser mayor a 100', 'warning');
    }
    monto = subtotal * (valor / 100);
  } else {
    monto = valor;
  }
  if (monto > baseDisponible + 0.0001) {
    if (silent) return false;
    return showToast(`El descuento global no puede exceder el disponible (C$${baseDisponible.toFixed(2)})`, 'warning');
  }

  state.currentOrder._descuentoGlobal = {
    tipo: cartDiscountTipo,
    valor,
    motivo,
    monto: Math.round(Math.min(monto, baseDisponible) * 100) / 100,
  };
  document.getElementById('oc-cart-disc-clear').style.display = '';
  updateOrderModalTotals();
  if (!silent) showToast('Descuento global aplicado', 'success');
  return true;
}
window.applyCartDiscount = applyCartDiscount;

function clearCartDiscount() {
  delete state.currentOrder._descuentoGlobal;
  document.getElementById('oc-cart-disc-value').value = '';
  document.getElementById('oc-cart-disc-motivo').value = '';
  document.getElementById('oc-cart-disc-clear').style.display = 'none';
  updateOrderModalTotals();
  showToast('Descuento global eliminado', 'success');
}
window.clearCartDiscount = clearCartDiscount;

async function loadOrderCartPromos() {
  const cont = document.getElementById('order-cart-promos');
  if (!cont) return;
  try {
    const promos = await api('/descuentos/?solo_activos=true', { silent: true });
    if (!Array.isArray(promos) || !promos.length) {
      cont.style.display = 'none';
      return;
    }
    state.discountPromos = promos;
    cont.innerHTML = promos.map(p => {
      const val = p.tipo === 'PORCENTAJE' ? `${parseFloat(p.valor)}%` : `C$${parseFloat(p.valor).toFixed(2)}`;
      return `<button type="button" class="oc-promo" onclick="applyPromoDescuento(${p.id})" title="${escHtml(p.nombre)}">
        <span class="material-symbols-outlined" style="font-size:15px;">sell</span>
        ${escHtml(p.nombre)} <span class="oc-promo-val">${val}</span>
      </button>`;
    }).join('');
    cont.style.display = '';
  } catch {
    cont.style.display = 'none';
  }
}
window.loadOrderCartPromos = loadOrderCartPromos;

function applyPromoDescuento(id) {
  const promo = (state.discountPromos || []).find(p => p.id === id);
  if (!promo) return;
  setCartDiscountTipo(normalizarTipoDescuento(promo.tipo));
  document.getElementById('oc-cart-disc-value').value = parseFloat(promo.valor);
  const motivoInput = document.getElementById('oc-cart-disc-motivo');
  if (motivoInput && !motivoInput.value.trim()) motivoInput.value = promo.nombre || '';
  const panel = document.getElementById('order-cart-discount-panel');
  if (panel) panel.open = true;
  const aplicado = applyCartDiscount({ silent: true });
  if (aplicado) {
    showToast(`Descuento "${promo.nombre}" aplicado`, 'success');
  } else {
    showToast(`No se pudo aplicar "${promo.nombre}". Revisa el total disponible.`, 'warning');
  }
}
window.applyPromoDescuento = applyPromoDescuento;

function updateOrderModalTotals() {
  const items = state.currentOrder.items;
  const count = items.reduce((s, i) => s + i.cantidad, 0);
  const subtotal = items.reduce((s, i) => s + i.precio_unitario * i.cantidad, 0);
  const descItem = items.reduce((s, i) => s + (i._descuentoMonto || 0), 0);
  const dg = state.currentOrder._descuentoGlobal;
  const descGlobal = dg ? (dg.monto || 0) : 0;
  const descuento = descItem + descGlobal;
  const total = Math.max(subtotal - descuento, 0);
  document.getElementById('order-modal-count').textContent = count;
  document.getElementById('order-modal-subtotal').textContent = `C$${subtotal.toFixed(2)}`;
  const descRow = document.getElementById('order-modal-descuento-row');
  if (descuento > 0) {
    descRow.style.display = '';
    document.getElementById('order-modal-descuento').textContent = `-C$${descuento.toFixed(2)}`;
  } else {
    descRow.style.display = 'none';
  }
  document.getElementById('order-modal-total').textContent = `C$${total.toFixed(2)}`;
}

function updateOrderModalCartUI() {
  const items = state.currentOrder.items;
  const count = items.reduce((s, i) => s + i.cantidad, 0);
  const total = items.reduce((s, i) => s + i.precio_unitario * i.cantidad - (i._descuentoMonto || 0), 0);
  const bar = document.getElementById('order-modal-fab');
  const sheet = document.getElementById('order-modal-cart-sheet');
  const dishSheet = document.getElementById('order-dish-sheet');

  const countEl = document.getElementById('fab-count');
  const totalEl = document.getElementById('order-cartbar-total');
  if (countEl) countEl.textContent = count;
  if (totalEl) totalEl.textContent = `C$${Math.max(total, 0).toFixed(2)}`;

  if (count <= 0) {
    if (sheet) sheet.style.display = 'none';
    if (bar) bar.style.display = 'none';
    if (dishSheet) dishSheet.style.display = 'none';
    return;
  }

  const sheetOpen = sheet && sheet.style.display === 'flex';
  const dishOpen = dishSheet && dishSheet.style.display === 'flex';
  if (bar) bar.style.display = (sheetOpen || dishOpen) ? 'none' : 'flex';
}

function openOrderCartSheet() {
  const sheet = document.getElementById('order-modal-cart-sheet');
  const bar = document.getElementById('order-modal-fab');
  const dishSheet = document.getElementById('order-dish-sheet');
  if (dishSheet) dishSheet.style.display = 'none';
  if (sheet) sheet.style.display = 'flex';
  if (bar) bar.style.display = 'none';
  document.getElementById('modal-order')?.classList.add('cart-open');
  // Cargar promos del catálogo y refrescar el total/descuento global
  loadOrderCartPromos();
  const dg = state.currentOrder._descuentoGlobal;
  const clearBtn = document.getElementById('oc-cart-disc-clear');
  if (clearBtn) clearBtn.style.display = dg ? '' : 'none';
  updateOrderModalTotals();
}

function closeOrderCartSheet() {
  const sheet = document.getElementById('order-modal-cart-sheet');
  if (sheet) sheet.style.display = 'none';
  document.getElementById('modal-order')?.classList.remove('cart-open');
  updateOrderModalCartUI();
}

function filterOrderModalByCategory(cat) {
  orderModalCategory = cat;
  document.querySelectorAll('#order-modal-categories .cat-chip').forEach(t => {
    const on = t.dataset.omCat === cat;
    t.classList.toggle('active', on);
    t.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  scrollActiveCategoryChip();
  const list = document.getElementById('order-modal-menu');
  if (list) list.scrollTop = 0;
  renderOrderModalMenu(state.menuItems);
}

function filterOrderModalBySearch(query) {
  orderModalSearch = query.trim();
  const list = document.getElementById('order-modal-menu');
  if (list) list.scrollTop = 0;
  renderOrderModalMenu(state.menuItems);
}

async function submitOrder() {
  const items = state.currentOrder.items;
  if (!items.length) return showToast('Agrega al menos un producto', 'warning');

  const btn = document.getElementById('confirm-order-modal');
  btn.disabled = true;
  btn.textContent = '⏳ Enviando…';

  let ordenParaCobrar = null;
  try {
    if (state.currentOrder._addToExisting && state.currentOrder._ordenId) {
      const ordenEditada = await api(`/ordenes/${state.currentOrder._ordenId}/items`, {
        method: 'PUT',
        body: JSON.stringify({
          items: items.map(i => {
            const obj = { producto_id: i.producto_id, cantidad: i.cantidad, notas: i.notas || null };
            if (i._detalleId) obj.detalle_id = i._detalleId;
            if (i._descuentoMonto) {
              obj.descuento_monto = i._descuentoMonto;
              obj.motivo_descuento = i._descuentoMotivo || null;
            }
            return obj;
          }),
        }),
      });

      const dg = state.currentOrder._descuentoGlobal;
      let descuentoGlobalError = null;
      if (dg && dg.valor > 0) {
        try {
          await api(`/ordenes/${state.currentOrder._ordenId}/descuento-global`, {
            method: 'POST',
            body: JSON.stringify({
              tipo: normalizarTipoDescuento(dg.tipo),
              valor: dg.valor,
              motivo: dg.motivo || null,
            }),
          });
        } catch (err) {
          descuentoGlobalError = err;
        }
      } else if (dg && dg.valor === 0 && ordenEditada?.detalles?.length) {
        for (const d of ordenEditada.detalles) {
          if (d.descuento_monto) {
            try {
              await api(`/ordenes/${state.currentOrder._ordenId}/descuento-item/${d.id}`, { method: 'DELETE' });
            } catch { /* ignore */ }
          }
        }
      }

      const mesaIdEdit = state.currentOrder.mesaId;
      closeOrderModal();
      if (descuentoGlobalError) {
        showToast('Comanda actualizada, pero no se pudo aplicar el descuento global. Revisa el descuento e inténtalo de nuevo.', 'warning');
      } else {
        showToast('Comanda actualizada', 'success');
      }
      if (mesaIdEdit) {
        actualizarOcupacion();
        enriquecerMesasOcupadas();
      }
      return;
    } else {
      const mesaId = state.currentOrder.mesaId;
      const clienteInput = document.getElementById('order-modal-cliente');
      const nombreCliente = clienteInput ? clienteInput.value.trim() || null : null;

      const orden = await api('/ordenes/', {
        method: 'POST',
        body: JSON.stringify({
          mesa_id: mesaId,
          nombre_cliente: nombreCliente,
          detalles: items.map(i => {
            const obj = { producto_id: i.producto_id, cantidad: i.cantidad, notas: i.notas };
            if (i._precioAjustado) obj.precio_unitario = i.precio_unitario;
            if (i._descuentoMonto) obj.descuento_monto = i._descuentoMonto;
            if (i._descuentoMotivo) obj.motivo_descuento = i._descuentoMotivo;
            return obj;
          }),
        }),
      });

      // Descuento global a toda la orden (si se definió en "Tu comanda")
      const dg = state.currentOrder._descuentoGlobal;
      let descuentoGlobalError = null;
      if (dg && orden && orden.id && dg.valor > 0) {
        try {
          await api(`/ordenes/${orden.id}/descuento-global`, {
            method: 'POST',
            body: JSON.stringify({
              tipo: normalizarTipoDescuento(dg.tipo),
              valor: dg.valor,
              motivo: dg.motivo || null,
            }),
          });
        } catch (err) {
          descuentoGlobalError = err;
        }
      }

      if (!mesaId && orden && orden.id) {
        const cobrarNow = document.getElementById('order-modal-cobrar-now')?.checked;
        if (cobrarNow) {
          ordenParaCobrar = orden;
        } else if (descuentoGlobalError) {
          showToast('Comanda para llevar guardada, pero no se pudo aplicar el descuento global.', 'warning');
        } else {
          showToast('¡Comanda para llevar guardada!', 'success');
        }
      } else {
        if (descuentoGlobalError) {
          showToast('Comanda enviada a cocina, pero no se pudo aplicar el descuento global. Revisa la orden.', 'warning');
        } else {
          showToast('¡Comanda enviada a cocina con éxito!', 'success');
        }
      }
    }

    if (ordenParaCobrar) {
      showToast('Orden creada. Selecciona cómo se recibió el pago.', 'success');
    }

    const mesaId = state.currentOrder.mesaId;
    closeOrderModal();
    if (ordenParaCobrar) openMetodoPago(ordenParaCobrar, 'kds');

    if (mesaId) {
      const mesa = state.tables.find(t => t.id === mesaId);
      if (mesa) {
        const grupo = mesa.grupo_fusion_id ? mesasDelGrupo(mesa) : [mesa];
        grupo.forEach(t => { t.estado = 'OCUPADA'; });
        applyTableFilters();
        actualizarOcupacion();
        enriquecerMesasOcupadas();
      }
    }
  } catch { /* api() already shows the specific error toast */ }
  finally {
    btn.disabled = false;
    btn.textContent = '📤 Confirmar';
  }
}

/* =========================================================================
   Menu Browse (Carta)
   ========================================================================= */
async function loadMenuBrowse() {
  try {
    const [categorias, items] = await Promise.all([
      api('/menu/categorias', { silent: true }).catch(() => []),
      api('/menu/items', { silent: true }).catch(() => []),
    ]);
    state.categories = categorias;
    state.menuItems = items;
  } catch {
    state.categories = state.categories || [];
  }
  renderCartaCatFilters(state.categories);
  activeCartaCatFilter = 'all';
  applyCartaFilter();
}

/* =========================================================================
   Menu Management (Admin/Gerente)
   ========================================================================= */
async function loadCategories() {
  try { state.categories = await api('/menu/categorias'); } catch { state.categories = []; }
}

async function loadMenuManagement() {
  try {
    const [categorias, items] = await Promise.all([
      api('/menu/categorias', { silent: true }).catch(() => []),
      api('/menu/items?incluir_inactivos=true', { silent: true }).catch(() => []),
    ]);
    state.categories = categorias;
    state.menuItems = items;
  } catch {
    state.categories = state.categories || [];
  }
  populateCategorySelect();
  renderMenuMgmtCatFilters(state.categories);
  bindMenuMgmtStatusFilters();
  applyMenuMgmtFilter();
}

function populateCategorySelect() {
  const sel = document.getElementById('dish-category');
  if (!sel) return;
  const current = sel.value;
  sel.innerHTML = '<option value="">Seleccionar…</option>';
  state.categories.forEach(c => {
    sel.innerHTML += `<option value="${c.id}">${c.nombre}</option>`;
  });
  if (current) sel.value = current;
}

function renderMenuMgmt(items) {
  const grid = document.getElementById('menu-mgmt-grid');
  if (!items || items.length === 0) {
    grid.innerHTML = '<p class="text-center text-muted" style="grid-column:1/-1;padding:32px;">No hay platillos. Crea el primero.</p>';
    return;
  }
  grid.innerHTML = items.map(item => {
    const cat = item.categoria?.nombre || 'Sin categoría';
    const media = getMenuMedia(cat);
    const catTagBg = /bebida/i.test(cat) ? 'bg-brand-turquoise/10 text-brand-turquoise'
      : /marisco|ceviche|pescado/i.test(cat) ? 'bg-brand-coral/10 text-brand-coral'
      : /postre/i.test(cat) ? 'bg-amber-100 text-amber-600'
      : 'bg-slate-100 text-slate-500';
    const available = item.disponible !== false;
    const thumb = item.imagen_url
      ? `<img src="${item.imagen_url}" alt="${item.nombre}">`
      : `<span class="material-symbols-outlined ${media.color}" aria-hidden="true">${media.icon}</span>`;
    const prepTime = item.tiempo_preparacion
      ? `<div class="card-subtitle" style="margin-top:2px;">⏱️ ~${item.tiempo_preparacion} min</div>`
      : '';
    return `
      <div class="data-card menu-mgmt-card animate-in" data-dish-id="${item.id}">
        <div class="mgmt-thumb grid place-items-center ${media.bg}" aria-hidden="true">${thumb}</div>
        <span class="mgmt-cat-badge ${catTagBg}">${cat}</span>
        <div class="card-title">${item.nombre}</div>
        ${prepTime}
        ${item.descripcion ? `<div class="card-subtitle" style="margin-top:2px;">${item.descripcion}</div>` : ''}
        <div class="mgmt-price-row">
          <span class="card-price">C$${parseFloat(item.precio).toFixed(2)}</span>
          <div class="flex items-center gap-1.5">
            <button type="button" class="mgmt-icon-btn edit" aria-label="Editar ${item.nombre}" onclick="openEditDish(${item.id})">
              <span class="material-symbols-outlined">edit</span>
            </button>
            <button type="button" class="mgmt-icon-btn del" aria-label="Eliminar ${item.nombre}" onclick="deleteDish(${item.id}, '${item.nombre.replace(/'/g, "\\'")}')">
              <span class="material-symbols-outlined">delete</span>
            </button>
          </div>
        </div>
        <span class="card-badge ${available ? 'badge-active' : 'badge-inactive'}" style="position:absolute;top:12px;right:12px;">${available ? 'Activo' : 'Inactivo'}</span>
      </div>`;
  }).join('');
}

function renderMenuMgmtCatFilters(categorias) {
  const container = document.getElementById('menu-mgmt-cat-filters');
  if (!container) return;
  container.innerHTML = `
    <button class="chip active px-4 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap" data-cat="all" role="tab" aria-selected="true">Todas <span class="chip-count" data-count-for="all">(0)</span></button>
    ${categorias.map(c => `<button class="chip px-4 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap" data-cat="${c.id}" role="tab" aria-selected="false">${getCategoryEmoji(c.nombre)} ${c.nombre} <span class="chip-count" data-count-for="${c.id}">(0)</span></button>`).join('')}
  `;
  container.querySelectorAll('.chip[data-cat]').forEach(chip => {
    chip.addEventListener('click', () => {
      container.querySelectorAll('.chip[data-cat]').forEach(c => {
        c.classList.remove('active');
        c.setAttribute('aria-selected', 'false');
      });
      chip.classList.add('active');
      chip.setAttribute('aria-selected', 'true');
      activeMgmtCatFilter = chip.dataset.cat;
      applyMenuMgmtFilter();
    });
  });
  aplicarContadoresMenuMgmt();
}

function aplicarContadoresMenuMgmt() {
  const items = state.menuItems || [];
  const setCount = (key, n) => {
    document.querySelectorAll(`#menu-mgmt-cat-filters [data-count-for="${key}"], #menu-mgmt-status-filters [data-count-for="${key}"]`).forEach(el => { el.textContent = `(${n})`; });
  };
  setCount('all', items.length);
  const byCat = {};
  items.forEach(i => { byCat[i.categoria_id] = (byCat[i.categoria_id] || 0) + 1; });
  Object.entries(byCat).forEach(([cid, n]) => setCount(cid, n));
  const activos = items.filter(i => i.disponible !== false).length;
  setCount('activos', activos);
  setCount('inactivos', items.length - activos);
}

function applyMenuMgmtFilter() {
  aplicarContadoresMenuMgmt();
  let filtered = state.menuItems;
  if (activeMgmtCatFilter !== 'all') {
    filtered = filtered.filter(i => String(i.categoria_id) === activeMgmtCatFilter);
  }
  if (activeMgmtStatusFilter === 'activos') {
    filtered = filtered.filter(i => i.disponible !== false);
  } else if (activeMgmtStatusFilter === 'inactivos') {
    filtered = filtered.filter(i => i.disponible === false);
  }
  renderMenuMgmt(filtered);
}

function bindMenuMgmtStatusFilters() {
  const container = document.getElementById('menu-mgmt-status-filters');
  if (!container) return;
  container.querySelectorAll('.chip[data-status]').forEach(chip => {
    chip.addEventListener('click', () => {
      container.querySelectorAll('.chip[data-status]').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      activeMgmtStatusFilter = chip.dataset.status;
      applyMenuMgmtFilter();
    });
  });
}

async function deleteDish(itemId, nombre) {
  if (!confirm(`¿Eliminar el platillo "${nombre}"?\n• Sin ventas: se borra permanentemente (con su receta).\n• Con ventas: se archiva conservando el historial y el nombre queda disponible.`)) return;
  try {
    const res = await api(`/menu/items/${itemId}`, { method: 'DELETE' });
    showToast(res?.mensaje || (res?.resultado === 'eliminado' ? `"${nombre}" eliminado` : `"${nombre}" archivado`));
    if (res?.resultado === 'eliminado') {
      state.menuItems = state.menuItems.filter(i => i.id !== itemId);
    } else {
      const item = state.menuItems.find(i => i.id === itemId);
      if (item) item.disponible = false;
    }
    applyMenuMgmtFilter();
  } catch { /* handled by api() */ }
}

/* --- Carta (Menu Browse) Filters --- */
function renderCartaCatFilters(categorias) {
  const container = document.getElementById('carta-cat-filters');
  if (!container) return;

  const isMobile = window.innerWidth < 768;

  if (isMobile) {
    let html = `<select id="carta-cat-select" class="form-input" style="height:40px;font-size:14px;width:100%;">`;
    html += `<option value="all">🍽️ Todas las categorías</option>`;
    categorias.forEach(c => {
      html += `<option value="${c.id}">${getCategoryEmoji(c.nombre)} ${c.nombre}</option>`;
    });
    html += `</select>`;
    container.innerHTML = html;
    document.getElementById('carta-cat-select')?.addEventListener('change', (e) => {
      activeCartaCatFilter = e.target.value;
      applyCartaFilter();
    });
  } else {
    container.innerHTML = `
      <button class="category-tab active" data-cat="all" role="tab" aria-selected="true">🍽️ Todos <span class="cat-count">0</span></button>
      ${categorias.map(c => `<button class="category-tab" data-cat="${c.id}" role="tab" aria-selected="false">${getCategoryEmoji(c.nombre)} ${c.nombre} <span class="cat-count">0</span></button>`).join('')}
    `;
    container.querySelectorAll('.category-tab[data-cat]').forEach(chip => {
      chip.addEventListener('click', () => {
        container.querySelectorAll('.category-tab[data-cat]').forEach(c => {
          c.classList.remove('active');
          c.setAttribute('aria-selected', 'false');
        });
        chip.classList.add('active');
        chip.setAttribute('aria-selected', 'true');
        activeCartaCatFilter = chip.dataset.cat;
        applyCartaFilter();
      });
    });
  }
  aplicarContadoresCarta();
}

function aplicarContadoresCarta() {
  const container = document.getElementById('carta-cat-filters');
  if (!container) return;
  const items = state.menuItems || [];
  const allCount = container.querySelector('[data-cat="all"] .cat-count');
  if (allCount) allCount.textContent = items.length;
  const byCat = {};
  items.forEach(i => {
    if (i.disponible !== false) byCat[i.categoria_id] = (byCat[i.categoria_id] || 0) + 1;
  });
  container.querySelectorAll('.category-tab[data-cat]:not([data-cat="all"]) .cat-count').forEach(el => {
    const btn = el.closest('.category-tab');
    el.textContent = byCat[parseInt(btn.dataset.cat, 10)] || 0;
  });
}

function applyCartaFilter() {
  aplicarContadoresCarta();
  let filtered = (state.menuItems || []).filter(i => i.disponible !== false);
  if (activeCartaCatFilter !== 'all') {
    filtered = filtered.filter(i => String(i.categoria_id) === activeCartaCatFilter);
  }
  if (cartaSearch) {
    const q = cartaSearch.toLowerCase();
    filtered = filtered.filter(i =>
      (i.nombre || '').toLowerCase().includes(q) ||
      (i.categoria?.nombre || '').toLowerCase().includes(q)
    );
  }
  renderMenuItems(filtered, 'menu-grid');

  // Sync mobile select if exists
  const select = document.getElementById('carta-cat-select');
  if (select) select.value = activeCartaCatFilter;
}

/* --- Dish Modal --- */
async function openNewDishModal() {
  document.getElementById('dish-modal-title').textContent = 'Nuevo Platillo';
  document.getElementById('dish-form').reset();
  document.getElementById('dish-id').value = '';
  setDishToggle(true);
  clearRecipeRows();
  resetDishImage();
  const catPanel = document.getElementById('cat-panel');
  if (catPanel) catPanel.style.display = 'none';
  await loadInsumosForRecipe();
  document.getElementById('modal-dish').classList.add('show');
}

async function openEditDish(itemId) {
  await Promise.all([loadCategories(), loadInsumosForRecipe()]);
  populateCategorySelect();
  const item = state.menuItems.find(i => i.id === itemId);
  if (!item) return;

  document.getElementById('dish-modal-title').textContent = 'Editar Platillo';
  document.getElementById('dish-id').value = item.id;
  document.getElementById('dish-name').value = item.nombre;
  document.getElementById('dish-price').value = item.precio;
  document.getElementById('dish-category').value = item.categoria_id || '';
  document.getElementById('dish-desc').value = item.descripcion || '';
  document.getElementById('dish-name-en').value = item.nombre_en || '';
  document.getElementById('dish-desc-en').value = item.descripcion_en || '';
  document.getElementById('dish-prep-time').value = item.tiempo_preparacion || '';
  setDishToggle(item.disponible !== false);

  resetDishImage();

  const preview = document.getElementById('dish-image-preview');
  const hint = document.getElementById('dish-image-hint');
  if (preview) {
    if (item.imagen_url) {
      preview.src = item.imagen_url;
      preview.style.display = 'block';
    } else {
      preview.style.display = 'none';
      preview.removeAttribute('src');
    }
  }
  if (hint) hint.textContent = item.imagen_url ? 'Imagen actual. Puedes reemplazarla seleccionando un archivo nuevo.' : 'Sin imagen. Puedes subir una ahora.';

  clearRecipeRows();
  if (item.ingredientes_receta && item.ingredientes_receta.length > 0) {
    item.ingredientes_receta.forEach(r => addRecipeRow(r.insumo_id, r.cantidad_necesaria, r.descuento_por_lote));
  }

  const catPanel = document.getElementById('cat-panel');
  if (catPanel) catPanel.style.display = 'none';

  document.getElementById('modal-dish').classList.add('show');
}

function setDishToggle(active) {
  document.getElementById('dish-active-btn').classList.toggle('active', active);
  document.getElementById('dish-inactive-btn').classList.toggle('active', !active);
}

function clearRecipeRows() {
  document.getElementById('dish-recipe-rows').innerHTML = '';
}

function _buildInsumoOptions(categoriaId, selectedId) {
  const filtered = categoriaId
    ? state.insumos.filter(i => i.categoria_id === parseInt(categoriaId, 10))
    : state.insumos;
  return filtered.map(i =>
    `<option value="${i.id}" ${i.id === selectedId ? 'selected' : ''}>${i.nombre} (${i.unidad_medida})</option>`
  ).join('');
}

function _buildCatInsumoOptions(selectedCatId) {
  let html = '<option value="">Todas</option>';
  (state.categoriasInsumo || []).forEach(c => {
    html += `<option value="${c.id}" ${c.id === selectedCatId ? 'selected' : ''}>${c.nombre}</option>`;
  });
  return html;
}

function addRecipeRow(ingredienteId, cantidad, descuentoLote) {
  const container = document.getElementById('dish-recipe-rows');
  const row = document.createElement('div');
  row.style.cssText = 'display:flex;gap:6px;align-items:center;margin-bottom:6px;flex-wrap:wrap;';
  row.className = 'recipe-row';

  let catId = '';
  if (ingredienteId) {
    const insumo = state.insumos.find(i => i.id === ingredienteId);
    if (insumo) catId = insumo.categoria_id || '';
  }

  row.innerHTML = `
    <select class="form-input recipe-cat-filter" style="flex:1;height:36px;font-size:12px;">${_buildCatInsumoOptions(catId)}</select>
    <select class="form-input recipe-ingrediente" style="flex:2;height:36px;font-size:13px;">${_buildInsumoOptions(catId, ingredienteId)}</select>
    <input type="number" class="form-input recipe-cantidad" style="flex:1;height:36px;font-size:13px;" step="0.001" min="0.001" placeholder="Cant." value="${cantidad || ''}">
    <label title="Si está activo, este ingrediente NO se descuenta por plato sino solo por Producción de Cocina" style="display:flex;align-items:center;gap:3px;font-size:11px;color:color-mix(in srgb, #6b7280 var(--mix-ink-pct), var(--mix-ink-base));white-space:nowrap;cursor:pointer;">
      <input type="checkbox" class="recipe-lote" style="width:14px;height:14px;">
      <span>Lote</span>
    </label>
    <button type="button" class="btn-remove-recipe" style="background:none;border:none;color:color-mix(in srgb, #C54320 var(--mix-ink-pct), var(--mix-ink-base));font-size:18px;cursor:pointer;padding:4px;" title="Quitar">🗑️</button>
  `;

  const catSelect = row.querySelector('.recipe-cat-filter');
  const ingSelect = row.querySelector('.recipe-ingrediente');
  catSelect.addEventListener('change', () => {
    const prev = ingSelect.value;
    ingSelect.innerHTML = _buildInsumoOptions(catSelect.value, null);
    if (ingSelect.querySelector(`option[value="${prev}"]`)) ingSelect.value = prev;
  });

  row.querySelector('.btn-remove-recipe').addEventListener('click', () => row.remove());
  container.appendChild(row);
  if (descuentoLote) {
    const loteCb = row.querySelector('.recipe-lote');
    if (loteCb) loteCb.checked = true;
  }
}

function buildRecetaPayload() {
  const rows = document.querySelectorAll('#dish-recipe-rows .recipe-row');
  const receta = [];
  rows.forEach(row => {
    const sel = row.querySelector('.recipe-ingrediente');
    const rawId = sel ? sel.value : '';
    const insumo_id = parseInt(rawId, 10);
    const cantidad_necesaria = parseFloat(row.querySelector('.recipe-cantidad').value);
    const descuento_por_lote = row.querySelector('.recipe-lote')?.checked || false;
    if (Number.isInteger(insumo_id) && insumo_id > 0 && Number.isFinite(cantidad_necesaria) && cantidad_necesaria > 0) {
      receta.push({ insumo_id, cantidad_necesaria, descuento_por_lote });
    }
  });
  return receta;
}

async function loadInsumosForRecipe() {
  const tasks = [];
  if (state.insumos.length === 0) {
    tasks.push(
      api('/inventario/insumos').then(d => { state.insumos = d; }).catch(() => { state.insumos = []; })
    );
  }
  if (!state.categoriasInsumo || state.categoriasInsumo.length === 0) {
    tasks.push(
      api('/inventario/categorias-insumo').then(d => { state.categoriasInsumo = d; }).catch(() => { state.categoriasInsumo = []; })
    );
  }
  if (tasks.length) await Promise.all(tasks);
}

function closeDishModal() {
  document.getElementById('modal-dish').classList.remove('show');
}

/* --- Categorías CRUD (within dish modal) --- */
function toggleCatPanel() {
  const panel = document.getElementById('cat-panel');
  if (!panel) return;
  panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
}

function renderCatList() {
  const list = document.getElementById('cat-list');
  if (!list) return;
  if (!state.categories || state.categories.length === 0) {
    list.innerHTML = '<p style="font-size:12px;color:color-mix(in srgb, #9ca3af var(--mix-ink-pct), var(--mix-ink-base));text-align:center;padding:8px;">No hay categorías creadas</p>';
    return;
  }
  list.innerHTML = state.categories.map(c => {
    const count = state.menuItems.filter(i => i.categoria_id === c.id).length;
    return `
      <div style="display:flex;align-items:center;gap:8px;padding:6px 10px;background:color-mix(in srgb, #fff var(--mix-surface-pct), var(--mix-surface-base));border:1px solid color-mix(in srgb, #e5e7eb var(--mix-border-pct), var(--mix-border-base));border-radius:8px;margin-bottom:4px;">
        <span style="flex:1;font-size:13px;font-weight:600;">🍽️ ${c.nombre}${c.nombre_en ? ` <span style="font-weight:400;font-size:11px;opacity:0.6;" lang="en">· ${c.nombre_en}</span>` : ''}</span>
        <span style="font-size:11px;color:color-mix(in srgb, #9ca3af var(--mix-ink-pct), var(--mix-ink-base));">${count} platillo(s)</span>
        <button class="btn btn-secondary" style="font-size:11px;padding:3px 8px;color:#C54320;${count > 0 ? 'opacity:0.4;pointer-events:none;' : ''}" onclick="eliminarCategoriaMenu(${c.id}, '${c.nombre.replace(/'/g, "\\'")}')" title="${count > 0 ? 'Tiene platillos — no se puede eliminar' : 'Eliminar categoría'}">🗑</button>
      </div>`;
  }).join('');
}

async function guardarCategoriaMenu() {
  const input = document.getElementById('cat-nueva-nombre');
  const inputEn = document.getElementById('cat-nueva-nombre-en');
  const nombre = input?.value.trim();
  if (!nombre) return showToast('Ingresa un nombre para la categoría', 'warning');
  try {
    await api('/menu/categorias', {
      method: 'POST',
      body: JSON.stringify({ nombre, nombre_en: inputEn?.value.trim() || null }),
    });
    input.value = '';
    if (inputEn) inputEn.value = '';
    showToast(`Categoría '${nombre}' creada`, 'success');
    await loadCategories();
    populateCategorySelect();
    renderMenuMgmtCatFilters(state.categories);
    renderCatList();
  } catch { /* handled by api() */ }
}

async function eliminarCategoriaMenu(catId, nombre) {
  if (!confirm(`¿Eliminar la categoría "${nombre}"? Solo se puede si no tiene platillos.`)) return;
  try {
    await api(`/menu/categorias/${catId}`, { method: 'DELETE' });
    showToast(`Categoría '${nombre}' eliminada`, 'success');
    await loadCategories();
    populateCategorySelect();
    renderMenuMgmtCatFilters(state.categories);
    renderCatList();
  } catch { /* handled by api() */ }
}

async function saveDish(e) {
  e.preventDefault();
  const id = document.getElementById('dish-id').value;
  const disponible = document.getElementById('dish-active-btn').classList.contains('active');
  const payload = {
    nombre: document.getElementById('dish-name').value.trim(),
    precio: parseFloat(document.getElementById('dish-price').value),
    categoria_id: parseInt(document.getElementById('dish-category').value),
    descripcion: document.getElementById('dish-desc').value.trim() || null,
    nombre_en: document.getElementById('dish-name-en').value.trim() || null,
    descripcion_en: document.getElementById('dish-desc-en').value.trim() || null,
    disponible,
  };

  const prepRaw = Number(document.getElementById('dish-prep-time').value);
  payload.tiempo_preparacion = (Number.isFinite(prepRaw) && prepRaw > 0) ? Math.round(prepRaw) : null;

  if (!payload.nombre || !payload.precio || !payload.categoria_id) {
    return showToast('Completa nombre, precio y categoría', 'warning');
  }

  const receta = buildRecetaPayload();
  if (id) {
    payload.ingredientes_receta = receta;
  } else if (receta.length > 0) {
    payload.receta = receta;
  }

  try {
    let savedId = id ? parseInt(id, 10) : null;
    if (id) {
      await api(`/menu/items/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
      showToast('Platillo actualizado');
    } else {
      const created = await api('/menu/items', { method: 'POST', body: JSON.stringify(payload) });
      savedId = created.id;
      showToast('Platillo creado');
    }
    const fileInput = document.getElementById('dish-image');
    if (savedId && fileInput && fileInput.files && fileInput.files.length > 0) {
      try {
        const comprimida = await compressImageFile(fileInput.files[0]);
        await uploadDishImage(savedId, comprimida);
        showToast('Platillo guardado — imagen actualizada');
      } catch (errImg) {
        const motivo = (errImg && errImg.message) ? errImg.message : 'Error inesperado';
        showToast(`Platillo guardado, pero la imagen falló: ${motivo}. Reintenta subirla.`, 'error', 6000);
        return;
      }
    }
    closeDishModal();
    loadMenuManagement();
  } catch { /* handled */ }
}

async function uploadDishImage(itemId, file) {
  const formData = new FormData();
  formData.append('archivo', file);
  const updated = await api(`/menu/items/${itemId}/imagen`, {
    method: 'POST',
    body: formData,
  });
  const idx = state.menuItems.findIndex(i => i.id === itemId);
  if (idx !== -1) state.menuItems[idx] = { ...state.menuItems[idx], ...updated };
  return updated;
}

/* Comprime la foto en el navegador (canvas → máx. 1600px, WebP ~85%) antes de
   subirla: evita el rechazo por tamaño en el servidor y acelera la subida.
   En iPhone Safari también convierte HEIC → JPEG/WebP automáticamente. */
function compressImageFile(file) {
  const maxDim = 1600;
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la imagen seleccionada'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('No se pudo procesar esta foto. Usa otra imagen o conviértela a JPG.'));
      img.onload = () => {
        try {
          const ancho = img.naturalWidth;
          const alto = img.naturalHeight;
          const escala = Math.min(1, maxDim / Math.max(ancho, alto));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(ancho * escala));
          canvas.height = Math.max(1, Math.round(alto * escala));
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
          const soportaWebp = canvas.toDataURL('image/webp').startsWith('data:image/webp');
          const tipo = soportaWebp ? 'image/webp' : 'image/jpeg';
          canvas.toBlob(blob => {
            if (!blob) return reject(new Error('No se pudo comprimir la imagen'));
            const base = (file.name || 'imagen').replace(/\.[^.]+$/, '');
            const nombre = `${base}.${tipo === 'image/webp' ? 'webp' : 'jpg'}`;
            resolve(new File([blob], nombre, { type: tipo }));
          }, tipo, 0.85);
        } catch {
          reject(new Error('No se pudo procesar esta foto. Usa otra imagen o conviértela a JPG.'));
        }
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function previewDishImage() {
  const input = document.getElementById('dish-image');
  const preview = document.getElementById('dish-image-preview');
  const hint = document.getElementById('dish-image-hint');
  if (!input || !preview) return;
  const file = input.files && input.files[0];
  if (!file) {
    preview.style.display = 'none';
    preview.removeAttribute('src');
    if (hint) hint.textContent = 'Se comprime en el navegador (WebP). Si no eliges imagen se usará el placeholder.';
    return;
  }
  const reader = new FileReader();
  reader.onload = (ev) => {
    preview.src = ev.target.result;
    preview.style.display = 'block';
  };
  reader.readAsDataURL(file);
  if (hint) hint.textContent = file.name;
}

function resetDishImage() {
  const input = document.getElementById('dish-image');
  const preview = document.getElementById('dish-image-preview');
  const hint = document.getElementById('dish-image-hint');
  if (input) input.value = '';
  if (preview) { preview.style.display = 'none'; preview.removeAttribute('src'); }
  if (hint) hint.textContent = 'Se comprime en el navegador (WebP). Si no eliges imagen se usará el placeholder.';
}

/* =========================================================================
   Inventory (Insumos)
   ========================================================================= */
async function loadInventory() {
  await Promise.all([
    loadInsumos(),
    loadInsumoAlerts(),
    loadCategoriasInsumo(),
    loadUnidadesMedida(),
  ]);
}

async function loadCategoriasInsumo() {
  try {
    state.categoriasInsumo = await api('/inventario/categorias-insumo');
    renderInsumoCatFilters();
  } catch { state.categoriasInsumo = []; renderInsumoCatFilters(); }
}

async function loadUnidadesMedida() {
  try {
    state.unidadesMedida = await api('/inventario/unidades-medida');
  } catch { state.unidadesMedida = []; }
}

/* =========================================================================
   Importación inteligente de inventario
   ========================================================================= */
const EMPAQUES_IMPORTACION = [
  'cajilla', 'caja', 'cajon', 'saco', 'fardo', 'bulto', 'cubeta',
  'dispensador', 'manojo', 'quintal', 'bandeja', 'canasta', 'pack', 'galon',
];

function normImportacion(valor) {
  return String(valor ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function openImportarInventario() {
  state.importacionActual = null;
  const archivo = document.getElementById('importar-archivo');
  if (archivo) archivo.value = '';
  actualizarNombreArchivoImportacion();
  const carga = document.getElementById('importar-carga-panel');
  if (carga) carga.style.display = '';
  const revision = document.getElementById('importar-revision-panel');
  if (revision) revision.style.display = 'none';
  document.getElementById('modal-importar-inventario')?.classList.add('show');
  cargarImportacionesHistorial();
}

function closeImportarInventario() {
  document.getElementById('modal-importar-inventario')?.classList.remove('show');
}

function actualizarNombreArchivoImportacion() {
  const archivo = document.getElementById('importar-archivo')?.files?.[0];
  const nombre = document.getElementById('importar-archivo-nombre');
  if (nombre) nombre.textContent = archivo ? archivo.name : 'Elegir archivo…';
}

async function analizarImportacion() {
  const archivo = document.getElementById('importar-archivo')?.files?.[0];
  if (!archivo) {
    showToast('Elige primero un archivo para analizar.', 'error');
    return;
  }
  const boton = document.getElementById('btn-analizar-importacion');
  const textoOriginal = boton?.textContent;
  if (boton) {
    boton.disabled = true;
    boton.textContent = 'Analizando…';
  }
  try {
    const datos = new FormData();
    datos.append('archivo', archivo);
    const lote = await api('/inventario/importaciones/analizar', { method: 'POST', body: datos });
    renderImportacionRevision(lote);
    const total = (lote.detalles || []).length;
    showToast(`Se detectaron ${total} artículo${total === 1 ? '' : 's'}. Revisa antes de aplicar.`);
  } catch {
  } finally {
    if (boton) {
      boton.disabled = false;
      boton.textContent = textoOriginal || 'Analizar archivo';
    }
  }
}

function renderImportacionRevision(lote) {
  state.importacionActual = lote;
  const carga = document.getElementById('importar-carga-panel');
  if (carga) carga.style.display = 'none';
  const revision = document.getElementById('importar-revision-panel');
  if (revision) revision.style.display = '';
  renderImportacionResumen(lote);
  renderImportacionFilas(lote);
  const aplicada = lote.estado === 'APLICADA';
  const aplicar = document.getElementById('btn-aplicar-importacion');
  if (aplicar) aplicar.style.display = aplicada ? 'none' : '';
  const descartar = document.getElementById('btn-descartar-importacion');
  if (descartar) descartar.textContent = aplicada ? 'Cerrar' : 'Descartar';
}

function renderImportacionResumen(lote) {
  const contenedor = document.getElementById('importar-resumen');
  if (!contenedor) return;
  const resumen = lote.resumen || {};
  const detalles = lote.detalles || [];
  const contar = (accion) => detalles.filter(d => d.accion === accion).length;
  const crear = resumen.crear ?? contar('CREAR');
  const actualizar = resumen.actualizar ?? contar('ACTUALIZAR');
  const omitir = resumen.omitir ?? contar('OMITIR');
  const conPrecio = resumen.con_precio ?? detalles.filter(
    d => d.precio_unitario !== null || d.precio_total !== null
  ).length;

  const chips = [
    `<span class="importar-chip importar-chip-total">${detalles.length} fila${detalles.length === 1 ? '' : 's'}</span>`,
    `<span class="importar-chip importar-chip-crear">${crear} nuevo${crear === 1 ? '' : 's'}</span>`,
    `<span class="importar-chip importar-chip-actualizar">${actualizar} por actualizar</span>`,
    `<span class="importar-chip importar-chip-omitir">${omitir} omitida${omitir === 1 ? '' : 's'}</span>`,
    `<span class="importar-chip importar-chip-precio">${conPrecio} con precio</span>`,
  ];
  if ((resumen.categorias_nuevas || []).length) {
    chips.push(
      `<span class="importar-chip importar-chip-nuevo" title="Se crearán al aplicar">` +
      `Categorías nuevas: ${resumen.categorias_nuevas.map(escHtml).join(', ')}</span>`
    );
  }
  if ((resumen.empaques_nuevos || []).length) {
    chips.push(
      `<span class="importar-chip importar-chip-nuevo" title="Se crearán al aplicar">` +
      `Empaques nuevos: ${resumen.empaques_nuevos.map(escHtml).join(', ')}</span>`
    );
  }
  if (lote.modelo_ia) {
    chips.push(`<span class="importar-chip importar-chip-ia">IA: ${escHtml(lote.modelo_ia)}</span>`);
  }
  if (lote.estado === 'APLICADA') {
    chips.push('<span class="importar-chip importar-chip-ok">Aplicada al inventario</span>');
  }

  contenedor.innerHTML =
    `<p class="importar-archivo-meta">${escHtml(lote.nombre_archivo)} · ` +
    `${formatearFechaImportacion(lote.creada_en)}</p>` +
    chips.join('');
}

function renderImportacionFilas(lote) {
  const tbody = document.getElementById('importar-tabla-body');
  if (!tbody) return;
  const detalles = lote.detalles || [];
  const soloLectura = lote.estado === 'APLICADA';
  const bloqueado = soloLectura ? ' disabled' : '';
  const unidades = state.unidadesMedida || [];

  if (!detalles.length) {
    tbody.innerHTML = '<tr><td colspan="10" class="importar-vacio">No se detectaron filas.</td></tr>';
    return;
  }

  const numero = (valor) => (valor === null || valor === undefined ? '' : valor);

  tbody.innerHTML = detalles.map((detalle) => {
    const opcionesUnidad = ['<option value="">—</option>'].concat(
      unidades.map(u => {
        const seleccionado = u.id === detalle.unidad_medida_id ? ' selected' : '';
        return `<option value="${u.id}"${seleccionado}>${escHtml(u.nombre)}</option>`;
      })
    ).join('');
    const acciones = [
      ['CREAR', 'Crear'],
      ['ACTUALIZAR', 'Actualizar'],
      ['OMITIR', 'Omitir'],
    ].map(([valor, etiqueta]) => {
      const seleccionado = (detalle.accion || 'OMITIR') === valor ? ' selected' : '';
      return `<option value="${valor}"${seleccionado}>${etiqueta}</option>`;
    }).join('');
    const existente = detalle.insumo_nombre
      ? `<span class="importar-existente" title="${detalle.accion === 'ACTUALIZAR' ? 'Se actualizará este insumo' : 'Posible coincidencia; elige Actualizar solo si es el mismo artículo'}">${detalle.accion === 'ACTUALIZAR' ? 'Actualizar: ' : 'Posible: '}${escHtml(detalle.insumo_nombre)}</span>`
      : '';
    const nota = detalle.notas
      ? `<span class="importar-nota" title="${escHtml(detalle.notas)}">⚠</span>`
      : '';
    const categoria = detalle.categoria_nombre || detalle.categoria_texto || '';
    const omitida = (detalle.accion || '') === 'OMITIR' ? ' importar-fila-omitida' : '';

    return `
      <tr data-detalle-id="${detalle.id}" data-stock-minimo="${numero(detalle.stock_minimo)}" class="importar-fila${omitida}">
        <td class="importar-fila-num">${detalle.fila}</td>
        <td>
          <input type="text" class="importar-input importar-nombre" maxlength="100"
                 value="${escHtml(detalle.nombre_detectado)}"${bloqueado}>
          ${existente}${nota}
        </td>
        <td><input type="number" class="importar-input importar-cantidad" min="0" step="0.01"
                   value="${numero(detalle.cantidad)}"${bloqueado}></td>
        <td><select class="importar-input importar-unidad"${bloqueado}>${opcionesUnidad}</select></td>
        <td><input type="text" class="importar-input importar-empaque" list="importar-empaques-datalist"
                   maxlength="50" value="${escHtml(empaqueTextoImportacion(detalle))}"${bloqueado}></td>
        <td><input type="number" class="importar-input importar-factor" min="0" step="0.01"
                   value="${numero(detalle.factor_empaque)}"${bloqueado}></td>
        <td><input type="number" class="importar-input importar-precio-unit" min="0" step="0.01"
                   value="${numero(detalle.precio_unitario)}"${bloqueado}></td>
        <td><input type="number" class="importar-input importar-precio-total" min="0" step="0.01"
                   value="${numero(detalle.precio_total)}"${bloqueado}></td>
        <td><input type="text" class="importar-input importar-categoria" list="importar-categorias-datalist"
                   maxlength="50" value="${escHtml(categoria)}"${bloqueado}></td>
        <td><select class="importar-input importar-accion-select"${bloqueado}>${acciones}</select></td>
      </tr>`;
  }).join('');

  renderImportacionDatalists();
}

function empaqueTextoImportacion(detalle) {
  const unidades = state.unidadesMedida || [];
  if (detalle.unidad_empaque_id) {
    const unidad = unidades.find(u => u.id === detalle.unidad_empaque_id);
    if (unidad) return unidad.nombre;
  }
  if (detalle.factor_empaque && detalle.factor_empaque > 1) {
    return detalle.unidad_empaque_nombre || detalle.unidad_texto || '';
  }
  const texto = normImportacion(detalle.unidad_texto);
  if (texto && EMPAQUES_IMPORTACION.includes(texto)) return detalle.unidad_texto;
  return '';
}

function renderImportacionDatalists() {
  const categorias = document.getElementById('importar-categorias-datalist');
  if (categorias) {
    categorias.innerHTML = (state.categoriasInsumo || [])
      .map(c => `<option value="${escHtml(c.nombre)}"></option>`)
      .join('');
  }
  const empaques = document.getElementById('importar-empaques-datalist');
  if (empaques) {
    const nombres = new Set((state.unidadesMedida || []).map(u => u.nombre));
    EMPAQUES_IMPORTACION.forEach(nombre => {
      nombres.add(nombre.charAt(0).toUpperCase() + nombre.slice(1));
    });
    empaques.innerHTML = Array.from(nombres).sort()
      .map(nombre => `<option value="${escHtml(nombre)}"></option>`)
      .join('');
  }
}

function marcarFilaImportacion(select) {
  const fila = select.closest('tr');
  if (!fila) return;
  fila.classList.toggle('importar-fila-omitida', select.value === 'OMITIR');
}

function colectarDetallesImportacion() {
  const filas = Array.from(document.querySelectorAll('#importar-tabla-body tr[data-detalle-id]'));
  const unidades = state.unidadesMedida || [];
  const categorias = state.categoriasInsumo || [];

  const numero = (valor) => {
    if (valor === null || valor === undefined || String(valor).trim() === '') return null;
    const n = Number(valor);
    return Number.isFinite(n) ? n : null;
  };

  return filas.map((fila) => {
    const nombre = (fila.querySelector('.importar-nombre')?.value || '').trim();
    const empaqueTexto = (fila.querySelector('.importar-empaque')?.value || '').trim();
    const categoriaTexto = (fila.querySelector('.importar-categoria')?.value || '').trim();

    const empaque = empaqueTexto
      ? unidades.find(
          u => normImportacion(u.nombre) === normImportacion(empaqueTexto)
            || normImportacion(u.abreviatura) === normImportacion(empaqueTexto)
        )
      : null;
    const categoria = categoriaTexto
      ? categorias.find(c => normImportacion(c.nombre) === normImportacion(categoriaTexto))
      : null;

    return {
      id: Number(fila.dataset.detalleId),
      accion: fila.querySelector('.importar-accion-select')?.value || 'OMITIR',
      nombre,
      cantidad: numero(fila.querySelector('.importar-cantidad')?.value) ?? 0,
      unidad_medida_id: numero(fila.querySelector('.importar-unidad')?.value),
      unidad_empaque_id: empaque ? empaque.id : null,
      unidad_empaque_nombre: empaque ? null : (empaqueTexto || null),
      factor_empaque: numero(fila.querySelector('.importar-factor')?.value),
      precio_unitario: numero(fila.querySelector('.importar-precio-unit')?.value),
      precio_total: numero(fila.querySelector('.importar-precio-total')?.value),
      categoria_id: categoria ? categoria.id : null,
      categoria_nombre: categoria ? null : (categoriaTexto || null),
      stock_minimo: numero(fila.dataset.stockMinimo),
    };
  });
}

async function aplicarImportacion() {
  const lote = state.importacionActual;
  if (!lote) return;
  const detalles = colectarDetallesImportacion();
  if (!detalles.length) {
    showToast('No hay filas para aplicar.', 'error');
    return;
  }
  const sinNombre = detalles.find(d => d.accion !== 'OMITIR' && !d.nombre);
  if (sinNombre) {
    showToast('Todas las filas activas necesitan el nombre del artículo.', 'error');
    return;
  }
  const activas = detalles.filter(d => d.accion !== 'OMITIR').length;
  if (!activas) {
    showToast('Todas las filas están marcadas como Omitir.', 'error');
    return;
  }
  const confirmado = confirm(
    `Se aplicarán ${activas} fila${activas === 1 ? '' : 's'} al inventario y se registrarán ` +
    'movimientos de entrada. Esta acción no se puede deshacer. ¿Continuar?'
  );
  if (!confirmado) return;

  const boton = document.getElementById('btn-aplicar-importacion');
  const textoOriginal = boton?.textContent;
  if (boton) {
    boton.disabled = true;
    boton.textContent = 'Aplicando…';
  }
  try {
    const resultado = await api(`/inventario/importaciones/${lote.id}/aplicar`, {
      method: 'POST',
      body: JSON.stringify({ detalles }),
    });
    showToast(
      `Importación aplicada: ${resultado.creadas} creados, ` +
      `${resultado.actualizadas} actualizados, ${resultado.omitidas} omitidos.`,
      'success',
      6000
    );
    state.importacionActual = null;
    closeImportarInventario();
    await Promise.all([loadInventory(), cargarImportacionesHistorial()]);
  } catch {
  } finally {
    if (boton) {
      boton.disabled = false;
      boton.textContent = textoOriginal || 'Aplicar al inventario';
    }
  }
}

async function descartarImportacion() {
  const lote = state.importacionActual;
  if (!lote || lote.estado === 'APLICADA') {
    state.importacionActual = null;
    closeImportarInventario();
    return;
  }
  if (!confirm('¿Descartar esta importación? El inventario no se modificará.')) return;
  try {
    await api(`/inventario/importaciones/${lote.id}`, { method: 'DELETE' });
    showToast('Importación descartada.');
    state.importacionActual = null;
    closeImportarInventario();
    cargarImportacionesHistorial();
  } catch {
  }
}

async function cargarImportacionesHistorial() {
  try {
    state.importacionesHistorial = await api('/inventario/importaciones/');
  } catch {
    state.importacionesHistorial = [];
  }
  renderImportacionesHistorial();
}

function formatearFechaImportacion(valor) {
  if (!valor) return '';
  const fecha = new Date(String(valor).replace(' ', 'T'));
  if (Number.isNaN(fecha.getTime())) return String(valor);
  return fecha.toLocaleDateString('es-NI', { day: '2-digit', month: 'short', year: 'numeric' });
}

function renderImportacionesHistorial() {
  const contenedor = document.getElementById('importar-historial');
  if (!contenedor) return;
  const lotes = state.importacionesHistorial || [];
  if (!lotes.length) {
    contenedor.innerHTML = '<p class="importar-vacio">Todavía no hay importaciones registradas.</p>';
    return;
  }
  const estados = {
    APLICADA: { clase: 'ok', texto: 'Aplicada' },
    REVISION: { clase: 'revision', texto: 'En revisión' },
    ANALIZANDO: { clase: 'proceso', texto: 'Analizando' },
    ERROR: { clase: 'error', texto: 'Error' },
  };

  contenedor.innerHTML = lotes.map((lote) => {
    const resumen = lote.resumen || {};
    const estado = estados[lote.estado] || { clase: 'proceso', texto: lote.estado };
    const detalle = lote.estado === 'APLICADA'
      ? `${resumen.creadas ?? 0} creados · ${resumen.actualizadas ?? 0} actualizados`
      : `${resumen.filas ?? 0} fila${resumen.filas === 1 ? '' : 's'}`;
    const eliminar = lote.estado !== 'APLICADA'
      ? `<button type="button" class="importar-historial-del" title="Descartar"
                 onclick="descartarImportacionHistorial(${lote.id}, event)">✕</button>`
      : '';
    return `
      <div class="importar-historial-item">
        <button type="button" class="importar-historial-main" onclick="abrirImportacionHistorial(${lote.id})">
          <span class="importar-historial-nombre">${escHtml(lote.nombre_archivo)}</span>
          <span class="importar-historial-meta">${formatearFechaImportacion(lote.creada_en)} · ${detalle}</span>
        </button>
        <span class="importar-estado importar-estado-${estado.clase}">${estado.texto}</span>
        ${eliminar}
      </div>`;
  }).join('');
}

async function abrirImportacionHistorial(id) {
  try {
    const lote = await api(`/inventario/importaciones/${id}`);
    renderImportacionRevision(lote);
  } catch {
  }
}

async function descartarImportacionHistorial(id, event) {
  event?.stopPropagation();
  if (!confirm('¿Descartar esta importación? El inventario no se modificará.')) return;
  try {
    await api(`/inventario/importaciones/${id}`, { method: 'DELETE' });
    showToast('Importación descartada.');
    if (state.importacionActual?.id === id) {
      state.importacionActual = null;
      closeImportarInventario();
    }
    cargarImportacionesHistorial();
  } catch {
  }
}

function renderInsumoCatFilters() {
  const container = document.getElementById('insumo-cat-filters');
  if (!container) return;
  const cats = state.categoriasInsumo;
  let html = `<button class="chip ${state.activeInsumoCatFilter === null ? 'active' : ''} px-4 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap" data-cat="all" role="tab" aria-selected="${state.activeInsumoCatFilter === null}" onclick="applyInsumoFilter(null)">Todas <span class="chip-count" data-count-for="all">(0)</span></button>`;
  html += cats.map(c =>
    `<button class="chip ${state.activeInsumoCatFilter === c.id ? 'active' : ''} px-4 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap" data-cat="${c.id}" role="tab" aria-selected="${state.activeInsumoCatFilter === c.id}" onclick="applyInsumoFilter(${c.id})">${getCategoryEmoji(c.nombre)} ${c.nombre} <span class="chip-count" data-count-for="${c.id}">(0)</span></button>`
  ).join('');
  container.innerHTML = html;
  aplicarContadoresInsumo();
}

function aplicarContadoresInsumo() {
  const cats = state.categoriasInsumo || [];
  const items = state.insumos || [];
  const setContador = (key, n) => {
    document.querySelectorAll(`#insumo-cat-filters [data-count-for="${key}"]`).forEach(el => { el.textContent = `(${n})`; });
  };
  setContador('all', items.length);
  cats.forEach(c => setContador(c.id, items.filter(i => i.categoria_id === c.id).length));
}

function applyInsumoFilter(catId) {
  state.activeInsumoCatFilter = catId;
  renderInsumoCatFilters();
  const filtered = catId === null
    ? state.insumos
    : state.insumos.filter(i => i.categoria_id === catId);
  renderInsumos(filtered);
}

async function loadInsumos() {
  try {
    state.insumos = await api('/inventario/insumos');
    applyInsumoFilter(state.activeInsumoCatFilter);
  } catch { renderInsumos([]); }
}

async function loadInsumoAlerts() {
  try {
    state.insumoAlerts = await api('/inventario/insumos/alertas');
    renderAlerts(state.insumoAlerts);
  } catch { renderAlerts([]); }
}

function toggleStockAlerts() {
  state.stockAlertsOpen = !state.stockAlertsOpen;
  renderAlerts(state.insumoAlerts || []);
}

function renderAlerts(alerts) {
  const strip = document.getElementById('stock-alerts');
  if (!strip) return;
  if (!alerts || alerts.length === 0) {
    strip.innerHTML = '<div class="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs sm:text-sm font-semibold w-full min-w-0"><span class="material-symbols-outlined shrink-0 text-[16px] text-emerald-600">verified</span><span class="min-w-0">Todo en orden — no hay alertas de stock</span></div>';
    return;
  }
  const abierto = !!state.stockAlertsOpen;
  const filas = alerts.map(a => {
    const agotado = Number(a.cantidad_actual) <= 0;
    const icono = agotado ? 'error' : 'warning';
    const colorIcono = agotado ? 'text-brand-coral' : 'text-amber-600';
    return `
    <div class="flex items-center gap-2 px-2.5 py-2 rounded-lg cursor-pointer bg-white border border-amber-200 text-amber-900 text-xs sm:text-sm font-semibold transition active:scale-[0.98] w-full min-w-0" onclick="openStockModal(${a.id})" title="Ajustar stock de ${escHtml(a.nombre)}">
      <span class="material-symbols-outlined shrink-0 text-[16px] ${colorIcono}">${icono}</span>
      <span class="min-w-0 truncate">${escHtml(a.nombre)} — ${a.cantidad_actual} ${escHtml(a.unidad_medida)} (mín: ${a.stock_minimo})</span>
    </div>`;
  }).join('');
  strip.innerHTML = `
    <div class="rounded-xl border border-amber-200 bg-amber-50 w-full min-w-0 overflow-hidden">
      <button type="button" class="w-full flex items-center gap-2 px-3 py-2.5 text-amber-900 text-xs sm:text-sm font-semibold text-left" aria-expanded="${abierto}" aria-controls="stock-alerts-list" onclick="toggleStockAlerts()">
        <span class="material-symbols-outlined shrink-0 text-[16px] text-amber-600">warning</span>
        <span class="min-w-0 flex-1">${alerts.length} insumo${alerts.length === 1 ? '' : 's'} con stock crítico</span>
        <span class="shrink-0 text-[11px] font-bold uppercase tracking-wide text-amber-600">${abierto ? 'Ocultar' : 'Ver detalle'}</span>
        <span class="material-symbols-outlined shrink-0 text-[18px] text-amber-600 transition-transform ${abierto ? 'rotate-180' : ''}">expand_more</span>
      </button>
      <div id="stock-alerts-list" class="px-2 pb-2 space-y-1.5 max-h-72 overflow-y-auto ${abierto ? '' : 'hidden'}">${filas}</div>
    </div>`;
}

function insumoTint(catNombre = '') {
  const n = (catNombre || '').toLowerCase();
  if (/carne|pollo|res|cerdo|pescado|marisco/.test(n)) return { bg: '#FFE8E3', color: '#C54320', icon: 'set_meal' };
  if (/abarrote|grano|arroz|aceite|enlatado/.test(n)) return { bg: '#FFF4D6', color: '#B45309', icon: 'package_2' };
  if (/l[áa]cteo|leche|queso|crema/.test(n)) return { bg: '#D6F5F8', color: '#005226', icon: 'liquid' };
  if (/veget|fruta|verdura|lechuga|cebolla|tomate/.test(n)) return { bg: '#DCFCE7', color: '#15803D', icon: 'eco' };
  if (/condiment|especia|sal|salsa/.test(n)) return { bg: '#F1F5F9', color: '#475569', icon: 'spa' };
  if (/bebida|jugo|gaseosa/.test(n)) return { bg: '#E0F2FE', color: '#0369A1', icon: 'local_cafe' };
  return { bg: '#E0F2FE', color: '#0369A1', icon: 'inventory_2' };
}

function renderInsumos(insumos) {
  const grid = document.getElementById('insumo-grid');
  if (!grid) return;
  if (!insumos || insumos.length === 0) {
    grid.innerHTML = '<p class="text-center text-slate-400 text-sm p-8 col-span-full">No hay insumos registrados</p>';
    return;
  }
  grid.innerHTML = insumos.map(i => {
    const pct = parseFloat(i.stock_minimo) > 0
      ? Math.min((parseFloat(i.cantidad_actual) / parseFloat(i.stock_minimo)) * 100, 100)
      : 100;
    const level = pct > 60 ? 'ok' : pct > 30 ? 'bajo' : 'crit';
    const barClass = level === 'ok' ? 'bar-ok' : level === 'bajo' ? 'bar-warn' : 'bar-crit';
    const badgeText = level === 'ok' ? 'OK' : level === 'bajo' ? 'BAJO' : 'CRÍTICO';
    const badgeCls = level === 'ok'
      ? 'bg-[#D6F5F8] text-[#005226]'
      : level === 'bajo'
        ? 'bg-amber-100 text-amber-700 border border-amber-300'
        : 'bg-[#FFE8E3] text-[#C54320] border border-[#C54320]/30';
    const tint = insumoTint(i.categoria_nombre);
    const catBadge = i.categoria_nombre
      ? `<span class="insumo-cat-badge" style="background:${tint.bg};color:${tint.color}">${getCategoryEmoji(i.categoria_nombre)} ${i.categoria_nombre}</span>`
      : '';
    return `
      <div class="data-card flex flex-col insumo-card animate-in">
        <div class="insumo-head" style="background:${tint.bg};color:${tint.color}">
          <span class="material-symbols-outlined">${tint.icon}</span>
          <span class="insumo-level ${badgeCls}">${badgeText}</span>
        </div>
        <div class="insumo-body">
          <span class="insumo-name truncate">${i.nombre}</span>
          ${catBadge}
          <div class="insumo-stock-labels">
            <span>Stock actual</span><span>Mín: ${i.stock_minimo} ${i.unidad_medida}</span>
          </div>
          <div class="stock-bar-track"><div class="stock-bar-fill ${barClass}" style="width:${pct}%"></div></div>
          <div class="insumo-footer">
            <span class="insumo-qty-${level}">${i.cantidad_actual} ${i.unidad_medida}</span>
            <button class="mgmt-icon-btn tune" onclick="openStockModal(${i.id})" title="Ajustar stock de ${i.nombre}">
              <span class="material-symbols-outlined">tune</span>
            </button>
          </div>
        </div>
      </div>`;
  }).join('');
}

/* --- Stock Modal --- */
function openStockModal(insumoId) {
  const insumo = state.insumos.find(i => i.id === insumoId);
  if (!insumo) return;

  document.getElementById('stock-insumo-id').value = insumo.id;
  document.getElementById('stock-detalles-insumo-id').value = insumo.id;
  document.getElementById('stock-insumo-unidad-base-id').value = insumo.unidad_medida_id;
  document.getElementById('stock-insumo-empaque-id').value = insumo.unidad_empaque_id || '';
  document.getElementById('stock-insumo-factor-empaque').value = insumo.factor_empaque || '';
  state._stockOriginalUnidadId = insumo.unidad_medida_id;
  document.getElementById('stock-info').innerHTML = `
    <div class="stock-info-name">${insumo.nombre}</div>
    <div class="stock-info-qty">${insumo.cantidad_actual} ${insumo.unidad_medida}</div>
    <div class="stock-info-unit">Mínimo: ${insumo.stock_minimo} ${insumo.unidad_medida}</div>`;
  document.getElementById('stock-qty').value = '';
  document.getElementById('stock-motivo').value = 'Ajuste de inventario';
  setStockType('ENTRADA');
  switchStockTab('movimiento');

  const movUnidadSel = document.getElementById('stock-mov-unidad');
  const baseUnit = state.unidadesMedida.find(u => u.id === insumo.unidad_medida_id);
  const sameType = state.unidadesMedida.filter(u => u.tipo_magnitud === (baseUnit?.tipo_magnitud || 'UNIDAD'));
  const empaqueId = insumo.unidad_empaque_id;
  const empaqueUnit = empaqueId ? state.unidadesMedida.find(u => u.id === empaqueId) : null;
  const opts = [];
  if (empaqueUnit && !sameType.some(u => u.id === empaqueUnit.id)) {
    opts.push(`<option value="${empaqueUnit.id}">${empaqueUnit.nombre} (${empaqueUnit.abreviatura}) [Empaque]</option>`);
  }
  movUnidadSel.innerHTML = opts.concat(sameType.map(u =>
    `<option value="${u.id}" ${u.id === insumo.unidad_medida_id ? 'selected' : ''}>${u.nombre} (${u.abreviatura})</option>`
  )).join('');
  document.getElementById('stock-conversion-preview').style.display = 'none';
  updateStockConversionPreview();

  const catSel = document.getElementById('stock-cat-select');
  catSel.innerHTML = '<option value="">Sin categoría</option>' +
    state.categoriasInsumo.map(c => `<option value="${c.id}" ${c.id === insumo.categoria_id ? 'selected' : ''}>${c.nombre}</option>`).join('');
  const unidadSel = document.getElementById('stock-unidad-select');
  unidadSel.innerHTML = state.unidadesMedida.map(u =>
    `<option value="${u.id}" ${u.id === insumo.unidad_medida_id ? 'selected' : ''}>${u.nombre} (${u.abreviatura})</option>`
  ).join('');
  document.getElementById('stock-minimo').value = insumo.stock_minimo ?? '';

  const empaqueSel = document.getElementById('stock-empaque-select');
  const candidates = baseUnit
    ? state.unidadesMedida.filter(u => u.id !== insumo.unidad_medida_id && (u.tipo_magnitud === baseUnit.tipo_magnitud || baseUnit.tipo_magnitud === 'PERSONALIZADO'))
    : state.unidadesMedida;
  empaqueSel.innerHTML = '<option value="">Sin empaque</option>' +
    candidates.map(u => `<option value="${u.id}" ${u.id === insumo.unidad_empaque_id ? 'selected' : ''}>${u.nombre} (${u.abreviatura})</option>`).join('');
  document.getElementById('stock-empaque-factor').value = insumo.factor_empaque ?? '';
  updateStockDetailsEmpaquePreview();

  document.getElementById('stock-cat-panel').style.display = 'none';
  document.getElementById('stock-unidad-panel').style.display = 'none';

  document.getElementById('modal-stock').classList.add('show');
}

function switchStockTab(tab) {
  document.querySelectorAll('#stock-tabs .period-tab').forEach(b => b.classList.toggle('active', b.dataset.stockTab === tab));
  document.getElementById('stock-tab-movimiento').style.display = tab === 'movimiento' ? '' : 'none';
  document.getElementById('stock-tab-detalles').style.display = tab === 'detalles' ? '' : 'none';
}

function setStockType(tipo) {
  document.getElementById('stock-entrada-btn').classList.toggle('active', tipo === 'ENTRADA');
  document.getElementById('stock-salida-btn').classList.toggle('active', tipo === 'SALIDA');
  updateStockConversionPreview();
}

function updateStockConversionPreview() {
  const preview = document.getElementById('stock-conversion-preview');
  const baseId = parseInt(document.getElementById('stock-insumo-unidad-base-id').value) || null;
  const selectedId = parseInt(document.getElementById('stock-mov-unidad').value) || null;
  const qty = parseFloat(document.getElementById('stock-qty').value) || 0;
  const tipo = document.getElementById('stock-entrada-btn').classList.contains('active') ? 'ENTRADA' : 'SALIDA';
  const insumo = state.insumos.find(i => i.id === parseInt(document.getElementById('stock-insumo-id').value));
  if (!baseId || !selectedId || selectedId === baseId || qty <= 0 || !insumo) {
    preview.style.display = 'none';
    return;
  }
  const movUnit = state.unidadesMedida.find(u => u.id === selectedId);
  const baseUnit = state.unidadesMedida.find(u => u.id === baseId);
  if (!movUnit || !baseUnit) { preview.style.display = 'none'; return; }
  const arrow = tipo === 'ENTRADA' ? '+' : '-';
  let convertedQty;
  if (insumo.unidad_empaque_id && selectedId === insumo.unidad_empaque_id && insumo.factor_empaque) {
    convertedQty = qty * insumo.factor_empaque;
    preview.textContent = `${arrow} ${qty} ${movUnit.nombre} = ${arrow}${convertedQty.toFixed(2)} ${baseUnit.abreviatura} en stock (factor empaque: ${insumo.factor_empaque})`;
  } else {
    const fromChain = movUnit.factor_conversion || 1;
    const toChain = baseUnit.factor_conversion || 1;
    convertedQty = qty * fromChain / toChain;
    preview.textContent = `${arrow} ${qty} ${movUnit.nombre} = ${arrow}${convertedQty.toFixed(2)} ${baseUnit.nombre} (${baseUnit.abreviatura}) en stock`;
  }
  preview.style.display = '';
}

function closeStockModal() {
  document.getElementById('modal-stock').classList.remove('show');
}

async function saveStock(e) {
  e.preventDefault();
  const insumoId = document.getElementById('stock-insumo-id').value;
  const tipoFinal = document.getElementById('stock-entrada-btn').classList.contains('active') ? 'ENTRADA' : 'SALIDA';
  const movUnidadId = parseInt(document.getElementById('stock-mov-unidad').value) || null;
  const baseId = parseInt(document.getElementById('stock-insumo-unidad-base-id').value) || null;
  const payload = {
    cantidad: parseFloat(document.getElementById('stock-qty').value),
    tipo: tipoFinal,
    motivo: document.getElementById('stock-motivo').value.trim() || 'Ajuste de inventario',
  };
  if (movUnidadId && movUnidadId !== baseId) {
    payload.unidad_medida_id = movUnidadId;
  }

  if (!payload.cantidad || payload.cantidad <= 0) {
    return showToast('Ingresa una cantidad válida', 'warning');
  }

  try {
    await api(`/inventario/insumos/${insumoId}/stock`, {
      method: 'PATCH', body: JSON.stringify(payload),
    });
    showToast(`Stock ${tipoFinal === 'ENTRADA' ? 'incrementado' : 'reducido'}`);
    closeStockModal();
    loadInventory();
  } catch { /* handled */ }
}

async function saveStockDetails(e) {
  e.preventDefault();
  const insumoId = document.getElementById('stock-detalles-insumo-id').value;
  const catVal = document.getElementById('stock-cat-select').value;
  const unidadVal = document.getElementById('stock-unidad-select').value;
  const minimoVal = document.getElementById('stock-minimo').value;
  const empaqueVal = document.getElementById('stock-empaque-select').value;
  const empaqueFactorVal = document.getElementById('stock-empaque-factor').value;
  const payload = {};
  if (catVal) payload.categoria_id = parseInt(catVal);
  if (unidadVal) payload.unidad_medida_id = parseInt(unidadVal);
  if (minimoVal !== '' && minimoVal !== null) payload.stock_minimo = parseFloat(minimoVal);
  if (empaqueVal) {
    payload.unidad_empaque_id = parseInt(empaqueVal);
    if (empaqueFactorVal) payload.factor_empaque = parseFloat(empaqueFactorVal);
  } else {
    payload.unidad_empaque_id = null;
    payload.factor_empaque = null;
  }

  if (Object.keys(payload).length === 0) {
    return showToast('No hay cambios para guardar', 'warning');
  }

  const origId = state._stockOriginalUnidadId;
  if (payload.unidad_medida_id && origId && payload.unidad_medida_id !== origId) {
    state._pendingStockPayload = payload;
    openUnitEquivModal(origId, payload.unidad_medida_id);
    return;
  }

  await _submitStockDetails(payload);
}

async function _submitStockDetails(payload) {
  const insumoId = document.getElementById('stock-detalles-insumo-id').value;
  try {
    await api(`/inventario/insumos/${insumoId}`, {
      method: 'PATCH', body: JSON.stringify(payload),
    });
    showToast('Detalles actualizados');
    closeStockModal();
    loadInventory();
  } catch { /* handled */ }
}

function openUnitEquivModal(oldUnitId, newUnitId) {
  const oldUnit = state.unidadesMedida.find(u => u.id === oldUnitId);
  const newUnit = state.unidadesMedida.find(u => u.id === newUnitId);
  if (!oldUnit || !newUnit) {
    _submitStockDetails(state._pendingStockPayload);
    return;
  }
  document.getElementById('unit-equiv-question').textContent =
    `¿Cuántas ${newUnit.nombre} hay en 1 ${oldUnit.nombre}?`;
  document.getElementById('unit-equiv-hint').textContent =
    `Ejemplo: si 1 ${oldUnit.nombre} = 5 ${newUnit.nombre}, escriba 5`;
  document.getElementById('unit-equiv-factor').value = '';
  document.getElementById('modal-unit-equiv').classList.add('show');
  document.getElementById('unit-equiv-factor').focus();
}

function closeUnitEquivModal() {
  document.getElementById('modal-unit-equiv').classList.remove('show');
  state._pendingStockPayload = null;
}

function cancelUnitEquiv() {
  const payload = state._pendingStockPayload;
  closeUnitEquivModal();
  if (payload && payload.unidad_medida_id) {
    const origId = state._stockOriginalUnidadId;
    const sel = document.getElementById('stock-unidad-select');
    if (sel && origId) sel.value = origId;
  }
}

async function confirmUnitEquiv() {
  const factor = parseFloat(document.getElementById('unit-equiv-factor').value);
  if (!factor || factor <= 0) {
    return showToast('Ingrese un factor de conversión válido', 'warning');
  }
  const payload = state._pendingStockPayload;
  closeUnitEquivModal();
  if (!payload) return;
  payload.factor_conversion_unidad = factor;
  await _submitStockDetails(payload);
}

function updateStockDetailsEmpaquePreview() {
  const preview = document.getElementById('stock-details-empaque-preview');
  const helper = document.getElementById('stock-details-empaque-helper');
  const factorGroup = document.getElementById('stock-empaque-factor-group');
  const section = document.getElementById('stock-empaque-section');
  const empaqueId = parseInt(document.getElementById('stock-empaque-select')?.value) || null;
  const factor = parseFloat(document.getElementById('stock-empaque-factor')?.value) || 0;
  const insumoId = parseInt(document.getElementById('stock-detalles-insumo-id')?.value) || null;
  const insumo = insumoId ? state.insumos.find(i => i.id === insumoId) : null;
  const baseId = parseInt(document.getElementById('stock-unidad-select')?.value) || null;
  const baseUnit = baseId ? state.unidadesMedida.find(u => u.id === baseId) : null;

  if (!empaqueId) {
    if (factorGroup) factorGroup.style.display = 'none';
    if (preview) preview.style.display = 'none';
    if (helper) helper.style.display = 'none';
    return;
  }
  if (factorGroup) factorGroup.style.display = '';
  if (!factor || !insumo || !baseUnit) {
    if (preview) preview.style.display = 'none';
    if (helper) helper.style.display = 'none';
    return;
  }
  const empaqueUnit = state.unidadesMedida.find(u => u.id === empaqueId);
  if (!empaqueUnit) { preview.style.display = 'none'; if (helper) helper.style.display = 'none'; return; }
  preview.textContent = `1 ${empaqueUnit.nombre} de ${insumo.nombre} equivale a ${factor} ${baseUnit.abreviatura}`;
  preview.style.display = '';
  helper.textContent = `💡 Configuración: 1 ${empaqueUnit.nombre} equivale a ${factor} ${baseUnit.nombre} en inventario.`;
  helper.style.display = '';
}

/* --- Stock Detalles — Gear Subpanels --- */
function toggleStockCatPanel() {
  const p = document.getElementById('stock-cat-panel');
  p.style.display = p.style.display === 'none' ? 'block' : 'none';
}

async function guardarStockCategoriaInsumo() {
  const nombre = document.getElementById('stock-cat-nombre').value.trim();
  if (!nombre) return showToast('Ingresa el nombre', 'warning');
  try {
    await api('/inventario/categorias-insumo', { method: 'POST', body: JSON.stringify({ nombre }) });
    document.getElementById('stock-cat-nombre').value = '';
    await loadCategoriasInsumo();
    const sel = document.getElementById('stock-cat-select');
    const insumoId = parseInt(document.getElementById('stock-detalles-insumo-id').value);
    const insumo = state.insumos.find(i => i.id === insumoId);
    sel.innerHTML = '<option value="">Sin categoría</option>' +
      state.categoriasInsumo.map(c => `<option value="${c.id}" ${insumo && c.id === insumo.categoria_id ? 'selected' : ''}>${c.nombre}</option>`).join('');
    document.getElementById('stock-cat-panel').style.display = 'none';
    showToast('Categoría creada');
  } catch { /* handled */ }
}

function toggleStockUnidadPanel() {
  const p = document.getElementById('stock-unidad-panel');
  p.style.display = p.style.display === 'none' ? 'block' : 'none';
}

async function guardarStockUnidadMedida() {
  const nombre = document.getElementById('stock-unidad-nombre').value.trim();
  const abreviatura = document.getElementById('stock-unidad-abrev').value.trim();
  if (!nombre) return showToast('Ingresa el nombre', 'warning');
  if (!abreviatura) return showToast('Ingresa la abreviatura', 'warning');
  try {
    await api('/inventario/unidades-medida', { method: 'POST', body: JSON.stringify({ nombre, abreviatura }) });
    document.getElementById('stock-unidad-nombre').value = '';
    document.getElementById('stock-unidad-abrev').value = '';
    await loadUnidadesMedida();
    const sel = document.getElementById('stock-unidad-select');
    const insumoId = parseInt(document.getElementById('stock-detalles-insumo-id').value);
    const insumo = state.insumos.find(i => i.id === insumoId);
    sel.innerHTML = state.unidadesMedida.map(u =>
      `<option value="${u.id}" ${insumo && u.id === insumo.unidad_medida_id ? 'selected' : ''}>${u.nombre} (${u.abreviatura})</option>`
    ).join('');
    document.getElementById('stock-unidad-panel').style.display = 'none';
    showToast('Unidad creada');
  } catch { /* handled */ }
}

/* --- Insumo Modal --- */
function openNewInsumoModal() {
  document.getElementById('insumo-form').reset();
  document.getElementById('insumo-qty').value = '0';
  document.getElementById('insumo-min').value = '5';
  populateUnidadSelect();
  populateInsumoEmpaqueSelect();
  populateCatInsumoSelect();
  document.getElementById('insumo-empaque-factor').disabled = true;
  document.getElementById('insumo-empaque-preview').style.display = 'none';
  document.getElementById('unidad-panel').style.display = 'none';
  document.getElementById('cat-insumo-panel').style.display = 'none';
  document.getElementById('modal-insumo').classList.add('show');
}

function populateUnidadSelect() {
  const sel = document.getElementById('insumo-unit');
  sel.innerHTML = state.unidadesMedida.map(u =>
    `<option value="${u.id}">${u.nombre} (${u.abreviatura})</option>`
  ).join('');
}

function populateCatInsumoSelect() {
  const sel = document.getElementById('insumo-cat');
  sel.innerHTML = '<option value="">Sin categoría</option>' +
    state.categoriasInsumo.map(c => `<option value="${c.id}">${c.nombre}</option>`).join('');
}

function populateInsumoEmpaqueSelect() {
  const sel = document.getElementById('insumo-empaque-unit');
  const baseId = parseInt(document.getElementById('insumo-unit')?.value) || null;
  const baseUnit = baseId ? state.unidadesMedida.find(u => u.id === baseId) : null;
  const candidates = baseUnit
    ? state.unidadesMedida.filter(u => u.id !== baseId && (u.tipo_magnitud === baseUnit.tipo_magnitud || baseUnit.tipo_magnitud === 'PERSONALIZADO'))
    : state.unidadesMedida;
  sel.innerHTML = '<option value="">Sin empaque</option>' +
    candidates.map(u => `<option value="${u.id}">${u.nombre} (${u.abreviatura})</option>`).join('');
}

function updateInsumoEmpaquePreview() {
  const preview = document.getElementById('insumo-empaque-preview');
  const helper = document.getElementById('insumo-empaque-helper');
  const factorInput = document.getElementById('insumo-empaque-factor');
  const factorGroup = document.getElementById('insumo-empaque-factor-group');
  const empaqueId = parseInt(document.getElementById('insumo-empaque-unit').value) || null;
  const factor = parseFloat(document.getElementById('insumo-empaque-factor').value) || 0;
  const insumoNombre = document.getElementById('insumo-name').value.trim() || 'este insumo';
  const baseId = parseInt(document.getElementById('insumo-unit')?.value) || null;
  const baseUnit = baseId ? state.unidadesMedida.find(u => u.id === baseId) : null;
  factorInput.disabled = !empaqueId;
  if (factorGroup) factorGroup.style.display = empaqueId ? '' : 'none';
  if (!empaqueId || factor <= 0 || !baseUnit) {
    preview.style.display = 'none';
    if (helper) helper.style.display = 'none';
    return;
  }
  const empaqueUnit = state.unidadesMedida.find(u => u.id === empaqueId);
  if (!empaqueUnit) { preview.style.display = 'none'; if (helper) helper.style.display = 'none'; return; }
  preview.textContent = `1 ${empaqueUnit.nombre} de ${insumoNombre} equivale a ${factor} ${baseUnit.abreviatura}`;
  preview.style.display = '';
  helper.textContent = `💡 Configuración: 1 ${empaqueUnit.nombre} equivale a ${factor} ${baseUnit.nombre} en inventario.`;
  helper.style.display = '';
}

function closeInsumoModal() {
  document.getElementById('modal-insumo').classList.remove('show');
}

async function saveInsumo(e) {
  e.preventDefault();
  const payload = {
    nombre: document.getElementById('insumo-name').value.trim(),
    cantidad_actual: parseFloat(document.getElementById('insumo-qty').value) || 0,
    unidad_medida_id: parseInt(document.getElementById('insumo-unit').value),
    categoria_id: parseInt(document.getElementById('insumo-cat').value) || null,
    stock_minimo: parseFloat(document.getElementById('insumo-min').value) || 5,
  };
  const empaqueId = parseInt(document.getElementById('insumo-empaque-unit').value) || null;
  const empaqueFactor = parseFloat(document.getElementById('insumo-empaque-factor').value) || null;
  if (empaqueId && empaqueFactor && empaqueFactor > 0) {
    payload.unidad_empaque_id = empaqueId;
    payload.factor_empaque = empaqueFactor;
  }
  if (!payload.nombre) return showToast('Ingresa el nombre del insumo', 'warning');
  if (!payload.unidad_medida_id) return showToast('Selecciona una unidad de medida', 'warning');

  try {
    await api('/inventario/insumos', { method: 'POST', body: JSON.stringify(payload) });
    showToast('Insumo creado');
    closeInsumoModal();
    loadInventory();
  } catch { /* handled */ }
}

/* --- Categoría Insumo Subpanel --- */
function toggleCatInsumoPanel() {
  const panel = document.getElementById('cat-insumo-panel');
  panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
  if (panel.style.display === 'block') renderCatInsumoList();
}

function renderCatInsumoList() {
  const list = document.getElementById('cat-insumo-list');
  list.innerHTML = state.categoriasInsumo.map(c =>
    `<div class="inline-list-item">
      <span>${c.nombre}</span>
      <button type="button" class="btn-delete-inline" onclick="eliminarCategoriaInsumo(${c.id})" title="Eliminar">✕</button>
    </div>`
  ).join('') || '<span style="font-size:12px;color:var(--text-muted);">No hay categorías</span>';
}

async function guardarCategoriaInsumo() {
  const input = document.getElementById('new-cat-insumo-nombre');
  const nombre = input.value.trim();
  if (!nombre) return showToast('Ingresa el nombre', 'warning');
  try {
    await api('/inventario/categorias-insumo', { method: 'POST', body: JSON.stringify({ nombre }) });
    input.value = '';
    await loadCategoriasInsumo();
    populateCatInsumoSelect();
    renderCatInsumoList();
    showToast('Categoría creada');
  } catch { /* handled */ }
}

async function eliminarCategoriaInsumo(id) {
  if (!confirm('¿Eliminar esta categoría?')) return;
  try {
    await api(`/inventario/categorias-insumo/${id}`, { method: 'DELETE' });
    await loadCategoriasInsumo();
    populateCatInsumoSelect();
    renderCatInsumoList();
    loadInsumos();
  } catch { /* handled */ }
}

/* --- Unidad Medida Subpanel --- */
function toggleUnidadPanel() {
  const panel = document.getElementById('unidad-panel');
  panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
  if (panel.style.display === 'block') renderUnidadList();
}

function renderUnidadList() {
  const list = document.getElementById('unidad-list');
  list.innerHTML = state.unidadesMedida.map(u =>
    `<div class="inline-list-item">
      <span>${u.nombre} (${u.abreviatura})</span>
      <button type="button" class="btn-delete-inline" onclick="eliminarUnidadMedida(${u.id})" title="Eliminar">✕</button>
    </div>`
  ).join('') || '<span style="font-size:12px;color:var(--text-muted);">No hay unidades</span>';
}

async function guardarUnidadMedida() {
  const nombreInput = document.getElementById('new-unidad-nombre');
  const abrevInput = document.getElementById('new-unidad-abrev');
  const nombre = nombreInput.value.trim();
  const abreviatura = abrevInput.value.trim();
  if (!nombre) return showToast('Ingresa el nombre', 'warning');
  if (!abreviatura) return showToast('Ingresa la abreviatura', 'warning');
  try {
    await api('/inventario/unidades-medida', { method: 'POST', body: JSON.stringify({ nombre, abreviatura }) });
    nombreInput.value = '';
    abrevInput.value = '';
    await loadUnidadesMedida();
    populateUnidadSelect();
    renderUnidadList();
    showToast('Unidad creada');
  } catch { /* handled */ }
}

async function eliminarUnidadMedida(id) {
  if (!confirm('¿Eliminar esta unidad de medida?')) return;
  try {
    await api(`/inventario/unidades-medida/${id}`, { method: 'DELETE' });
    await loadUnidadesMedida();
    populateUnidadSelect();
    renderUnidadList();
    loadInsumos();
  } catch { /* handled */ }
}

/* =========================================================================
   Unidades de Medida — Gestión Completa (Modal)
   ========================================================================= */
function openUnidadesModal() {
  document.getElementById('unidades-list-panel').style.display = '';
  document.getElementById('unidades-form-panel').style.display = 'none';
  document.getElementById('unidades-modal-title').textContent = 'Unidades de Medida';
  renderUnidadesTable();
  document.getElementById('modal-unidades').classList.add('show');
}

function closeUnidadesModal() {
  document.getElementById('modal-unidades').classList.remove('show');
}

function renderUnidadesTable() {
  const tbody = document.getElementById('unidades-table-body');
  const units = state.unidadesMedida;
  if (!units || units.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="text-center text-muted" style="padding:24px;">No hay unidades registradas</td></tr>';
    return;
  }
  const magnitudIcons = { PESO: '⚖️', VOLUMEN: '🧪', UNIDAD: '📦', PERSONALIZADO: '✏️' };
  const unitsById = {};
  units.forEach(u => { unitsById[u.id] = u; });
  tbody.innerHTML = units.map(u => {
    const icon = magnitudIcons[u.tipo_magnitud] || '📦';
    const base = u.unidad_base_id ? (unitsById[u.unidad_base_id]?.nombre || '?') : '—';
    const factor = u.factor_conversion != null ? u.factor_conversion : '—';
    return `<tr>
      <td class="unidades-td-name">${u.nombre}</td>
      <td><span class="unidades-abrev-badge">${u.abreviatura}</span></td>
      <td><span class="unidades-mag-badge">${icon} ${u.tipo_magnitud}</span></td>
      <td>${base}</td>
      <td>${factor}</td>
      <td>
        <button class="icon-btn-sm" onclick="openEditUnidadForm(${u.id})" title="Editar">✏️</button>
        <button class="icon-btn-sm" onclick="eliminarUnidadCompleta(${u.id})" title="Eliminar">🗑️</button>
      </td>
    </tr>`;
  }).join('');
}

function openCreateUnidadForm() {
  document.getElementById('unidad-edit-id').value = '';
  document.getElementById('unidad-form-nombre').value = '';
  document.getElementById('unidad-form-abrev').value = '';
  document.getElementById('unidad-form-magnitud').value = 'UNIDAD';
  document.getElementById('unidad-form-derivada').checked = false;
  document.getElementById('unidad-conversion-fields').style.display = 'none';
  document.getElementById('unidad-form-base').innerHTML = '<option value="">Seleccionar base...</option>';
  document.getElementById('unidad-form-factor').value = '';
  document.getElementById('unidad-conversion-preview').textContent = '';
  document.getElementById('unidades-modal-title').textContent = 'Nueva Unidad';
  document.getElementById('unidades-list-panel').style.display = 'none';
  document.getElementById('unidades-form-panel').style.display = '';
}

function openEditUnidadForm(id) {
  const unit = state.unidadesMedida.find(u => u.id === id);
  if (!unit) return;
  document.getElementById('unidad-edit-id').value = id;
  document.getElementById('unidad-form-nombre').value = unit.nombre;
  document.getElementById('unidad-form-abrev').value = unit.abreviatura;
  document.getElementById('unidad-form-magnitud').value = unit.tipo_magnitud;
  const hasBase = !!unit.unidad_base_id;
  document.getElementById('unidad-form-derivada').checked = hasBase;
  document.getElementById('unidad-conversion-fields').style.display = hasBase ? '' : 'none';
  populateUnidadBaseSelect(unit.tipo_magnitud, unit.unidad_base_id);
  document.getElementById('unidad-form-factor').value = unit.factor_conversion != null ? unit.factor_conversion : '';
  document.getElementById('unidades-modal-title').textContent = 'Editar Unidad';
  document.getElementById('unidades-list-panel').style.display = 'none';
  document.getElementById('unidades-form-panel').style.display = '';
  updateConversionPreview();
}

function populateUnidadBaseSelect(magnitud, selectedId) {
  const sel = document.getElementById('unidad-form-base');
  const excludeId = parseInt(document.getElementById('unidad-edit-id').value) || null;
  const sameType = state.unidadesMedida.filter(u => u.tipo_magnitud === magnitud && u.id !== excludeId);
  const candidates = (magnitud === 'PERSONALIZADO' || sameType.length === 0)
    ? state.unidadesMedida.filter(u => u.id !== excludeId)
    : sameType;
  const hint = magnitud === 'PERSONALIZADO'
    ? 'Todas las unidades disponibles'
    : sameType.length === 0
      ? 'No hay otras unidades de esta magnitud'
      : '';
  sel.innerHTML = `<option value="">${hint || 'Seleccionar base...'}</option>` +
    candidates
      .map(u => `<option value="${u.id}" ${u.id === selectedId ? 'selected' : ''}>${u.nombre} (${u.abreviatura}) [${u.tipo_magnitud}]</option>`)
      .join('');
}

function toggleUnidadDerivada() {
  const checked = document.getElementById('unidad-form-derivada').checked;
  document.getElementById('unidad-conversion-fields').style.display = checked ? '' : 'none';
  if (checked) {
    const magnitud = document.getElementById('unidad-form-magnitud').value;
    populateUnidadBaseSelect(magnitud, null);
  }
  updateConversionPreview();
}

function updateConversionPreview() {
  const preview = document.getElementById('unidad-conversion-preview');
  const derivada = document.getElementById('unidad-form-derivada').checked;
  if (!derivada) { preview.textContent = ''; return; }
  const nombre = document.getElementById('unidad-form-nombre').value.trim();
  const abrev = document.getElementById('unidad-form-abrev').value.trim();
  const factor = document.getElementById('unidad-form-factor').value;
  const baseId = parseInt(document.getElementById('unidad-form-base').value) || null;
  const baseUnit = baseId ? state.unidadesMedida.find(u => u.id === baseId) : null;
  if (!nombre || !factor || !baseUnit) {
    preview.textContent = 'Completa nombre, factor y unidad base para ver la vista previa.';
    return;
  }
  preview.textContent = `1 ${nombre} (${abrev || '?'}) = ${factor} ${baseUnit.nombre} (${baseUnit.abreviatura})`;
}

async function saveUnidadFormCompleta() {
  const id = document.getElementById('unidad-edit-id').value || null;
  const nombre = document.getElementById('unidad-form-nombre').value.trim();
  const abreviatura = document.getElementById('unidad-form-abrev').value.trim();
  const tipo_magnitud = document.getElementById('unidad-form-magnitud').value;
  const derivada = document.getElementById('unidad-form-derivada').checked;
  const factor = parseFloat(document.getElementById('unidad-form-factor').value) || null;
  const baseId = parseInt(document.getElementById('unidad-form-base').value) || null;

  if (!nombre) return showToast('Ingresa el nombre', 'warning');
  if (!abreviatura) return showToast('Ingresa la abreviatura', 'warning');
  if (derivada && !baseId) return showToast('Selecciona una unidad base', 'warning');
  if (derivada && !factor) return showToast('Ingresa el factor de conversión', 'warning');

  const body = { nombre, abreviatura, tipo_magnitud };
  if (derivada) {
    body.unidad_base_id = baseId;
    body.factor_conversion = factor;
  } else {
    body.unidad_base_id = null;
    body.factor_conversion = null;
  }

  try {
    if (id) {
      await api(`/inventario/unidades-medida/${id}`, { method: 'PUT', body: JSON.stringify(body) });
      showToast('Unidad actualizada');
    } else {
      await api('/inventario/unidades-medida', { method: 'POST', body: JSON.stringify(body) });
      showToast('Unidad creada');
    }
    await loadUnidadesMedida();
    populateUnidadSelect();
    openUnidadesModal();
  } catch { /* handled by api() */ }
}

async function eliminarUnidadCompleta(id) {
  const unit = state.unidadesMedida.find(u => u.id === id);
  if (!confirm(`¿Eliminar la unidad "${unit?.nombre || id}"?`)) return;
  try {
    await api(`/inventario/unidades-medida/${id}`, { method: 'DELETE' });
    await loadUnidadesMedida();
    populateUnidadSelect();
    renderUnidadesTable();
    showToast('Unidad eliminada');
  } catch { /* handled */ }
}

/* =========================================================================
   Personal & Nómina
   ========================================================================= */
async function loadPersonal() {
  try {
    const [empleados, usuarios] = await Promise.all([
      api('/personal/empleados'),
      api('/personal/usuarios'),
    ]);
    state.empleados = empleados;
    state.usuarios = usuarios;
    renderPersonalTable(empleados, usuarios);
  } catch { renderPersonalTable([]); }
  syncMassTurnoButton();
}

async function toggleEmpleadosBaja() {
  const panel = document.getElementById('empleados-baja-panel');
  const button = document.getElementById('btn-toggle-empleados-baja');
  const visible = panel.style.display !== 'none';
  panel.style.display = visible ? 'none' : '';
  button.setAttribute('aria-expanded', String(!visible));
  if (!visible) await loadEmpleadosBaja();
}

async function loadEmpleadosBaja() {
  const content = document.getElementById('empleados-baja-content');
  content.innerHTML = '<p class="p-6 text-center text-sm text-slate-500">Cargando historial…</p>';
  try {
    const empleados = await api('/personal/empleados/bajas');
    renderEmpleadosBaja(empleados);
  } catch {
    content.innerHTML = '<p class="p-6 text-center text-sm text-slate-500">No se pudo cargar el historial. Intenta actualizar.</p>';
  }
}

function fechaLaboralTexto(fecha) {
  if (!fecha) return 'No registrada';
  const [anio, mes, dia] = fecha.split('-').map(Number);
  if (!anio || !mes || !dia) return 'No registrada';
  return new Date(anio, mes - 1, dia).toLocaleDateString('es-NI');
}

function tiempoLaboradoTexto(fechaIngreso, fechaBaja) {
  if (!fechaIngreso || !fechaBaja) return 'No disponible';
  const [anioInicio, mesInicio, diaInicio] = fechaIngreso.split('-').map(Number);
  const [anioFin, mesFin, diaFin] = fechaBaja.split('-').map(Number);
  const inicio = Date.UTC(anioInicio, mesInicio - 1, diaInicio);
  const fin = Date.UTC(anioFin, mesFin - 1, diaFin);
  if (![inicio, fin].every(Number.isFinite) || fin < inicio) return 'No disponible';

  let totalMeses = (anioFin - anioInicio) * 12 + mesFin - mesInicio;
  const fechaConMeses = cantidad => {
    const indiceMes = mesInicio - 1 + cantidad;
    const anio = anioInicio + Math.floor(indiceMes / 12);
    const mes = indiceMes % 12;
    const ultimoDia = new Date(Date.UTC(anio, mes + 1, 0)).getUTCDate();
    return Date.UTC(anio, mes, Math.min(diaInicio, ultimoDia));
  };
  while (totalMeses > 0 && fechaConMeses(totalMeses) > fin) totalMeses -= 1;
  const anios = Math.floor(totalMeses / 12);
  const meses = totalMeses % 12;
  const dias = Math.round((fin - fechaConMeses(totalMeses)) / 86400000);

  const partes = [];
  if (anios) partes.push(`${anios} año${anios === 1 ? '' : 's'}`);
  if (meses) partes.push(`${meses} mes${meses === 1 ? '' : 'es'}`);
  if (dias || partes.length === 0) partes.push(`${dias} día${dias === 1 ? '' : 's'}`);
  return partes.join(', ');
}

function renderEmpleadosBaja(empleados) {
  const content = document.getElementById('empleados-baja-content');
  const resumen = document.getElementById('empleados-baja-resumen');
  resumen.textContent = `${empleados.length} empleado${empleados.length === 1 ? '' : 's'} · fechas y salario mensual conservados al dar de baja`;
  if (!empleados.length) {
    content.innerHTML = '<p class="p-6 text-center text-sm text-slate-500">No hay empleados dados de baja.</p>';
    return;
  }

  content.innerHTML = `
    <table class="employee-table w-full text-sm min-w-[850px]">
      <thead><tr>
        <th>Empleado</th><th>Puesto</th><th>Fecha de contratación</th>
        <th>Fecha de baja</th><th>Tiempo trabajado</th><th>Paga mensual</th>
      </tr></thead>
      <tbody>${empleados.map(empleado => {
        const salarioHistorico = empleado.salario_base_al_baja != null;
        const salario = salarioHistorico
          ? empleado.salario_base_al_baja
          : empleado.salario_base;
        const salarioNota = salarioHistorico
          ? 'Al dar de baja'
          : 'Referencia actual · baja antigua';
        const puesto = empleado.puesto?.nombre || '—';
        return `<tr>
          <td class="font-semibold">${escHtml(`${empleado.nombre} ${empleado.apellido}`)}</td>
          <td>${escHtml(puesto)}</td>
          <td>${fechaLaboralTexto(empleado.fecha_ingreso)}</td>
          <td>${fechaLaboralTexto(empleado.fecha_baja)}</td>
          <td>${tiempoLaboradoTexto(empleado.fecha_ingreso, empleado.fecha_baja)}</td>
          <td class="whitespace-nowrap">
            <span class="font-bold">C$${parseFloat(salario || 0).toFixed(2)}</span>
            <span class="block text-xs text-slate-500">${salarioNota}</span>
          </td>
        </tr>`;
      }).join('')}</tbody>
    </table>`;
}

const EMP_AVATAR_TINTS = [
  ['#F1E246', '#5b400C'], ['#F1E246', '#006b33'], ['#F1E246', '#C54320'],
  ['#5b400C', '#F1E246'], ['#006b33', '#F1E246'], ['#C54320', '#F1E246'],
];

function empIniciales(nombre, apellido) {
  return (((nombre || '')?.[0] || '') + ((apellido || '')?.[0] || '')).toUpperCase() || '?';
}

function empRolMeta(puesto) {
  const n = (puesto || '').toLowerCase();
  if (n.includes('admin')) return { emoji: '🛡️', cls: 'badge-rol-admin' };
  if (n.includes('coci')) return { emoji: '🍳', cls: 'badge-rol-cocina' };
  if (n.includes('caj') || n.includes('cont')) return { emoji: '🧾', cls: 'badge-rol-caja' };
  if (n.includes('mes')) return { emoji: '🤵', cls: 'badge-rol-mesero' };
  if (n.includes('ger')) return { emoji: '📊', cls: 'badge-rol-ger' };
  return { emoji: '👤', cls: 'badge-rol-default' };
}

function renderPersonalTable(empleados, usuarios) {
  const container = document.getElementById('personal-table-container');
  const userMap = {};
  (usuarios || []).forEach(u => { userMap[u.empleado_id] = u; });

  if (!empleados || empleados.length === 0) {
    container.innerHTML = `
      <div class="p-10 text-center">
        <span class="material-symbols-outlined text-[40px] text-slate-300">groups</span>
        <p class="mt-3 text-sm font-semibold text-slate-500">No hay empleados registrados</p>
        <p class="text-xs text-slate-400 mt-1">Usa "Agregar Empleado" para comenzar</p>
      </div>`;
    return;
  }

  const totalActivos = empleados.filter(e => e.activo).length;
  const planilla = empleados.reduce((s, e) => s + parseFloat(e.salario_base || e.puesto?.salario_base || 0), 0);

  container.innerHTML = `
    <div class="flex items-center justify-between px-4 py-3 border-b border-slate-100">
      <div>
        <h3 class="font-display text-base font-extrabold text-brand-navy leading-none">Directorio de Empleados</h3>
        <p class="text-xs text-slate-500 mt-1">${empleados.length} empleados · ${totalActivos} activos</p>
      </div>
      <span class="inline-flex items-center gap-1 h-8 px-3 rounded-full bg-[#E8F1F1] text-[12px] font-bold text-[#005226]">
        <span class="material-symbols-outlined text-[15px]">payments</span> Planilla C$${planilla.toFixed(2)}
      </span>
    </div>
    <div class="overflow-x-auto">
      <table id="personal-table" class="employee-table w-full text-sm min-w-[820px]">
        <thead>
          <tr>
            <th>Empleado</th>
            <th>Puesto</th>
            <th>Salario</th>
            <th>Teléfono</th>
            <th>Correo</th>
            <th>Acciones</th>
          </tr>
        </thead>
        <tbody>
          ${empleados.map((e, i) => {
            const user = userMap[e.id];
            const nombreCompleto = `${e.nombre} ${e.apellido}`;
            const nq = nombreCompleto.replace(/'/g, "\\'");
            const username = user?.username || '';
            const [aviB, aviF] = EMP_AVATAR_TINTS[i % EMP_AVATAR_TINTS.length];
            const rol = empRolMeta(e.puesto?.nombre);
            const subtitulo = [e.cedula_identidad, username].filter(Boolean).join(' · ');
            const salario = parseFloat(e.salario_base || e.puesto?.salario_base || 0).toFixed(2);
            return `
            <tr>
              <td>
                <div class="flex items-center gap-3">
                  <span class="emp-avatar shrink-0" style="background:${aviB};color:${aviF};">${empIniciales(e.nombre, e.apellido)}</span>
                  <div class="min-w-0">
                    <div class="flex items-center gap-2">
                      <span class="font-bold text-slate-800 truncate">${nombreCompleto}</span>
                      <span class="emp-status ${e.activo ? 'emp-status-activo' : 'emp-status-inactivo'}">${e.activo ? 'Activo' : 'Inactivo'}</span>
                    </div>
                    ${subtitulo ? `<p class="text-xs text-slate-400 truncate">${subtitulo}</p>` : ''}
                  </div>
                </div>
              </td>
              <td><span class="emp-rol-badge ${rol.cls}">${rol.emoji} ${e.puesto?.nombre || '—'}</span></td>
              <td class="salary-cell text-[#0F3B66] font-bold whitespace-nowrap">C$${salario}</td>
              <td class="whitespace-nowrap">${e.telefono || '—'}</td>
              <td class="whitespace-nowrap">${!tienePermiso('personal_gestionar') ? 'Restringido' : e.email ? escHtml(e.email) : '<span class="text-slate-400">Sin correo</span>'}</td>
              <td>
                <div class="flex items-center gap-1.5">
                  <button class="emp-action emp-slate admin-only" data-permiso="personal_gestionar" title="Editar correo de ${nombreCompleto}" onclick="openEditarEmailEmpleado(${e.id})"><span class="material-symbols-outlined">mail</span></button>
                  <button class="emp-action emp-turq" title="Ver nómina de ${nombreCompleto}" onclick="openNominaModal(${e.id}, '${nq}')"><span class="material-symbols-outlined">payments</span></button>
                  <button class="emp-action emp-sky" title="Ver asistencias de ${nombreCompleto}" onclick="openAsistenciasModal(${e.id}, '${nq}')"><span class="material-symbols-outlined">history</span></button>
                  ${user ? `<button class="emp-action emp-slate" title="Restablecer contraseña de ${username}" onclick="openResetPasswordModal(${user.id}, '${user.username}')"><span class="material-symbols-outlined">key</span></button>` : ''}
                  ${user ? `<button class="emp-action emp-amber admin-only" title="Avisos push de ${nombreCompleto}" onclick="openAvisosUsuarioModal(${user.id}, '${nq}')"><span class="material-symbols-outlined">notifications</span></button>` : ''}
                  ${user ? `<button class="emp-action emp-slate admin-only" data-permiso="permisos_gestionar" title="Permisos de ${nombreCompleto}" onclick="openPermisosUsuarioModal(${user.id}, '${nq}', '${user.rol}')"><span class="material-symbols-outlined">shield_person</span></button>` : ''}
                  ${user ? `<button class="emp-action emp-danger admin-only" title="Eliminar usuario de ${nombreCompleto}" onclick="openEliminarUsuarioModal(${user.id}, '${user.username}', '${nq}')"><span class="material-symbols-outlined">delete</span></button>` : ''}
                  ${user && user.rol === 'Vendedor' ? `
                  <button class="btn-toggle-turno ${user.turno_habilitado ? 'active text-emerald-600 bg-emerald-50' : 'inactive text-slate-400 bg-slate-100'} admin-only p-1.5 rounded-lg transition-colors" data-id="${user.id}" data-enabled="${user.turno_habilitado ? 'true' : 'false'}" title="${user.turno_habilitado ? 'Deshabilitar Turno' : 'Habilitar Turno'} de ${nombreCompleto}">
                    <span class="material-symbols-outlined text-lg leading-none block">${user.turno_habilitado ? 'toggle_on' : 'toggle_off'}</span>
                  </button>` : ''}
                  <button class="emp-action emp-danger admin-only ${e.activo ? '' : 'is-disabled'}" title="Dar de baja" onclick="openEliminarEmpleadoModal(${e.id})"><span class="material-symbols-outlined">person_off</span></button>
                </div>
              </td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>`;
  applyRoleRestrictions();
}

/* -------------------------------------------------------------------------
   Habilitación Dinámica de Turno (vendedores)
   ------------------------------------------------------------------------- */

function syncMassTurnoButton() {
  const btn = document.getElementById('btn-toggle-all-turnos');
  if (!btn) return;
  const vendedores = (state.usuarios || []).filter(u => u.rol === 'Vendedor');
  const total = vendedores.length;
  const habilitados = vendedores.filter(u => u.turno_habilitado).length;
  const todosHabilitados = total > 0 && habilitados === total;
  btn.dataset.enabled = String(todosHabilitados);
  btn.querySelector('.material-symbols-outlined').textContent = todosHabilitados ? 'toggle_off' : 'toggle_on';
  const label = btn.querySelector('span:last-child');
  if (label) {
    label.textContent = todosHabilitados
      ? 'Deshabilitar Turnos de Todos'
      : `Habilitar Turnos (${habilitados}/${total})`;
  }
}

function nombreUsuarioVendedor(usuarioId) {
  const usu = (state.usuarios || []).find(u => u.id === usuarioId);
  if (!usu) return `usuario #${usuarioId}`;
  const emp = (state.empleados || []).find(e => e.id === usu.empleado_id);
  const nombre = emp ? `${emp.nombre || ''} ${emp.apellido || ''}`.trim() : '';
  return nombre ? `${nombre} (${usu.username})` : usu.username;
}

async function toggleTurnoMasivo() {
  const btn = document.getElementById('btn-toggle-all-turnos');
  if (!btn) return;
  const next = btn.dataset.enabled !== 'true';
  if (!next) {
    const vendedores = (state.usuarios || []).filter(u => u.rol === 'Vendedor');
    const ok = confirm(
      `Se deshabilitará el turno de TODOS los meseros (${vendedores.length}).\n\n` +
      '• Los que tengan un turno abierto verán su salida registrada automáticamente.\n' +
      '• No podrán iniciar turno ni mantener la sesión abierta.\n\n' +
      '¿Deseas continuar?'
    );
    if (!ok) return;
  }
  btn.disabled = true;
  try {
    const res = await api('/personal/usuarios/turno-masivo', {
      method: 'PATCH',
      body: JSON.stringify({ turno_habilitado: next }),
    });
    (state.usuarios || []).forEach(u => {
      if (u.rol === 'Vendedor') u.turno_habilitado = next;
    });
    renderPersonalTable(state.empleados, state.usuarios);
    syncMassTurnoButton();
    const cerrados = res.turnos_cerrados || 0;
    if (next) {
      showToast(`Turnos habilitados para ${res.actualizados || 0} meseros`, 'success');
    } else {
      showToast(
        `Turno deshabilitado para ${res.actualizados || 0} meseros` +
        (cerrados ? ` — ${cerrados} turno(s) activo(s) se cerraron automáticamente` : ''),
        'error',
        cerrados ? 7000 : 3000,
      );
    }
  } catch { /* handled by api() */ } finally { btn.disabled = false; }
}

async function toggleTurnoUsuario(usuarioId, habilitar) {
  if (!habilitar) {
    const ok = confirm(
      `Se deshabilitará el turno de ${nombreUsuarioVendedor(usuarioId)}.\n\n` +
      '• Si tiene un turno abierto, su salida se registrará automáticamente.\n' +
      '• No podrá iniciar turno ni mantener la sesión abierta.\n\n' +
      '¿Deseas continuar?'
    );
    if (!ok) return;
  }
  try {
    const res = await api(`/personal/usuarios/${usuarioId}/turno`, {
      method: 'PATCH',
      body: JSON.stringify({ turno_habilitado: habilitar }),
    });
    const usuario = res.usuario || res;
    const usu = (state.usuarios || []).find(u => u.id === usuarioId);
    if (usu) usu.turno_habilitado = usuario.turno_habilitado;
    renderPersonalTable(state.empleados, state.usuarios);
    syncMassTurnoButton();
    const cerrados = res.turnos_cerrados || 0;
    if (habilitar) {
      showToast('Turno habilitado — el mesero ya puede iniciar su turno', 'success');
    } else {
      showToast(
        'Turno deshabilitado' +
        (cerrados ? ` — su turno activo se cerró automáticamente (${cerrados})` : ''),
        'error',
        cerrados ? 7000 : 3000,
      );
    }
  } catch { /* handled by api() */ }
}

let nominaModalEmpleadoId = null;

function openNominaModal(empleadoId, nombre) {
  nominaModalEmpleadoId = empleadoId;
  state.nominaActual = null;
  document.getElementById('nomina-employee-name').textContent = nombre;
  document.getElementById('nomina-fecha-inicio').value = '';
  document.getElementById('nomina-fecha-fin').value = '';
  const preset = document.getElementById('nomina-preset-dias');
  if (preset) preset.value = '';
  document.getElementById('nomina-result').style.display = 'none';
  actualizarHintNomina();
  document.getElementById('modal-nomina').classList.add('show');
  loadNominaHistorial(empleadoId);
}

function closeNominaModal() {
  document.getElementById('modal-nomina').classList.remove('show');
  nominaModalEmpleadoId = null;
  state.nominaActual = null;
}

function hoyISOLocal() {
  const hoy = new Date();
  const mes = String(hoy.getMonth() + 1).padStart(2, '0');
  const dia = String(hoy.getDate()).padStart(2, '0');
  return `${hoy.getFullYear()}-${mes}-${dia}`;
}

function diasNominaSeleccionados() {
  const inicio = document.getElementById('nomina-fecha-inicio').value;
  const fin = document.getElementById('nomina-fecha-fin').value;
  if (!inicio || !fin) return 0;
  return Math.round(
    (new Date(`${fin}T00:00:00`) - new Date(`${inicio}T00:00:00`)) / 86400000
  ) + 1;
}

function actualizarHintNomina() {
  const hint = document.getElementById('nomina-rango-hint');
  if (!hint) return;

  const dias = diasNominaSeleccionados();
  if (dias === 0) {
    hint.textContent = 'Elige las fechas o un atajo de días.';
    return;
  }
  if (dias < 0) {
    hint.textContent = '⚠️ La fecha fin no puede ser anterior a la fecha inicio.';
    return;
  }

  const emp = (state.empleados || []).find(e => e.id === nominaModalEmpleadoId);
  const mensual = emp ? parseFloat(emp.salario_base || emp.puesto?.salario_base || 0) : 0;
  const etiquetaDias = `${dias} día${dias === 1 ? '' : 's'}`;
  if (mensual > 0) {
    const diario = mensual / 30;
    hint.textContent =
      `${etiquetaDias} × C$${diario.toFixed(2)}/día = C$${(diario * dias).toFixed(2)} de salario base (mensual / 30)`;
  } else {
    hint.textContent = `${etiquetaDias} · el salario base se prorratea por día (mensual / 30)`;
  }
}

function aplicarPresetDiasNomina(valor) {
  const dias = parseInt(valor, 10);
  if (!dias) {
    actualizarHintNomina();
    return;
  }
  const fin = hoyISOLocal();
  document.getElementById('nomina-fecha-fin').value = fin;
  document.getElementById('nomina-fecha-inicio').value = desplazarFecha(fin, -(dias - 1));
  actualizarHintNomina();
}

/* =========================================================================
   Dar de Baja Empleado (borrado lógico con autorización por contraseña)
   ========================================================================= */
let eliminarEmpleadoId = null;

function openEliminarEmpleadoModal(empleadoId) {
  eliminarEmpleadoId = empleadoId;
  const emp = (state.empleados || []).find(x => x.id === empleadoId);
  const nombre = emp ? `${emp.nombre} ${emp.apellido}` : `#${empleadoId}`;
  document.getElementById('baja-empleado-nombre').textContent = nombre;
  const pw = document.getElementById('baja-empleado-password');
  pw.value = '';
  document.getElementById('confirm-eliminar-empleado').disabled = false;
  document.getElementById('modal-eliminar-empleado').classList.add('show');
  setTimeout(() => pw.focus(), 80);
}

function closeEliminarEmpleadoModal() {
  document.getElementById('modal-eliminar-empleado').classList.remove('show');
  eliminarEmpleadoId = null;
}

async function confirmEliminarEmpleado() {
  if (!eliminarEmpleadoId) return;
  const pw = document.getElementById('baja-empleado-password');
  if (!pw.value) return showToast('Ingresa tu contraseña para autorizar', 'warning');
  const btn = document.getElementById('confirm-eliminar-empleado');
  btn.disabled = true;
  try {
    await api(`/personal/empleados/${eliminarEmpleadoId}`, {
      method: 'DELETE',
      body: JSON.stringify({ password: pw.value }),
    });
    showToast('Empleado dado de baja correctamente');
    closeEliminarEmpleadoModal();
    await loadPersonal();
    if (document.getElementById('empleados-baja-panel')?.style.display !== 'none') {
      await loadEmpleadosBaja();
    }
  } catch (e) {
    pw.focus();
    pw.select();
  } finally {
    btn.disabled = false;
  }
}

/* =========================================================================
   Eliminar Usuario (físico o archivo con liberación de username)
   ========================================================================= */
let eliminarUsuarioId = null;

function openEliminarUsuarioModal(usuarioId, username, nombreEmpleado) {
  eliminarUsuarioId = usuarioId;
  document.getElementById('eliminar-usuario-nombre').textContent = nombreEmpleado || `#${usuarioId}`;
  document.getElementById('eliminar-usuario-username').textContent = username || '';
  const pw = document.getElementById('eliminar-usuario-password');
  pw.value = '';
  document.getElementById('confirm-eliminar-usuario').disabled = false;
  document.getElementById('modal-eliminar-usuario').classList.add('show');
  setTimeout(() => pw.focus(), 80);
}

function closeEliminarUsuarioModal() {
  document.getElementById('modal-eliminar-usuario').classList.remove('show');
  eliminarUsuarioId = null;
}

async function confirmEliminarUsuario() {
  if (!eliminarUsuarioId) return;
  const pw = document.getElementById('eliminar-usuario-password');
  if (!pw.value) return showToast('Ingresa tu contraseña para autorizar', 'warning');
  const btn = document.getElementById('confirm-eliminar-usuario');
  btn.disabled = true;
  try {
    const res = await api(`/personal/usuarios/${eliminarUsuarioId}`, {
      method: 'DELETE',
      body: JSON.stringify({ password: pw.value }),
    });
    showToast(res?.mensaje || 'Usuario procesado correctamente');
    closeEliminarUsuarioModal();
    loadPersonal();
  } catch (e) {
    pw.focus();
    pw.select();
  } finally {
    btn.disabled = false;
  }
}

async function calcularNomina() {
  const fechaInicio = document.getElementById('nomina-fecha-inicio').value;
  const fechaFin = document.getElementById('nomina-fecha-fin').value;

  if (!fechaInicio || !fechaFin) return showToast('Selecciona ambas fechas', 'warning');
  if (fechaFin < fechaInicio) return showToast('La fecha fin no puede ser anterior a la fecha inicio', 'warning');
  if (!nominaModalEmpleadoId) return showToast('Error: no se identificó el empleado', 'error');

  const btn = document.getElementById('btn-calcular-nomina');
  btn.disabled = true;
  btn.textContent = '⏳ Calculando…';

  const buildBody = (recalcular) => JSON.stringify({
    empleado_id: nominaModalEmpleadoId,
    fecha_inicio: fechaInicio,
    fecha_fin: fechaFin,
    recalcular,
  });

  const finalizarCalculo = (result, mensaje) => {
    state.nominaActual = result;
    renderNominaResult(result);
    showToast(mensaje, 'success');
    loadNominaHistorial(nominaModalEmpleadoId);
  };

  try {
    const result = await api('/nomina/calcular', {
      method: 'POST',
      silent: true,
      body: buildBody(false),
    });
    finalizarCalculo(result, 'Nómina calculada con éxito');
  } catch (e) {
    const msg = (e && e.message) || '';
    if (!/Ya existe nómina registrada/.test(msg)) {
      showToast(msg || 'Error al calcular nómina', 'error');
      return;
    }
    if (!confirm('Ya existe un registro para este periodo. ¿Deseas recalcular los montos con el esquema actual?')) {
      return;
    }
    btn.textContent = '⏳ Recalculando…';
    try {
      const result = await api('/nomina/calcular', {
        method: 'POST',
        body: buildBody(true),
      });
      finalizarCalculo(result, `Nómina recalculada: C$${parseFloat(result.pago_neto).toFixed(2)}`);
    } catch { /* handled by api() */ }
  } finally {
    btn.disabled = false;
    btn.textContent = '🧮 Calcular Nómina';
  }
}

async function recalcularNominaRegistro(nominaId) {
  try {
    const result = await api(`/nomina/${nominaId}/recalcular`, { method: 'PUT' });
    if (state.nominaActual && state.nominaActual.id === result.id) {
      state.nominaActual = result;
      renderNominaResult(result);
    }
    showToast(`Nómina recalculada: C$${parseFloat(result.pago_neto).toFixed(2)}`, 'success');
    loadNominaHistorial(nominaModalEmpleadoId);
  } catch { /* handled by api() */ }
}

function renderNominaResult(data) {
  const resultDiv = document.getElementById('nomina-result');
  resultDiv.style.display = 'block';

  const diasPeriodo = Math.max(
    Math.round((new Date(`${data.fecha_fin}T00:00:00`) - new Date(`${data.fecha_inicio}T00:00:00`)) / 86400000) + 1,
    1
  );
  const salarioMensual = parseFloat(data.salario_base_mensual) || 0;
  const salarioDiarioPeriodo = salarioMensual / 30;
  document.getElementById('nomina-periodo-text').textContent =
    `${data.fecha_inicio} al ${data.fecha_fin} · ${diasPeriodo} día${diasPeriodo === 1 ? '' : 's'} · C$${salarioDiarioPeriodo.toFixed(2)}/día`;

  const base = parseFloat(data.salario_periodo_teorico ?? data.salario_quincenal_teorico);
  const tarifa = parseFloat(data.tarifa_hora_extra || (parseFloat(data.salario_base_mensual) / 240));
  const horasExtras = parseFloat(data.total_horas_extras);
  const montoExtras = parseFloat(data.pago_horas_extras);

  document.getElementById('nomina-salario-base').textContent = `C$${base.toFixed(2)}`;

  if (horasExtras > 0) {
    document.getElementById('nomina-horas-extras').textContent =
      `${horasExtras.toFixed(2)} h × C$${tarifa.toFixed(2)}/h`;
    document.getElementById('nomina-pago-extras').textContent = `C$${montoExtras.toFixed(2)}`;
  } else {
    document.getElementById('nomina-horas-extras').textContent = '0.00 h';
    document.getElementById('nomina-pago-extras').textContent = 'C$0.00';
  }

  const diasTrabajados = horasExtras > 0 ? 'Con horas' : '0 h';
  document.getElementById('nomina-asistencia-dias').textContent = `${horasExtras.toFixed(2)} h extra`;

  const adelantosRow = document.getElementById('nomina-adelantos-row');
  const adelantosDisplay = document.getElementById('nomina-adelantos-display');
  const totalAdelantos = parseFloat(data.total_adelantos || 0);
  if (totalAdelantos > 0) {
    adelantosRow.style.display = 'flex';
    adelantosDisplay.textContent = `-C$${totalAdelantos.toFixed(2)}`;
  } else {
    adelantosRow.style.display = 'none';
  }

  document.getElementById('nomina-neto-display').textContent =
    `C$${parseFloat(data.pago_neto).toFixed(2)}`;

  document.getElementById('nomina-detalle-panel').style.display = 'none';
  document.getElementById('nomina-detalle-content').innerHTML = '';

  const payBtn = document.getElementById('btn-pagar-nomina');
  if (data.estado === 'PAGADO') {
    payBtn.disabled = true;
    payBtn.textContent = '✅ Ya Pagado';
  } else {
    payBtn.disabled = false;
    payBtn.textContent = '💵 Registrar Pago';
  }
}

async function toggleNominaDetalle() {
  const panel = document.getElementById('nomina-detalle-panel');
  if (panel.style.display === 'block') {
    panel.style.display = 'none';
    return;
  }

  const data = state.nominaActual;
  if (!data) return;

  const content = document.getElementById('nomina-detalle-content');
  content.innerHTML = '<span style="color:color-mix(in srgb, #6b7280 var(--mix-ink-pct), var(--mix-ink-base));">Cargando detalle…</span>';
  panel.style.display = 'block';

  try {
    const asistencias = await api(
      `/asistencia/empleados/${data.empleado_id}/historial?fecha_inicio=${data.fecha_inicio}&fecha_fin=${data.fecha_fin}`
    );

    if (!asistencias || asistencias.length === 0) {
      content.innerHTML = '<span style="color:color-mix(in srgb, #6b7280 var(--mix-ink-pct), var(--mix-ink-base));">Sin registros en este período.</span>';
      return;
    }

    let totalHoras = 0;
    let diasTrabajados = 0;
    const rows = asistencias.map(a => {
      const entrada = new Date(a.hora_entrada_real);
      const salida = a.hora_salida_real ? new Date(a.hora_salida_real) : null;
      let horasTrabajadas = 0;
      if (salida) {
        horasTrabajadas = (salida - entrada) / 3600000;
        totalHoras += horasTrabajadas;
        diasTrabajados++;
      }
      const he = parseFloat(a.horas_extras || 0);
      const hNorm = Math.max(0, horasTrabajadas - he);
      const fecha = a.fecha;
      return `<div style="display:flex;justify-content:space-between;padding:3px 0;border-bottom:1px solid color-mix(in srgb, #e5e7eb var(--mix-border-pct), var(--mix-border-base));">
        <span>${fecha}</span>
        <span>${hNorm.toFixed(1)}h norm + ${he.toFixed(1)}h ext = ${horasTrabajadas.toFixed(1)}h</span>
      </div>`;
    }).join('');

    content.innerHTML = `
      <div style="display:flex;gap:16px;margin-bottom:8px;font-weight:600;">
        <span>Días trabajados: <b>${diasTrabajados}</b></span>
        <span>Total horas: <b>${totalHoras.toFixed(2)}h</b></span>
      </div>
      <div style="max-height:160px;overflow-y:auto;">${rows}</div>
    `;
  } catch {
    content.innerHTML = '<span style="color:color-mix(in srgb, #C54320 var(--mix-ink-pct), var(--mix-ink-base));">Error al cargar el detalle.</span>';
  }
}

async function pagarNomina() {
  if (!state.nominaActual) return showToast('No hay nómina seleccionada', 'error');

  const btn = document.getElementById('btn-pagar-nomina');
  btn.disabled = true;
  btn.textContent = '⏳ Procesando…';

  try {
    const result = await api(`/nomina/${state.nominaActual.id}/pagar`, {
      method: 'PUT',
    });
    state.nominaActual = result;
    renderNominaResult(result);
    showToast('Pago registrado con éxito', 'success');
    loadNominaHistorial(nominaModalEmpleadoId);
  } catch { /* handled by api() */ }
  finally {
    btn.disabled = false;
    btn.textContent = '💵 Registrar Pago';
  }
}

let adelantoEmpleadoId = null;

function openRegistrarAdelantoModal(empleadoId) {
  adelantoEmpleadoId = empleadoId;
  document.getElementById('adelanto-monto').value = '';
  document.getElementById('adelanto-observacion').value = '';
  document.getElementById('modal-registrar-adelanto').classList.add('show');
}

function closeRegistrarAdelantoModal() {
  document.getElementById('modal-registrar-adelanto').classList.remove('show');
  adelantoEmpleadoId = null;
}

async function guardarAdelanto(e) {
  e.preventDefault();
  const monto = parseFloat(document.getElementById('adelanto-monto').value);
  if (!monto || monto <= 0) {
    return showToast('Ingrese un monto válido mayor a cero.', 'error');
  }
  const observacion = document.getElementById('adelanto-observacion').value.trim();

  const btn = document.getElementById('btn-guardar-adelanto');
  btn.disabled = true;
  btn.textContent = '⏳ Guardando…';

  try {
    await api(`/nomina/adelantos`, {
      method: 'POST',
      body: JSON.stringify({
        empleado_id: adelantoEmpleadoId,
        monto,
        observacion: observacion || undefined,
      }),
    });
    showToast('Adelanto registrado con éxito', 'success');
    closeRegistrarAdelantoModal();
  } catch {
    /* handled by api() */
  } finally {
    btn.disabled = false;
    btn.textContent = '✅ Guardar Adelanto';
  }
}

async function loadNominaHistorial(empleadoId) {
  const container = document.getElementById('nomina-history-list');
  container.innerHTML = '<p style="text-align:center;color:color-mix(in srgb, #9ca3af var(--mix-ink-pct), var(--mix-ink-base));padding:16px;">Cargando historial…</p>';

  try {
    const nominas = await api(`/nomina/empleado/${empleadoId}`);
    renderNominaHistorial(nominas);
  } catch {
    container.innerHTML = '<p style="text-align:center;color:color-mix(in srgb, #9ca3af var(--mix-ink-pct), var(--mix-ink-base));padding:16px;">Error al cargar historial</p>';
  }
}

function renderNominaHistorial(nominas) {
  const container = document.getElementById('nomina-history-list');

  if (!nominas || nominas.length === 0) {
    container.innerHTML = '<div class="nomina-empty">📋 Sin nóminas registradas para este empleado</div>';
    return;
  }

  container.innerHTML = nominas.map(n => {
    const esPagado = n.estado === 'PAGADO';
    const statusClass = esPagado ? 'nh-status-pagado' : 'nh-status-pendiente';
    const statusText = esPagado ? 'PAGADA' : 'PENDIENTE';
    const paidDate = n.fecha_pago
      ? `Pagado: ${new Date(n.fecha_pago).toLocaleDateString('es-NI')}`
      : '';

    const adel = parseFloat(n.total_adelantos || 0);
    const adelLine = adel > 0
      ? `<div class="nh-adelantos" style="font-size:11px;color:var(--rojo-cangrejo);">Adelantos: -C$${adel.toFixed(2)}</div>`
      : '';
    const recalcBtn = !esPagado
      ? `<button class="emp-action emp-sky admin-only nh-recalc" title="Recalcular con el esquema actual" onclick="recalcularNominaRegistro(${n.id})"><span class="material-symbols-outlined">sync</span></button>`
      : '';
    return `
      <div class="nomina-history-item">
        <div class="nh-period">
          <div class="nh-dates">📅 ${n.fecha_inicio} — ${n.fecha_fin}</div>
          ${paidDate ? `<div class="nh-paid">${paidDate}</div>` : ''}
          ${adelLine}
        </div>
        <div class="nh-amount">C$${parseFloat(n.pago_neto).toFixed(2)}</div>
        <span class="nh-status ${statusClass}">${statusText}</span>
        ${recalcBtn}
      </div>`;
  }).join('');
}

/* =========================================================================
   Nuevo Empleado (Modal)
   ========================================================================= */
let puestosCache = [];

async function loadPuestos(force) {
  if (!force && puestosCache.length > 0) return;
  try { puestosCache = await api('/personal/puestos'); } catch { puestosCache = []; }
}

function populatePuestoSelect() {
  const sel = document.getElementById('ne-puesto');
  if (!sel) return;
  sel.innerHTML = '<option value="">Seleccionar puesto…</option>';
  puestosCache.forEach(p => {
    sel.innerHTML += `<option value="${p.id}">${p.nombre}</option>`;
  });
}

function togglePuestoPanel() {
  const panel = document.getElementById('puesto-panel');
  panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
}

async function guardarPuesto() {
  const nombre = document.getElementById('new-puesto-nombre').value.trim();
  if (!nombre) return showToast('Ingresa el nombre del puesto', 'warning');
  try {
    const nuevo = await api('/personal/puestos', { method: 'POST', body: JSON.stringify({ nombre, salario_base: 0 }) });
    document.getElementById('new-puesto-nombre').value = '';
    document.getElementById('puesto-panel').style.display = 'none';
    await loadPuestos(true);
    populatePuestoSelect();
    const sel = document.getElementById('ne-puesto');
    sel.value = nuevo.id;
    showToast('Puesto creado');
  } catch { /* handled */ }
}

function openNuevoEmpleadoModal() {
  document.getElementById('nuevo-empleado-form').reset();
  document.getElementById('modal-nuevo-empleado').classList.add('show');
}

function closeNuevoEmpleadoModal() {
  document.getElementById('modal-nuevo-empleado').classList.remove('show');
}

async function saveNuevoEmpleado(e) {
  e.preventDefault();
  const nombre = document.getElementById('ne-nombre').value.trim();
  const apellido = document.getElementById('ne-apellido').value.trim();
  const cedula = document.getElementById('ne-cedula').value.trim();
  const telefono = document.getElementById('ne-telefono').value.trim();
  const email = document.getElementById('ne-email').value.trim();
  const puesto_id = parseInt(document.getElementById('ne-puesto').value);
  const salario = parseFloat(document.getElementById('ne-salario').value);
  const username = document.getElementById('ne-username').value.trim();
  const password = document.getElementById('ne-password').value;
  const rol = document.getElementById('ne-rol').value;

  if (!nombre || !apellido || !cedula) return showToast('Completa nombre, apellido y cédula', 'warning');
  if (!puesto_id) return showToast('Selecciona un puesto', 'warning');
  if (!salario || salario <= 0) return showToast('Ingresa un salario válido', 'warning');
  if (!username || username.length < 3) return showToast('El usuario debe tener al menos 3 caracteres', 'warning');
  if (!password || password.length < 6) return showToast('La contraseña debe tener al menos 6 caracteres', 'warning');
  if (!rol) return showToast('Selecciona un rol', 'warning');

  try {
    const empleado = await api('/personal/empleados', {
      method: 'POST',
      body: JSON.stringify({ nombre, apellido, cedula_identidad: cedula, telefono: telefono || null, email: email || null, puesto_id, salario_base: salario }),
    });

    await api('/personal/usuarios', {
      method: 'POST',
      body: JSON.stringify({ username, password, rol, empleado_id: empleado.id }),
    });

    showToast('Empleado y usuario creados con éxito', 'success');
    closeNuevoEmpleadoModal();
    loadPersonal();
  } catch { /* handled by api() */ }
}

function openEditarEmailEmpleado(empleadoId) {
  const empleado = state.empleados.find(item => item.id === empleadoId);
  if (!empleado) return showToast('No se encontró el empleado', 'error');
  document.getElementById('email-empleado-id').value = empleado.id;
  document.getElementById('email-empleado-nombre').textContent = `${empleado.nombre} ${empleado.apellido}`;
  document.getElementById('email-empleado-valor').value = empleado.email || '';
  document.getElementById('modal-email-empleado').classList.add('show');
}

function closeEditarEmailEmpleado() {
  document.getElementById('modal-email-empleado')?.classList.remove('show');
}

async function guardarEmailEmpleado(event) {
  event.preventDefault();
  const empleadoId = Number(document.getElementById('email-empleado-id').value);
  const email = document.getElementById('email-empleado-valor').value.trim();
  try {
    await api(`/personal/empleados/${empleadoId}`, {
      method: 'PUT',
      body: JSON.stringify({ email: email || null }),
    });
    closeEditarEmailEmpleado();
    showToast('Correo del perfil actualizado');
    await loadPersonal();
  } catch { /* handled by api() */ }
}

/* =========================================================================
   Restablecer Contraseña
   ========================================================================= */
let resetPwdUsuarioId = null;

function openResetPasswordModal(usuarioId, username) {
  resetPwdUsuarioId = usuarioId;
  document.getElementById('reset-pwd-username').textContent = username || `Usuario #${usuarioId}`;
  document.getElementById('reset-pwd-new').value = '';
  document.getElementById('modal-reset-password').classList.add('show');
}

function closeResetPasswordModal() {
  document.getElementById('modal-reset-password').classList.remove('show');
  resetPwdUsuarioId = null;
}

async function confirmResetPassword() {
  const nuevaPassword = document.getElementById('reset-pwd-new').value;
  if (!nuevaPassword || nuevaPassword.length < 6) {
    return showToast('La contraseña debe tener al menos 6 caracteres', 'warning');
  }
  if (!resetPwdUsuarioId) return showToast('Error: no se identificó el usuario', 'error');

  try {
    await api(`/personal/usuarios/${resetPwdUsuarioId}/reset-password`, {
      method: 'PUT',
      body: JSON.stringify({ nueva_password: nuevaPassword }),
    });
    showToast('Contraseña restablecida con éxito', 'success');
    closeResetPasswordModal();
  } catch { /* handled by api() */ }
}

/* =========================================================================
   Avisos push por usuario (gerencia)
   ========================================================================= */
let avisosUsuarioId = null;

function sincronizarFilasAvisosUsuario() {
  const mesero = document.getElementById('avisos-usuario-mesero');
  const todas = document.getElementById('avisos-usuario-mesero-todas');
  const fila = document.getElementById('avisos-usuario-mesero-todas-fila');
  if (!mesero || !todas || !fila) return;
  const habilitada = mesero.checked;
  todas.disabled = !habilitada;
  if (!habilitada) todas.checked = false;
  fila.classList.toggle('push-fuera-turno-off', !habilitada);
}

function aplicarAvisosUsuario(usuario) {
  const casillas = {
    'avisos-usuario-cocina': usuario.avisos_cocina,
    'avisos-usuario-mesero': usuario.avisos_mesero,
    'avisos-usuario-mesero-todas': usuario.avisos_mesero_todas,
    'avisos-usuario-fuera-turno': usuario.avisos_fuera_de_turno,
  };
  Object.entries(casillas).forEach(([id, valor]) => {
    const casilla = document.getElementById(id);
    if (casilla) casilla.checked = Boolean(valor);
  });
  sincronizarFilasAvisosUsuario();
}

async function openAvisosUsuarioModal(usuarioId, nombre) {
  avisosUsuarioId = usuarioId;
  document.getElementById('avisos-usuario-nombre').textContent = nombre || `Usuario #${usuarioId}`;
  document.getElementById('modal-avisos-usuario').classList.add('show');
  sincronizarFilasAvisosUsuario();
  try {
    const usuarios = await api('/personal/usuarios', { silent: true });
    const usuario = (usuarios || []).find(item => item.id === usuarioId);
    if (usuario && avisosUsuarioId === usuarioId) aplicarAvisosUsuario(usuario);
  } catch { /* handled by api() */ }
}

function closeAvisosUsuarioModal() {
  document.getElementById('modal-avisos-usuario').classList.remove('show');
  avisosUsuarioId = null;
}

async function confirmAvisosUsuario() {
  if (!avisosUsuarioId) return showToast('Error: no se identificó el usuario', 'error');
  const usuarioId = avisosUsuarioId;
  const body = {
    avisos_cocina: document.getElementById('avisos-usuario-cocina').checked,
    avisos_mesero: document.getElementById('avisos-usuario-mesero').checked,
    avisos_mesero_todas: document.getElementById('avisos-usuario-mesero-todas').checked,
    avisos_fuera_de_turno: document.getElementById('avisos-usuario-fuera-turno').checked,
  };
  try {
    await api(`/personal/usuarios/${usuarioId}/avisos`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
    showToast('Avisos del usuario actualizados', 'success');
    const esPropio = state.user?.id === usuarioId;
    closeAvisosUsuarioModal();
    if (esPropio) void sincronizarEstadoPush();
  } catch { /* handled by api() */ }
}

/* =========================================================================
   Permisos por usuario
   ========================================================================= */
let permisosUsuarioId = null;
let permisosUsuarioData = null;

function closePermisosUsuarioModal() {
  document.getElementById('modal-permisos-usuario').classList.remove('show');
  permisosUsuarioId = null;
  permisosUsuarioData = null;
}

function badgePermiso(item) {
  const badges = [];
  if (item.por_defecto) badges.push('<span class="permiso-badge permiso-badge-rol">Rol</span>');
  if (item.concedido && !item.por_defecto) badges.push('<span class="permiso-badge permiso-badge-extra">Concedido</span>');
  if (item.critico) badges.push('<span class="permiso-badge permiso-badge-critico">Crítico</span>');
  return badges.join(' ');
}

function renderPermisosModal(data) {
  permisosUsuarioData = data;
  const resumen = document.getElementById('permisos-usuario-resumen');
  const bloqueo = document.getElementById('permisos-usuario-bloqueo');
  const contenedor = document.getElementById('permisos-usuario-grupos');
  const btnRestablecer = document.getElementById('btn-restablecer-permisos');
  const btnGuardar = document.getElementById('confirm-permisos-usuario');

  document.getElementById('permisos-usuario-nombre').textContent = data.username;
  const concedidos = data.permisos.filter(p => p.concedido).length;
  resumen.textContent = `Rol ${data.rol} · ${concedidos} de ${data.permisos.length} permisos activos`;

  bloqueo.hidden = data.puede_editar;
  bloqueo.textContent = data.motivo_bloqueo || '';
  btnRestablecer.disabled = !data.puede_editar;
  btnGuardar.disabled = !data.puede_editar;

  contenedor.innerHTML = data.grupos.map(grupo => {
    const items = data.permisos.filter(p => p.grupo === grupo);
    if (items.length === 0) return '';
    const claves = items.map(p => p.clave).join(',');
    return `
      <section class="permiso-grupo">
        <div class="permiso-grupo-head">
          <h4>${escHtml(grupo)}</h4>
          ${data.puede_editar ? `<button type="button" class="permiso-grupo-toggle" data-grupo="${escHtml(claves)}">Todo / Nada</button>` : ''}
        </div>
        <div class="permiso-lista">
          ${items.map(item => `
            <label class="permiso-item ${item.concedido ? 'concedido' : ''} ${item.editable ? '' : 'bloqueado'}">
              <input type="checkbox" data-clave="${escHtml(item.clave)}" data-defecto="${item.por_defecto}" ${item.concedido ? 'checked' : ''} ${item.editable ? '' : 'disabled'}>
              <span class="permiso-texto">
                <strong>${escHtml(item.nombre)} ${badgePermiso(item)}</strong>
                <em>${escHtml(item.descripcion)}</em>
              </span>
            </label>`).join('')}
        </div>
      </section>`;
  }).join('');
}

async function openPermisosUsuarioModal(usuarioId, nombre, rol) {
  permisosUsuarioId = usuarioId;
  permisosUsuarioData = null;
  document.getElementById('permisos-usuario-nombre').textContent = nombre || `Usuario #${usuarioId}`;
  document.getElementById('permisos-usuario-resumen').textContent = rol ? `Rol ${rol}` : '';
  document.getElementById('permisos-usuario-bloqueo').hidden = true;
  document.getElementById('permisos-usuario-grupos').innerHTML = '<p class="permisos-cargando">Cargando permisos…</p>';
  document.getElementById('btn-restablecer-permisos').disabled = true;
  document.getElementById('confirm-permisos-usuario').disabled = true;
  document.getElementById('modal-permisos-usuario').classList.add('show');
  try {
    const data = await api(`/personal/usuarios/${usuarioId}/permisos`);
    if (permisosUsuarioId !== usuarioId) return;
    renderPermisosModal(data);
  } catch {
    document.getElementById('permisos-usuario-grupos').innerHTML = '<p class="permisos-cargando">No se pudieron cargar los permisos.</p>';
  }
}

function marcarGrupoPermisos(claves, valor) {
  claves.forEach(clave => {
    const checkbox = document.querySelector(`#permisos-usuario-grupos input[data-clave="${clave}"]`);
    if (checkbox && !checkbox.disabled) checkbox.checked = valor;
  });
}

function permisosSeleccionados() {
  return Array.from(document.querySelectorAll('#permisos-usuario-grupos input[type="checkbox"]'))
    .filter(cb => cb.checked)
    .map(cb => cb.dataset.clave);
}

function restablecerPermisosSegunRol() {
  if (!permisosUsuarioData) return;
  document.querySelectorAll('#permisos-usuario-grupos input[type="checkbox"]').forEach(cb => {
    if (!cb.disabled) cb.checked = cb.dataset.defecto === 'true';
  });
  showToast('Permisos restablecidos al rol. Revisa y guarda los cambios.', 'info');
}

async function guardarPermisosUsuario() {
  if (!permisosUsuarioId) return showToast('Error: no se identificó el usuario', 'error');
  const usuarioId = permisosUsuarioId;
  try {
    const data = await api(`/personal/usuarios/${usuarioId}/permisos`, {
      method: 'PUT',
      body: JSON.stringify({ permisos: permisosSeleccionados() }),
    });
    showToast(`Permisos de ${data.username} actualizados`, 'success');
    renderPermisosModal(data);
    if (state.user && state.user.id === usuarioId) void sincronizarPuestoUsuario();
  } catch { /* handled by api() */ }
}

/* =========================================================================
   Asistencias del Empleado
   ========================================================================= */
let asisEmpleadoId = null;

function openAsistenciasModal(empleadoId, nombre) {
  asisEmpleadoId = empleadoId;
  document.getElementById('asis-employee-name').textContent = nombre;
  document.getElementById('asis-table-container').innerHTML =
    '<p style="text-align:center;color:color-mix(in srgb, #9ca3af var(--mix-ink-pct), var(--mix-ink-base));padding:24px;">Cargando asistencias…</p>';
  document.getElementById('modal-asistencias').classList.add('show');
  loadAsistenciasEmpleado(empleadoId);
}

function closeAsistenciasModal() {
  document.getElementById('modal-asistencias').classList.remove('show');
  asisEmpleadoId = null;
}

async function loadAsistenciasEmpleado(empleadoId) {
  const container = document.getElementById('asis-table-container');
  try {
    const asistencias = await api(`/asistencia/empleados/${empleadoId}/historial`);
    renderAsistenciasTable(asistencias, container);
  } catch {
    container.innerHTML = '<p style="text-align:center;color:color-mix(in srgb, #9ca3af var(--mix-ink-pct), var(--mix-ink-base));padding:24px;">Error al cargar asistencias</p>';
  }
}

function renderAsistenciasTable(asistencias, container) {
  if (!asistencias || asistencias.length === 0) {
    container.innerHTML = '<div class="nomina-empty">📋 Sin registros de asistencia</div>';
    return;
  }
  container.innerHTML = `
    <table class="employee-table">
      <thead>
        <tr>
          <th>ID</th>
          <th>Fecha</th>
          <th>Entrada</th>
          <th>Salida</th>
          <th>Horas Extras</th>
          <th>Auditoría</th>
          <th>Turno</th>
          <th>Acciones</th>
        </tr>
      </thead>
      <tbody>
        ${asistencias.map(a => {
          const entrada = formatLocalTime(a.hora_entrada_real);
          const salida = a.hora_salida_real
            ? formatLocalTime(a.hora_salida_real)
            : '<span style="color:color-mix(in srgb, #C54320 var(--mix-ink-pct), var(--mix-ink-base));font-weight:600;">Activo</span>';
          const ot = parseFloat(a.horas_extras);
          const otBadge = ot > 0
            ? `<span style="background:color-mix(in srgb, #fef9c3 var(--mix-surface-pct), var(--mix-surface-base));color:color-mix(in srgb, #854d0e var(--mix-ink-pct), var(--mix-ink-base));padding:2px 8px;border-radius:999px;font-size:12px;font-weight:600;">${ot.toFixed(2)}h</span>`
            : '<span style="color:color-mix(in srgb, #9ca3af var(--mix-ink-pct), var(--mix-ink-base));">0.00h</span>';
          const autoCierre = (a.observaciones || '').includes('Cierre automático')
            ? `<span title="${escHtml(a.observaciones)}" style="cursor:help;background:color-mix(in srgb, #fef3c7 var(--mix-surface-pct), var(--mix-surface-base));color:color-mix(in srgb, #92400e var(--mix-ink-pct), var(--mix-ink-base));padding:2px 6px;border-radius:999px;font-size:11px;font-weight:600;">⏱️ Auto</span>`
            : '';
          const auditado = a.horas_extras_originales != null
            ? `<span title="Original: ${parseFloat(a.horas_extras_originales).toFixed(2)}h\nMotivo: ${a.motivo_modificacion || '—'}\nModificado por: Usuario #${a.modificado_por}" style="cursor:help;background:color-mix(in srgb, #fee2e2 var(--mix-surface-pct), var(--mix-surface-base));color:color-mix(in srgb, #991b1b var(--mix-ink-pct), var(--mix-ink-base));padding:2px 6px;border-radius:999px;font-size:11px;font-weight:600;">✏️ Auditado</span>`
            : '';
          const auditInfo = a.anulada
            ? `<span title="Anulado por Usuario #${a.modificado_por ?? '—'} · Motivo: ${a.motivo_modificacion || '—'}" style="cursor:help;background:color-mix(in srgb, #fee2e2 var(--mix-surface-pct), var(--mix-surface-base));color:color-mix(in srgb, #991b1b var(--mix-ink-pct), var(--mix-ink-base));padding:2px 6px;border-radius:999px;font-size:11px;font-weight:600;">🚫 Anulado</span>`
            : (auditado || autoCierre
              ? `${auditado}${autoCierre}`
              : '<span style="color:color-mix(in srgb, #9ca3af var(--mix-ink-pct), var(--mix-ink-base));font-size:11px;">—</span>');
          const empleadoNombre = document.getElementById('asis-employee-name')?.textContent || '';
          const reactivar = a.hora_salida_real
            ? `<button class="btn-action-action admin-only" onclick="openReactivarAsistenciaModal(${a.id}, '${a.fecha}')" title="Reactivar turno finalizado">↩️</button>`
            : '';
          const acciones = a.anulada
            ? '<span style="color:color-mix(in srgb, #9ca3af var(--mix-ink-pct), var(--mix-ink-base));font-size:11px;">—</span>'
            : `
              ${reactivar}
              <button class="btn-action-action" onclick="openEditarHorariosModal(${a.id}, '${a.fecha}', '${empleadoNombre.replace(/'/g, "\\'")}', '${a.hora_entrada_real}', '${a.hora_salida_real || ''}')" title="Editar Entrada/Salida">✏️</button>
              <button class="btn-action-action" onclick="openEditOTModal(${a.id}, '${a.fecha}', ${a.horas_extras})" title="Editar Horas Extras">⏱️</button>
              <button class="btn-action-action btn-action-danger admin-only" onclick="openAnularAsistenciaModal(${a.id}, '${a.fecha}')" title="Eliminar/Anular registro">🗑️</button>`;
          return `
            <tr>
              <td>${a.id}</td>
              <td>${a.fecha}</td>
              <td>${entrada}</td>
              <td>${salida}</td>
              <td>${otBadge}</td>
              <td>${auditInfo}</td>
              <td style="font-size:12px;color:color-mix(in srgb, #6b7280 var(--mix-ink-pct), var(--mix-ink-base));">Turno #${a.turno_id}</td>
              <td>${acciones}</td>
            </tr>`;
        }).join('')}
      </tbody>
    </table>`;
}

/* =========================================================================
   Anular Asistencia
   ========================================================================= */
let anularAsistenciaId = null;

function openAnularAsistenciaModal(asistenciaId, fecha) {
  anularAsistenciaId = asistenciaId;
  document.getElementById('anular-asis-id').textContent = asistenciaId;
  document.getElementById('anular-asis-fecha').textContent = fecha || '—';
  document.getElementById('anular-asis-motivo').value = '';
  document.getElementById('modal-anular-asistencia').classList.add('show');
}

function closeAnularAsistenciaModal() {
  document.getElementById('modal-anular-asistencia').classList.remove('show');
  anularAsistenciaId = null;
}

async function confirmAnularAsistencia() {
  const motivo = document.getElementById('anular-asis-motivo').value;
  if (!motivo || !motivo.trim()) {
    return showToast('El motivo de la anulación es obligatorio', 'warning');
  }
  if (!anularAsistenciaId) return showToast('Error: no se identificó el registro', 'error');

  try {
    const anulada = await api(`/asistencia/${anularAsistenciaId}`, {
      method: 'DELETE',
      body: JSON.stringify({ motivo: motivo.trim() }),
    });
    showToast(`Registro de asistencia #${anulada.id} anulado correctamente`, 'success');
    closeAnularAsistenciaModal();
    if (asisEmpleadoId) loadAsistenciasEmpleado(asisEmpleadoId);
  } catch { /* handled by api() */ }
}

/* =========================================================================
   Reactivar Turno (reabrir asistencia finalizada)
   ========================================================================= */
let reactivarAsistenciaId = null;

function openReactivarAsistenciaModal(asistenciaId, fecha) {
  reactivarAsistenciaId = asistenciaId;
  document.getElementById('reactivar-asis-id').textContent = asistenciaId;
  document.getElementById('reactivar-asis-fecha').textContent = fecha || '—';
  document.getElementById('reactivar-asis-motivo').value = '';
  document.getElementById('modal-reactivar-asistencia').classList.add('show');
}

function closeReactivarAsistenciaModal() {
  document.getElementById('modal-reactivar-asistencia').classList.remove('show');
  reactivarAsistenciaId = null;
}

async function confirmReactivarAsistencia() {
  const motivo = document.getElementById('reactivar-asis-motivo').value;
  if (!motivo || !motivo.trim()) {
    return showToast('El motivo de la reactivación es obligatorio', 'warning');
  }
  if (!reactivarAsistenciaId) return showToast('Error: no se identificó el registro', 'error');

  try {
    const data = await api(`/asistencia/${reactivarAsistenciaId}/reactivar`, {
      method: 'POST',
      body: JSON.stringify({ motivo: motivo.trim() }),
    });
    showToast(`Turno #${data.id} reactivado: el empleado puede volver a marcar salida`, 'success');
    closeReactivarAsistenciaModal();
    if (asisEmpleadoId) loadAsistenciasEmpleado(asisEmpleadoId);
    await syncAsistenciaActiva();
  } catch { /* handled by api() */ }
}

/* =========================================================================
   Editar Horas Extras
   ========================================================================= */
let editOTAsistenciaId = null;

function openEditOTModal(asistenciaId, fecha, horasActuales) {
  editOTAsistenciaId = asistenciaId;
  document.getElementById('edit-ot-fecha').textContent = fecha;
  document.getElementById('edit-ot-current').textContent = parseFloat(horasActuales).toFixed(2);
  document.getElementById('edit-ot-valor').value = parseFloat(horasActuales).toFixed(2);
  document.getElementById('edit-ot-motivo').value = '';
  document.getElementById('confirm-edit-ot').disabled = true;
  document.getElementById('modal-edit-ot').classList.add('show');

  const motivoInput = document.getElementById('edit-ot-motivo');
  const handler = () => {
    document.getElementById('confirm-edit-ot').disabled = !motivoInput.value.trim();
  };
  motivoInput.removeEventListener('input', motivoInput._otHandler);
  motivoInput._otHandler = handler;
  motivoInput.addEventListener('input', handler);
}

function closeEditOTModal() {
  document.getElementById('modal-edit-ot').classList.remove('show');
  editOTAsistenciaId = null;
}

async function confirmEditOT() {
  const horas = parseFloat(document.getElementById('edit-ot-valor').value);
  const motivo = document.getElementById('edit-ot-motivo').value.trim();

  if (isNaN(horas) || horas < 0) return showToast('Ingresa un valor válido para horas extras', 'warning');
  if (!motivo) return showToast('El motivo es obligatorio para auditoría', 'warning');
  if (!editOTAsistenciaId) return showToast('Error: no se identificó la asistencia', 'error');

  try {
    await api(`/asistencia/${editOTAsistenciaId}/horas-extras`, {
      method: 'PUT',
      body: JSON.stringify({ horas_extras: horas, motivo }),
    });
    showToast('Horas extras actualizadas con auditoría registrada', 'success');
    closeEditOTModal();
    if (asisEmpleadoId) loadAsistenciasEmpleado(asisEmpleadoId);
  } catch { /* handled by api() */ }
}

let editHorariosAsistenciaId = null;

function openEditarHorariosModal(asistenciaId, fecha, empleadoNombre, horaEntradaLocal, horaSalidaLocal) {
  editHorariosAsistenciaId = asistenciaId;
  document.getElementById('editar-horarios-fecha').textContent = fecha;
  document.getElementById('editar-horarios-empleado').textContent = empleadoNombre;

  const toInputValue = (localStr) => (localStr ? String(localStr).slice(0, 16) : '');

  document.getElementById('editar-hora-entrada').value = toInputValue(horaEntradaLocal);
  document.getElementById('editar-hora-salida').value = toInputValue(horaSalidaLocal);
  updateHorariosPreviews();
  document.getElementById('editar-horarios-motivo').value = '';
  document.getElementById('confirm-editar-horarios').disabled = true;
  document.getElementById('modal-editar-horarios').classList.add('show');

  const motivoInput = document.getElementById('editar-horarios-motivo');
  const handler = () => {
    document.getElementById('confirm-editar-horarios').disabled = !motivoInput.value.trim();
  };
  motivoInput.removeEventListener('input', motivoInput._horariosHandler);
  motivoInput._horariosHandler = handler;
  motivoInput.addEventListener('input', handler);

  ['editar-hora-entrada', 'editar-hora-salida'].forEach((id) => {
    const el = document.getElementById(id);
    el.removeEventListener('input', el._horariosPreviewHandler);
    el._horariosPreviewHandler = updateHorariosPreviews;
    el.addEventListener('input', el._horariosPreviewHandler);
  });
}

function format12hPreview(value) {
  if (!value) return '—';
  const [datePart, timePart] = value.split('T');
  let [h, m] = timePart.split(':').map(Number);
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  const [y, mo, d] = datePart.split('-');
  return `${d}/${mo}/${y} · ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} ${ap}`;
}

function updateHorariosPreviews() {
  const entrada = document.getElementById('editar-hora-entrada').value;
  const salida = document.getElementById('editar-hora-salida').value;
  document.getElementById('editar-hora-entrada-preview').textContent = format12hPreview(entrada);
  document.getElementById('editar-hora-salida-preview').textContent = salida ? format12hPreview(salida) : 'Sin salida registrada';
}

function closeEditarHorariosModal() {
  document.getElementById('modal-editar-horarios').classList.remove('show');
  editHorariosAsistenciaId = null;
}

async function confirmEditarHorarios() {
  const fechaHoraEntrada = document.getElementById('editar-hora-entrada').value;
  const fechaHoraSalida = document.getElementById('editar-hora-salida').value || null;
  const motivo = document.getElementById('editar-horarios-motivo').value.trim();

  if (!fechaHoraEntrada) return showToast('La fecha y hora de entrada es obligatoria', 'warning');
  if (fechaHoraSalida && fechaHoraSalida <= fechaHoraEntrada) {
    return showToast('La salida debe ser posterior a la entrada (usa la fecha del día siguiente en turnos nocturnos)', 'warning');
  }
  if (!motivo) return showToast('El motivo es obligatorio para auditoría', 'warning');
  if (!editHorariosAsistenciaId) return showToast('Error: no se identificó la asistencia', 'error');

  try {
    await api(`/asistencia/${editHorariosAsistenciaId}/editar-horarios`, {
      method: 'PUT',
      body: JSON.stringify({ fecha_hora_entrada: fechaHoraEntrada, fecha_hora_salida: fechaHoraSalida, motivo }),
    });
    showToast('Horarios actualizados con auditoría registrada', 'success');
    closeEditarHorariosModal();
    if (asisEmpleadoId) loadAsistenciasEmpleado(asisEmpleadoId);
  } catch { /* handled by api() */ }
}

/* =========================================================================
   Preparación de Cocina (Producción por Lote)
   ========================================================================= */
let prepRowCount = 0;
let loteInsumoIds = [];

async function openPreparacionModal() {
  prepRowCount = 0;
  document.getElementById('preparacion-rows').innerHTML = '';
  document.getElementById('prep-notas').value = '';
  document.getElementById('prep-lote-toggle').checked = false;
  try {
    loteInsumoIds = await api('/inventario/insumos/lote-ids');
  } catch {
    loteInsumoIds = [];
  }
  updatePrepSummary();
  addPreparacionRow();
  document.getElementById('modal-preparacion').classList.add('show');
}

function closePreparacionModal() {
  document.getElementById('modal-preparacion').classList.remove('show');
}

function addPreparacionRow() {
  prepRowCount++;
  const id = prepRowCount;
  const container = document.getElementById('preparacion-rows');
  const insumos = state.insumos || [];
  const loteOnly = document.getElementById('prep-lote-toggle')?.checked;

  let filtered = insumos;
  if (loteOnly) {
    filtered = insumos.filter(i => loteInsumoIds.includes(i.id));
  }

  const sorted = [...filtered].sort((a, b) => {
    const aLote = loteInsumoIds.includes(a.id);
    const bLote = loteInsumoIds.includes(b.id);
    if (aLote && !bLote) return -1;
    if (!aLote && bLote) return 1;
    return a.nombre.localeCompare(b.nombre);
  });

  const options = sorted.map(i => {
    const isLote = loteInsumoIds.includes(i.id);
    const badge = isLote ? ' <span class="toggle-lote-badge">LOTE</span>' : '';
    return `<option value="${i.id}" data-stock="${i.cantidad_actual}" data-unit="${i.unidad_medida}">${i.nombre} (Stock: ${i.cantidad_actual} ${i.unidad_medida})${badge}</option>`;
  }).join('');

  const row = document.createElement('div');
  row.className = 'prep-row';
  row.style.cssText = 'display:flex;gap:8px;align-items:end;margin-bottom:8px;';
  row.innerHTML = `
    <div style="flex:3;">
      <label class="form-label" style="font-size:12px;">Insumo</label>
      <select class="form-input prep-insumo" data-row="${id}" style="height:36px;font-size:13px;" onchange="updatePrepSummary()">
        <option value="">Seleccionar…</option>
        ${options}
      </select>
    </div>
    <div style="flex:1.5;">
      <label class="form-label" style="font-size:12px;">Cantidad</label>
      <input type="number" class="form-input prep-cantidad" data-row="${id}" step="0.01" min="0.01" placeholder="0" style="height:36px;font-size:13px;" oninput="updatePrepSummary()">
    </div>
    <button type="button" class="btn btn-secondary" onclick="this.closest('.prep-row').remove();updatePrepSummary();" style="height:36px;padding:0 8px;font-size:14px;color:color-mix(in srgb, #C54320 var(--mix-ink-pct), var(--mix-ink-base));" title="Eliminar">✕</button>
  `;
  container.appendChild(row);
}

function updatePrepSummary() {
  const rows = document.querySelectorAll('.prep-row');
  let total = 0;
  rows.forEach(row => {
    const cant = parseFloat(row.querySelector('.prep-cantidad')?.value || 0);
    if (cant > 0) total++;
  });
  document.getElementById('prep-summary').textContent = `Total insumos: ${total}`;
}

async function submitPreparacion() {
  const rows = document.querySelectorAll('.prep-row');
  const detalles = [];

  for (const row of rows) {
    const insumoId = row.querySelector('.prep-insumo')?.value;
    const cantidad = parseFloat(row.querySelector('.prep-cantidad')?.value || 0);
    if (!insumoId || cantidad <= 0) continue;
    detalles.push({ insumo_id: parseInt(insumoId), cantidad });
  }

  if (detalles.length === 0) return showToast('Agrega al menos un insumo con cantidad', 'warning');

  const notas = document.getElementById('prep-notas').value.trim() || null;

  try {
    await api('/inventario/preparaciones', {
      method: 'POST',
      body: JSON.stringify({ detalles, notas }),
    });
    showToast(`Producción registrada: ${detalles.length} insumo(s) descontado(s)`, 'success');
    closePreparacionModal();
    await loadInsumos();
  } catch { /* handled by api() */ }
}

/* =========================================================================
   Dashboard (Cierre de Caja) — Reportes Visuales
   ========================================================================= */
let pieChartInstance = null;
let barChartInstance = null;

const PERIODOS_MAP = {
  diario: 'Hoy',
  semanal: 'Esta Semana',
  quincenal: 'Quincenal',
  mensual: 'Este Mes',
};

async function loadCierreReportes(periodo, fecha) {
  if (!periodo) periodo = 'diario';
  const grid = document.getElementById('cierre-summary');
  if (!grid) return;
  grid.style.opacity = '0.5';

  let url = `/reportes/cierre?periodo=${periodo}`;
  if (fecha) url += `&fecha=${encodeURIComponent(fecha)}`;

  try {
    const data = await api(url);
    state.cierreData = data;
    renderCierreReportes(data);
  } catch {
    renderCierreReportes(null);
  } finally {
    grid.style.opacity = '1';
  }
}

function renderCierreReportes(data) {
  if (!data) {
    ['cc-ingresos', 'cc-nomina', 'cc-insumos', 'cc-gastos-op', 'cc-utilidad', 'cc-descuentos'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.textContent = 'C$0.00';
    });
    document.getElementById('cierre-periodo-label').textContent = '';
    document.getElementById('cierre-ordenes-info').textContent = '';
    document.getElementById('cierre-top-list').innerHTML = '';
    destroyCharts();
    return;
  }

  const fmt = v => 'C$' + parseFloat(v).toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const utilPositiva = data.utilidad_neta >= 0;

  document.getElementById('cc-ingresos').textContent = fmt(data.ingresos_totales);
  document.getElementById('cc-nomina').textContent = fmt(data.gastos_nomina);
  document.getElementById('cc-insumos').textContent = fmt(data.costo_insumos);
  document.getElementById('cc-gastos-op').textContent = fmt(data.gastos_operativos);

  const descEl = document.getElementById('cc-descuentos');
  if (descEl) {
    descEl.textContent = `-${fmt(Math.abs(data.total_descuentos || 0))}`.replace('C$-', '-C$');
  }

  const utilEl = document.getElementById('cc-utilidad');
  utilEl.textContent = fmt(data.utilidad_neta);
  const utilCard = document.querySelector('.cierre-card--utilidad');
  utilCard.classList.toggle('cierre-card--positive', utilPositiva);
  utilCard.classList.toggle('cierre-card--negative', !utilPositiva);

  document.getElementById('cierre-periodo-label').textContent =
    `${PERIODOS_MAP[data.periodo] || data.periodo} — ${data.fecha_inicio} al ${data.fecha_fin}`;
  document.getElementById('cierre-ordenes-info').textContent =
    `${data.ordenes_pagadas} pagadas · ${data.ordenes_canceladas} canceladas`;

  renderPieChart(data);
  renderBarChart(data.top_platillos || []);
  renderTopList(data.top_platillos || []);
}

function destroyCharts() {
  if (pieChartInstance) { pieChartInstance.destroy(); pieChartInstance = null; }
  if (barChartInstance) { barChartInstance.destroy(); barChartInstance = null; }
}

function renderPieChart(data) {
  const ctx = document.getElementById('chart-pie-costos');
  if (!ctx) return;
  if (pieChartInstance) pieChartInstance.destroy();

  const labels = ['Gastos Nómina', 'Costo Insumos', 'Gastos Operativos'];
  const values = [data.gastos_nomina, data.costo_insumos, data.gastos_operativos];
  const colors = ['#C54320', '#F1E246', '#FD7E14'];

  if (data.utilidad_neta > 0) {
    labels.push('Utilidad Neta');
    values.push(data.utilidad_neta);
    colors.push('#006b33');
  }

  pieChartInstance = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels,
      datasets: [{
        data: values.map(v => Math.max(v, 0)),
        backgroundColor: colors,
        borderColor: colorTema('--bg-card') || '#5b400C',
        borderWidth: 2,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: 'bottom', labels: { padding: 16, usePointStyle: true } },
        tooltip: {
          callbacks: {
            label: ctx => `${ctx.label}: C$${parseFloat(ctx.parsed).toLocaleString('es-NI', { minimumFractionDigits: 2 })}`,
          },
        },
      },
    },
  });
}

function renderBarChart(topPlatillos) {
  const ctx = document.getElementById('chart-bar-platillos');
  if (!ctx) return;
  if (barChartInstance) barChartInstance.destroy();

  if (!topPlatillos.length) {
    barChartInstance = null;
    return;
  }

  const labels = topPlatillos.map(p => p.nombre.length > 18 ? p.nombre.slice(0, 16) + '…' : p.nombre);
  const quantities = topPlatillos.map(p => p.cantidad_vendida);
  const revenues = topPlatillos.map(p => p.ingresos_generados);

  barChartInstance = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Unidades Vendidas',
          data: quantities,
          backgroundColor: '#5b400C',
          borderRadius: 6,
          yAxisID: 'y',
        },
        {
          label: 'Ingresos (C$)',
          data: revenues,
          backgroundColor: 'rgba(0, 107, 51, 0.7)',
          borderRadius: 6,
          yAxisID: 'y1',
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { position: 'top', labels: { usePointStyle: true } },
        tooltip: {
          callbacks: {
            label: ctx => {
              if (ctx.datasetIndex === 1) return `Ingresos: C$${parseFloat(ctx.parsed.y).toLocaleString('es-NI')}`;
              return `Vendidos: ${ctx.parsed.y}`;
            },
          },
        },
      },
      scales: {
        y: { beginAtZero: true, position: 'left', title: { display: true, text: 'Unidades' } },
        y1: { beginAtZero: true, position: 'right', grid: { drawOnChartArea: false }, title: { display: true, text: 'Ingresos ($)' } },
      },
    },
  });
}

function renderTopList(topPlatillos) {
  const container = document.getElementById('cierre-top-list');
  if (!topPlatillos.length) {
    container.innerHTML = '';
    return;
  }
  container.innerHTML = `
    <h4 class="cierre-top-title">🍽️ Top 5 Platillos</h4>
    <div class="cierre-top-items">
      ${topPlatillos.map((p, i) => `
        <div class="cierre-top-item">
          <span class="cierre-top-rank">#${i + 1}</span>
          <span class="cierre-top-name">${p.nombre}</span>
          <span class="cierre-top-qty">${p.cantidad_vendida} uds</span>
          <span class="cierre-top-rev">C$${parseFloat(p.ingresos_generados).toLocaleString('es-NI')}</span>
        </div>
      `).join('')}
    </div>`;
}

/* =========================================================================
   Occupied Table Detail — Modal + Pre-Cuenta + Cerrar Cuenta
   ========================================================================= */
function openDetalleMesaOcupada(mesaId) {
  const mesa = state.tables.find(t => t.id === mesaId);
  if (!mesa) return showToast('Mesa no encontrada', 'error');

  const principal = mesaPrincipalDe(mesa) || mesa;
  state.currentOcupada = {
    mesaId,
    principalId: principal?.id || mesaId,
    ordenes: [],
    orden: null,
  };

  const etiquetaMesa = textoMesasGrupo(mesa);
  document.getElementById('oc-mesa-numero').textContent =
    mesa.apodo ? `${etiquetaMesa} · «${mesa.apodo}»` : etiquetaMesa;
  document.getElementById('oc-orden-id').textContent = '…';
  document.getElementById('oc-ordenes-count').textContent = '0';
  document.getElementById('oc-ordenes-list').innerHTML =
    '<span style="font-size:12px;color:var(--text-muted);padding:4px;">Cargando comandas…</span>';
  const apodoInput = document.getElementById('oc-apodo-input');
  if (apodoInput) apodoInput.value = mesa.apodo || '';
  document.getElementById('oc-items-list').innerHTML =
    '<p style="text-align:center;color:color-mix(in srgb, #9ca3af var(--mix-ink-pct), var(--mix-ink-base));padding:16px;">Cargando comanda…</p>';
  ['oc-subtotal', 'oc-total'].forEach(id => {
    document.getElementById(id).textContent = 'C$0.00';
  });
  const descRow = document.getElementById('oc-descuento-row');
  if (descRow) descRow.style.display = 'none';

  renderFusionInfoEnDetalle(mesa);

  ['btn-agregar-pedido', 'btn-pre-cuenta', 'btn-cerrar-cuenta', 'btn-forzar-librar']
    .forEach(id => {
      const el = document.getElementById(id);
      if (el) el.style.display = 'none';
    });

  document.getElementById('modal-detalle-mesa-ocupada').classList.add('show');
  loadOcupadaOrdenes(mesaId);
}

function closeDetalleMesaOcupada() {
  document.getElementById('modal-detalle-mesa-ocupada').classList.remove('show');
  state.currentOcupada = null;
}

async function loadOcupadaOrdenes(mesaId) {
  const mesa = state.tables.find(t => t.id === mesaId);
  const principal = mesaPrincipalDe(mesa) || mesa;
  const principalId = principal?.id || mesaId;
  const idsGrupo = [...new Set(
    mesasDelGrupo(mesa).map(t => t.id).filter(Boolean)
  )];
  if (!idsGrupo.length) idsGrupo.push(principalId);

  try {
    const respuestas = await Promise.all(
      idsGrupo.map(id => api('/ordenes/?mesa_id=' + id).catch(() => []))
    );
    const mapa = new Map();
    respuestas.flat().forEach(o => {
      if (!o || ['PAGADA', 'CANCELADA'].includes(o.estado) || o.anulada) return;
      mapa.set(o.id, o);
    });
    const ordenes = [...mapa.values()].sort((a, b) =>
      new Date(a.fecha_creacion || 0) - new Date(b.fecha_creacion || 0) || a.id - b.id
    );

    const oc = state.currentOcupada;
    if (!oc || oc.principalId !== principalId) return;

    oc.ordenes = ordenes;
    renderOcOrdenes(ordenes);
    const previa = oc.orden?.id;
    const elegida = ordenes.find(o => o.id === previa) || ordenes[0] || null;
    seleccionarOrdenOcupada(elegida ? elegida.id : null);
  } catch {
    document.getElementById('oc-items-list').innerHTML =
      '<p style="text-align:center;color:color-mix(in srgb, #C54320 var(--mix-ink-pct), var(--mix-ink-base));padding:16px;">Error al cargar las comandas.</p>';
  }
}

function renderOcOrdenes(ordenes) {
  const cont = document.getElementById('oc-ordenes-list');
  const count = document.getElementById('oc-ordenes-count');
  if (count) count.textContent = String(ordenes.length);
  if (!cont) return;

  if (!ordenes.length) {
    cont.innerHTML =
      '<span style="font-size:12px;color:var(--text-muted);padding:4px;">Sin comandas activas.</span>';
    return;
  }

  const etiquetas = { PENDIENTE: 'Nueva', PREPARANDO: 'Preparando', ENTREGADA: 'Lista' };
  cont.innerHTML = ordenes.map(o => {
    const items = (o.detalles || []).reduce((n, d) => n + Number(d.cantidad || 0), 0);
    const estado = etiquetas[o.estado] || o.estado;
    const activa = state.currentOcupada?.orden?.id === o.id;
    return `
      <button type="button" class="oc-order-chip${activa ? ' active' : ''}" data-oc-orden="${o.id}" aria-pressed="${activa}">
        <div style="display:flex;justify-content:space-between;gap:8px;font-size:12px;font-weight:800;">
          <span>#${o.id}</span><span>C$${parseFloat(o.total || 0).toFixed(2)}</span>
        </div>
        <div style="margin-top:2px;font-size:11px;color:var(--text-secondary);">${estado} · ${items} ítem(s)</div>
      </button>`;
  }).join('');

  cont.querySelectorAll('[data-oc-orden]').forEach(btn => {
    btn.addEventListener('click', () => {
      seleccionarOrdenOcupada(Number(btn.dataset.ocOrden));
    });
  });
}

function seleccionarOrdenOcupada(ordenId) {
  const oc = state.currentOcupada;
  if (!oc) return;

  const orden = (oc.ordenes || []).find(o => o.id === ordenId) || null;
  oc.orden = orden;

  document.querySelectorAll('#oc-ordenes-list [data-oc-orden]').forEach(btn => {
    const activa = Boolean(orden) && Number(btn.dataset.ocOrden) === orden.id;
    btn.classList.toggle('active', activa);
    btn.setAttribute('aria-pressed', String(activa));
  });

  const hay = Boolean(orden);
  ['btn-agregar-pedido', 'btn-pre-cuenta', 'btn-cerrar-cuenta'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = hay ? '' : 'none';
  });
  const forzar = document.getElementById('btn-forzar-librar');
  if (forzar) forzar.style.display = hay ? 'none' : 'block';

  if (!hay) {
    document.getElementById('oc-orden-id').textContent = '—';
    document.getElementById('oc-items-list').innerHTML =
      '<p style="text-align:center;color:color-mix(in srgb, #9ca3af var(--mix-ink-pct), var(--mix-ink-base));padding:16px;">Sin comandas activas. Usa «Nueva comanda» para abrir una.</p>';
    ['oc-subtotal', 'oc-total'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.textContent = 'C$0.00';
    });
    const descRow = document.getElementById('oc-descuento-row');
    if (descRow) descRow.style.display = 'none';
    const target = document.getElementById('oc-discount-target');
    if (target) target.innerHTML = '<option value="global">🌐 Toda la orden</option>';
    return;
  }

  document.getElementById('oc-orden-id').textContent = orden.id;
  renderOcItems(orden);
}

function nuevaComandaDesdeDetalle() {
  const oc = state.currentOcupada;
  if (!oc) return;
  const mesa = state.tables.find(t => t.id === oc.mesaId);
  const principal = mesaPrincipalDe(mesa) || mesa;
  closeDetalleMesaOcupada();
  openOrderModal(principal?.id || oc.mesaId, principal?.numero || '?');
}

async function forzarLibrarMesa() {
  const oc = state.currentOcupada;
  if (!oc) return;
  if (!confirm('¿Liberar esta mesa? No hay comandas activas asociadas.')) return;

  try {
    await api(`/salon/mesas/${oc.mesaId}/estado`, {
      method: 'PATCH',
      body: JSON.stringify({ nuevo_estado: 'LIBRE' }),
    });
    showToast('Mesa liberada correctamente', 'success');
    closeDetalleMesaOcupada();
    await loadTables();
  } catch {
    return;
  }
}

function renderOcItems(orden) {
  const list = document.getElementById('oc-items-list');
  const detalles = orden.detalles || [];

  if (detalles.length === 0) {
    list.innerHTML = '<p style="text-align:center;color:color-mix(in srgb, #9ca3af var(--mix-ink-pct), var(--mix-ink-base));padding:12px;">Sin ítems registrados.</p>';
  } else {
    list.innerHTML = detalles.map(d => {
      const producto = state.menuItems.find(mi => mi.id === d.producto_id);
      const nombre = producto ? producto.nombre : `#${d.producto_id}`;
      const precioBase = parseFloat(d.precio_unitario);
      const subtotalBase = precioBase * d.cantidad;
      const descMonto = parseFloat(d.descuento_monto || 0);
      const subtotalFinal = subtotalBase - descMonto;
      const hasDesc = d.descuento_porcentaje || d.descuento_monto;

      const descLabel = hasDesc
        ? `<span style="font-size:11px;color:color-mix(in srgb, #C54320 var(--mix-ink-pct), var(--mix-ink-base));">${d.descuento_porcentaje ? d.descuento_porcentaje + '%' : ''}${d.motivo_descuento ? ' · ' + d.motivo_descuento : ''}</span>`
        : '';

      return `
        <div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid color-mix(in srgb, #f3f4f6 var(--mix-border-pct), var(--mix-border-base));">
          <div style="flex:1;min-width:0;">
            <div style="font-weight:600;font-size:13px;">${nombre} ${descLabel}</div>
            <div style="font-size:12px;color:color-mix(in srgb, #6b7280 var(--mix-ink-pct), var(--mix-ink-base));">${d.cantidad} × C$${precioBase.toFixed(2)}</div>
          </div>
          <div style="display:flex;flex-direction:column;align-items:flex-end;">
            ${hasDesc ? `<span style="font-size:11px;color:color-mix(in srgb, #9ca3af var(--mix-ink-pct), var(--mix-ink-base));text-decoration:line-through;">C$${subtotalBase.toFixed(2)}</span>` : ''}
            <span style="font-weight:600;font-size:14px;color:${hasDesc ? 'var(--rojo-cangrejo)' : 'var(--azul-marino)'};">C$${subtotalFinal.toFixed(2)}</span>
          </div>
        </div>`;
    }).join('');
  }

  const subtotal = parseFloat(orden.subtotal || orden.total || 0);
  const descuento = parseFloat(orden.descuento_total || 0);
  const total = parseFloat(orden.total || 0);

  document.getElementById('oc-subtotal').textContent = `C$${subtotal.toFixed(2)}`;

  const descRow = document.getElementById('oc-descuento-row');
  if (descuento > 0) {
    descRow.style.display = '';
    document.getElementById('oc-descuento').textContent = `-C$${descuento.toFixed(2)}`;
  } else {
    descRow.style.display = 'none';
  }

  document.getElementById('oc-total').textContent = `C$${total.toFixed(2)}`;

  // Populate discount target select with items
  const targetSelect = document.getElementById('oc-discount-target');
  if (targetSelect) {
    let opts = '<option value="global">🌐 Toda la orden</option>';
    if (detalles.length) {
      detalles.forEach(d => {
        const producto = state.menuItems.find(mi => mi.id === d.producto_id);
        const nombre = producto ? producto.nombre : `#${d.producto_id}`;
        opts += `<option value="item-${d.id}">📦 ${nombre}</option>`;
      });
    }
    targetSelect.innerHTML = opts;
  }
}

async function agregarAlPedido() {
  const oc = state.currentOcupada;
  if (!oc || !oc.orden) return;

  const orden = oc.orden;
  const mesa = state.tables.find(t => t.id === oc.mesaId);
  const principal = mesaPrincipalDe(mesa) || mesa;
  closeDetalleMesaOcupada();
  openOrderModal(principal?.id || oc.mesaId, principal?.numero || '?', orden);
}

function openPreCuenta() {
  const oc = state.currentOcupada;
  if (!oc || !oc.orden) return;

  const orden = oc.orden;
  const detalles = orden.detalles || [];
  const mesa = state.tables.find(t => t.id === oc.mesaId);
  const principal = mesaPrincipalDe(mesa) || mesa;
  const grupo = mesasDelGrupo(mesa);
  const now = new Date();
  const fecha = now.toLocaleDateString('es-NI');
  const hora = now.toLocaleTimeString('es-NI', { hour: '2-digit', minute: '2-digit' });
  const total = parseFloat(orden.total || 0);

  let lines = [];
  lines.push('════════════════════════════════');
  lines.push('    🍽️  SAZÓN CARIBEÑO');
  lines.push('════════════════════════════════');
  lines.push(`Fecha: ${fecha}  Hora: ${hora}`);
  const mesaTexto = principal
    ? (grupo.length > 1
      ? `${textoMesasGrupo(principal)}:`
      : `Mesa: ${principal.numero}`)
    : (orden.nombre_cliente ? `Cliente: ${orden.nombre_cliente}` : 'Para Llevar');
  lines.push(`${mesaTexto}   Orden: #${orden.id}`);
  lines.push('────────────────────────────────');

  detalles.forEach(d => {
    const producto = state.menuItems.find(mi => mi.id === d.producto_id);
    const nombre = producto ? producto.nombre : `#${d.producto_id}`;
    const lineTotal = parseFloat(d.precio_unitario) * d.cantidad;
    lines.push(`${d.cantidad}  ${nombre}`);
    lines.push(`    C$${parseFloat(d.precio_unitario).toFixed(2)} c/u = C$${lineTotal.toFixed(2)}`);
  });

  lines.push('────────────────────────────────');
  lines.push(`TOTAL:            C$${total.toFixed(2)}`);
  lines.push('════════════════════════════════');
  lines.push('    ¡Gracias por su preferencia!');

  const content = document.getElementById('pre-cuenta-content');
  content.innerHTML = `<pre style="margin:0;white-space:pre-wrap;font-family:monospace;font-size:13px;">${lines.join('\n')}</pre>`;
  document.getElementById('modal-pre-cuenta').classList.add('show');
}

function closePreCuenta() {
  document.getElementById('modal-pre-cuenta').classList.remove('show');
}

async function cerrarCuenta() {
  const oc = state.currentOcupada;
  if (!oc || !oc.orden) return;
  openMetodoPago(oc.orden, 'mesa');
}

/* =========================================================================
   Fusión de Mesas — grupo con color y una sola comanda
   ========================================================================= */
const PALETA_FUSION_UI = [
  '#1D4ED8', '#DC2626', '#111827', '#FFFFFF', '#F97316',
  '#7C3AED', '#38BDF8', '#6B7280', '#22C55E',
];
const NOMBRE_COLOR_FUSION = {
  '#1D4ED8': 'Azul',
  '#DC2626': 'Rojo',
  '#111827': 'Negro',
  '#FFFFFF': 'Blanco',
  '#F97316': 'Naranja',
  '#7C3AED': 'Morado',
  '#38BDF8': 'Celeste',
  '#6B7280': 'Gris',
  '#22C55E': 'Verde claro',
};

function normalizarColorFusion(color, semilla) {
  const valor = String(color || '').toUpperCase();
  if (PALETA_FUSION_UI.includes(valor)) return valor;
  const base = String(semilla || color || 'fusion');
  let hash = 0;
  for (let i = 0; i < base.length; i += 1) {
    hash = (hash * 31 + base.charCodeAt(i)) >>> 0;
  }
  return PALETA_FUSION_UI[hash % PALETA_FUSION_UI.length];
}

function textoContrasteFusion(hex) {
  const limpio = String(hex || '').replace('#', '');
  if (limpio.length !== 6) return 'var(--amarillo-solar)';
  const r = parseInt(limpio.slice(0, 2), 16);
  const g = parseInt(limpio.slice(2, 4), 16);
  const b = parseInt(limpio.slice(4, 6), 16);
  const luminancia = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminancia > 0.62 ? '#5b400C' : '#f1e246';
}

function mesaPrincipalDe(mesa) {
  if (!mesa || !mesa.grupo_fusion_id || mesa.mesa_principal_id === null || mesa.mesa_principal_id === undefined) {
    return mesa || null;
  }
  return state.tables.find(t => t.id === mesa.mesa_principal_id) || mesa;
}

function mesasDelGrupo(mesa) {
  if (!mesa) return [];
  if (!mesa.grupo_fusion_id) return [mesa];
  return state.tables
    .filter(t => t.grupo_fusion_id === mesa.grupo_fusion_id)
    .sort((a, b) => {
      const ra = a.mesa_principal_id === null ? 0 : 1;
      const rb = b.mesa_principal_id === null ? 0 : 1;
      return ra - rb || a.numero - b.numero;
    });
}

function textoMesasGrupo(mesa) {
  if (!mesa) return '';
  const numeros = mesasDelGrupo(mesa).map(t => t.numero);
  const lista = numeros.length > 2
    ? `${numeros.slice(0, -1).join(', ')} y ${numeros[numeros.length - 1]}`
    : numeros.join(' y ');
  return `${numeros.length > 1 ? 'Mesas' : 'Mesa'} ${lista}`;
}

function colorFusionLibre(grupoId) {
  const usados = new Set(
    (state.tables || [])
      .filter(t => t.grupo_fusion_id && t.grupo_fusion_id !== grupoId && t.color_fusion)
      .map(t => String(t.color_fusion).toLowerCase())
  );
  return PALETA_FUSION_UI.find(c => !usados.has(c.toLowerCase())) || null;
}

function colorFusionEnUso(color, grupoId) {
  const normalizado = String(color || '').toLowerCase();
  return (state.tables || []).some(t =>
    t.grupo_fusion_id
    && t.grupo_fusion_id !== grupoId
    && String(t.color_fusion || '').toLowerCase() === normalizado
  );
}

function renderFusionInfoEnDetalle(mesa) {
  const info = document.getElementById('oc-fusion-info');
  const boton = document.getElementById('btn-separar-mesa');
  if (!info) return;
  if (!mesa || !mesa.grupo_fusion_id) {
    info.hidden = true;
    info.innerHTML = '';
    if (boton) boton.style.display = 'none';
    return;
  }
  const grupo = mesasDelGrupo(mesa);
  const principal = grupo.find(t => t.mesa_principal_id === null);
  const color = /^#[0-9a-fA-F]{6}$/.test(mesa.color_fusion || '')
    ? normalizarColorFusion(mesa.color_fusion, mesa.grupo_fusion_id)
    : PALETA_FUSION_UI[0];
  info.hidden = false;
  info.innerHTML = `
    <span class="oc-fusion-color" style="background:${color};"></span>
    <div>
      <strong>Fusión activa${principal ? ` · Mesa principal ${principal.numero}` : ''}</strong>
      <p>${grupo.map(t => `Mesa ${t.numero}`).join(' · ')}</p>
      <p>Comparten una sola comanda y se cobran juntas.</p>
    </div>`;
  if (boton) {
    boton.style.display = '';
    boton.dataset.mesaId = mesa.id;
    boton.textContent = mesa.mesa_principal_id === null ? '➖ Separar Mesa Principal' : '➖ Separar de Fusión';
  }
}

function iniciarSeleccionFusionEnMapa(mesaId) {
  if (state.fusionSeleccionando) {
    cancelarSeleccionFusionEnMapa();
    return;
  }
  activeEstadoFilter = 'all';
  activeZonaFilter = 'all';
  document.querySelectorAll('[data-filter]').forEach(chip => {
    const active = chip.dataset.filter === 'all';
    chip.classList.toggle('active', active);
    chip.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('#zona-filters [data-zona]').forEach(chip => {
    const active = chip.dataset.zona === 'all';
    chip.classList.toggle('active', active);
    chip.setAttribute('aria-selected', String(active));
  });
  state.fusionSeleccionando = true;
  state.fusionSeleccionIds = [];
  document.body.classList.add('fusion-modo-seleccion');
  actualizarModoSeleccionFusion();
  applyTableFilters();
  seleccionarMesaEnMapaParaFusion(mesaId);
}

function actualizarModoSeleccionFusion() {
  const hint = document.getElementById('fusion-seleccion-hint');
  const hintText = document.getElementById('fusion-seleccion-hint-text');
  if (hint && hintText) {
    hint.hidden = !state.fusionSeleccionando;
    hintText.textContent = state.fusionSeleccionando
      ? state.fusionSeleccionIds.length
        ? 'Toca otra mesa para seleccionarla. Al elegirla, podrás escoger el color de la fusión.'
        : 'Toca las mesas que quieres fusionar.'
      : '';
  }
}

function cancelarSeleccionFusionEnMapa() {
  document.getElementById('modal-fusion-mesa')?.classList.remove('show');
  state.fusion = null;
  state.fusionSeleccionando = false;
  state.fusionSeleccionIds = [];
  document.body.classList.remove('fusion-modo-seleccion');
  actualizarModoSeleccionFusion();
  applyTableFilters();
}

function seleccionarMesaEnMapaParaFusion(mesaId) {
  const mesa = state.tables.find(t => t.id === mesaId);
  if (!mesa) return;
  if (!['LIBRE', 'OCUPADA'].includes(mesa.estado)) {
    return showToast('Solo puedes fusionar mesas libres u ocupadas.', 'warning');
  }

  const ids = state.fusionSeleccionIds;
  let agregoOtraMesa = false;
  if (!ids.length) {
    state.fusionSeleccionIds = mesa.grupo_fusion_id
      ? mesasDelGrupo(mesa).map(t => t.id)
      : [mesa.id];
  } else if (ids.includes(mesa.id)) {
    return showToast(`La Mesa ${mesa.numero} ya está seleccionada.`, 'info');
  } else {
    const grupoSeleccionado = new Set(
      ids.map(id => state.tables.find(t => t.id === id)?.grupo_fusion_id).filter(Boolean)
    );
    if (mesa.grupo_fusion_id && grupoSeleccionado.size
      && !grupoSeleccionado.has(mesa.grupo_fusion_id)) {
      return showToast('No se pueden unir mesas que ya pertenecen a fusiones distintas.', 'warning');
    }
    const miembros = mesa.grupo_fusion_id
      ? mesasDelGrupo(mesa).map(t => t.id)
      : [mesa.id];
    state.fusionSeleccionIds = [...new Set([...ids, ...miembros])];
    agregoOtraMesa = true;
  }

  applyTableFilters();
  actualizarModoSeleccionFusion();
  if (agregoOtraMesa && state.fusionSeleccionIds.length >= 2) abrirSelectorColorFusion();
}

function abrirSelectorColorFusion() {
  const mesas = state.fusionSeleccionIds
    .map(id => state.tables.find(t => t.id === id))
    .filter(Boolean);
  const grupos = [...new Set(mesas.map(m => m.grupo_fusion_id).filter(Boolean))];
  const grupo = grupos[0] || null;
  const colorGuardado = mesas
    .map(m => (m.color_fusion ? normalizarColorFusion(m.color_fusion, m.grupo_fusion_id) : null))
    .find(color => color && !colorFusionEnUso(color, grupo));
  state.fusion = {
    grupo,
    seleccion: mesas.map(m => m.id),
    color: colorGuardado || colorFusionLibre(grupo),
    guardando: false,
  };
  document.getElementById('fusion-seleccion-resumen').textContent =
    mesas.map(m => `Mesa ${m.numero}`).join(' · ');
  renderFusionColores();
  actualizarHintFusion();
  document.getElementById('modal-fusion-mesa').classList.add('show');
}

function agregarOtraMesaAFusion() {
  document.getElementById('modal-fusion-mesa')?.classList.remove('show');
  state.fusion = null;
  state.fusionSeleccionando = true;
  actualizarModoSeleccionFusion();
}

function cerrarFusionModal() {
  cancelarSeleccionFusionEnMapa();
}

function renderFusionColores() {
  const cont = document.getElementById('fusion-colores');
  const fusion = state.fusion;
  if (!cont || !fusion) return;
  cont.innerHTML = PALETA_FUSION_UI.map(color => {
    const on = String(fusion.color || '').toLowerCase() === color.toLowerCase();
    const bloqueado = colorFusionEnUso(color, fusion.grupo);
    const nombre = NOMBRE_COLOR_FUSION[color] || color;
    return `<button type="button" class="fusion-color${on ? ' on' : ''}${bloqueado ? ' ocupado' : ''}" style="background:${color};" data-fusion-color="${color}" aria-label="${nombre}${bloqueado ? ', en uso' : ''}" aria-pressed="${on}" title="${bloqueado ? `${nombre}: en uso por otra fusión` : `Usar ${nombre.toLowerCase()}`}" ${bloqueado ? 'disabled' : ''}>${bloqueado ? '<span aria-hidden="true">×</span>' : ''}</button>`;
  }).join('');
  const libres = PALETA_FUSION_UI.some(color => !colorFusionEnUso(color, fusion.grupo));
  if (!fusion.color && libres) {
    const primeroLibre = PALETA_FUSION_UI.find(color => !colorFusionEnUso(color, fusion.grupo));
    fusion.color = primeroLibre || null;
    renderFusionColores();
    return;
  }
  actualizarHintFusion();
}

function actualizarHintFusion() {
  const fusion = state.fusion;
  if (!fusion) return;
  const total = fusion.seleccion.length;
  const hint = document.getElementById('fusion-hint');
  if (hint) {
    const hayColor = PALETA_FUSION_UI.some(color => !colorFusionEnUso(color, fusion.grupo));
    hint.textContent = hayColor
      ? `Se fusionarán ${total} mesas. Los colores con × ya pertenecen a otra fusión.`
      : 'Todos los colores están en uso. Quita una fusión antes de continuar.';
  }
  const boton = document.getElementById('confirm-fusion-mesa');
  if (boton) {
    boton.disabled = total < 2 || !fusion.color || colorFusionEnUso(fusion.color, fusion.grupo)
      || Boolean(fusion.guardando);
  }
  const agregar = document.getElementById('btn-agregar-fusion-mesa');
  if (agregar) agregar.disabled = Boolean(fusion.guardando);
}

async function confirmarFusion() {
  const fusion = state.fusion;
  if (!fusion) return;
  if (fusion.seleccion.length < 2) return showToast('Selecciona al menos dos mesas', 'warning');
  if (!fusion.color || colorFusionEnUso(fusion.color, fusion.grupo)) {
    return showToast('Elige un color disponible para esta fusión.', 'warning');
  }
  if (fusion.guardando) return;
  fusion.guardando = true;
  actualizarHintFusion();
  try {
    const respuesta = await api('/salon/mesas/fusionar', {
      method: 'POST',
      body: JSON.stringify({ mesa_ids: fusion.seleccion, color: fusion.color }),
    });
    cerrarFusionModal();
    await loadTables();
    showToast(respuesta.mensaje || 'Mesas fusionadas', 'success');
  } catch {
    fusion.guardando = false;
    actualizarHintFusion();
  }
}

async function separarMesaFusion(mesaId) {
  const mesa = state.tables.find(t => t.id === mesaId);
  if (!mesa || !mesa.grupo_fusion_id) return showToast('La mesa no está fusionada', 'warning');
  if (!confirm(`¿Separar la Mesa ${mesa.numero} de la fusión?`)) return;
  const detalleAbierto = Boolean(document.getElementById('modal-detalle-mesa-ocupada')?.classList.contains('show'));
  try {
    const respuesta = await api(`/salon/mesas/${mesaId}/separar`, { method: 'POST' });
    document.getElementById('modal-detalle-mesa-ocupada')?.classList.remove('show');
    state.currentOcupada = null;
    await loadTables();
    showToast(respuesta.mensaje || `Mesa ${mesa.numero} separada de la fusión`, 'success');
    const destino = respuesta.mesa_principal_id || respuesta.mesas?.[0]?.id;
    const mesaDestino = state.tables.find(t => t.id === destino);
    if (detalleAbierto && mesaDestino && mesaDestino.estado === 'OCUPADA') {
      openDetalleMesaOcupada(destino);
    }
  } catch { /* handled by api() */ }
}

async function deshacerFusionMesas(mesaId) {
  const mesa = state.tables.find(t => t.id === mesaId);
  if (!mesa?.grupo_fusion_id) return showToast('La mesa no está fusionada', 'warning');
  const grupo = mesasDelGrupo(mesa);
  const numeros = grupo.map(t => t.numero).join(', ');
  if (!confirm(`¿Quitar la fusión de las mesas ${numeros}? Las comandas activas seguirán abiertas.`)) return;
  try {
    const respuesta = await api(`/salon/mesas/${mesaId}/desfusionar`, { method: 'POST' });
    await loadTables();
    showToast(respuesta.mensaje || 'Fusión quitada; las comandas siguen abiertas.', 'success');
  } catch { /* handled by api() */ }
}

/* =========================================================================
   Apodo de Mesa — asignar/limpiar apodo temporal de una mesa ocupada
   ========================================================================= */
async function guardarApodo() {
  const oc = state.currentOcupada;
  if (!oc) return;

  const input = document.getElementById('oc-apodo-input');
  const valor = (input?.value || '').trim();

  try {
    const mesa = await api(`/salon/mesas/${oc.mesaId}/apodo`, {
      method: 'PATCH',
      body: JSON.stringify({ apodo: valor }),
    });

    const local = state.tables.find(t => t.id === oc.mesaId);
    if (local) local.apodo = mesa.apodo || null;

    const etiquetaMesa = textoMesasGrupo(mesa);
    document.getElementById('oc-mesa-numero').textContent =
      mesa.apodo ? `${etiquetaMesa} · «${mesa.apodo}»` : etiquetaMesa;
    renderTables(state.tables);
    enriquecerMesasOcupadas();
    showToast(mesa.apodo ? `Apodo guardado: ${mesa.apodo}` : 'Apodo eliminado', 'success');
  } catch (err) {
    showToast(err.message || 'Error al guardar el apodo', 'error');
  }
}

/* =========================================================================
   Discount Application — Occupied Table
   ========================================================================= */
async function aplicarDescuentoOrder() {
  const oc = state.currentOcupada;
  if (!oc || !oc.orden) return showToast('No hay orden activa', 'error');

  const tipo = document.getElementById('oc-discount-type')?.value;
  const valor = parseFloat(document.getElementById('oc-discount-value')?.value);
  const target = document.getElementById('oc-discount-target')?.value;
  const motivo = document.getElementById('oc-discount-motivo')?.value.trim() || null;

  if (!valor || valor <= 0) return showToast('Ingresa un valor de descuento válido', 'warning');

  const ordenId = oc.orden.id;

  try {
    let orden;
    if (target === 'global') {
      orden = await api(`/ordenes/${ordenId}/descuento-global`, {
        method: 'POST',
        body: JSON.stringify({ tipo, valor, motivo }),
      });
    } else if (target && target.startsWith('item-')) {
      const detalleId = parseInt(target.replace('item-', ''));
      orden = await api(`/ordenes/${ordenId}/descuento-item`, {
        method: 'POST',
        body: JSON.stringify({ detalle_id: detalleId, tipo, valor, motivo }),
      });
    } else {
      return showToast('Selecciona un objetivo para el descuento', 'warning');
    }

    oc.orden = orden;
    renderOcItems(orden);
    document.getElementById('oc-discount-value').value = '';
    document.getElementById('oc-discount-motivo').value = '';
    showToast('Descuento aplicado correctamente', 'success');
  } catch { /* api() handles error */ }
}

/* =========================================================================
   Daily Orders History — Caja Screen
   ========================================================================= */
async function loadVentasDia() {
  try {
    const data = await api('/caja/ventas-dia');
    const totalEl = document.getElementById('vd-total');
    const ordenesEl = document.getElementById('vd-ordenes');
    if (totalEl) totalEl.textContent = 'C$' + parseFloat(data.total_ventas || 0).toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (ordenesEl) ordenesEl.textContent = data.total_ordenes || 0;
  } catch {
    showToast('No se pudieron cargar las ventas del día', 'error');
  }
}

let historialRango = { inicio: '', fin: '' };

function _queryHistorialRango() {
  if (historialRango.inicio && historialRango.fin) {
    return `?fecha_inicio=${encodeURIComponent(historialRango.inicio)}&fecha_fin=${encodeURIComponent(historialRango.fin)}`;
  }
  return '';
}

function formatFechaHoraHistorial(iso) {
  if (!iso) return { fecha: '—', hora: '', texto: '—' };
  const [fecha] = String(iso).split('T');
  const [anio, mes, dia] = (fecha || '').split('-');
  if (!anio) return { fecha: '—', hora: '', texto: '—' };
  const hora = formatLocalTime(iso);
  const fechaTxt = `${dia}/${mes}/${anio}`;
  return { fecha: fechaTxt, hora, texto: `${fechaTxt} · ${hora}` };
}

function filtrarHistorialOrdenes() {
  const desde = document.getElementById('historial-desde')?.value;
  const hasta = document.getElementById('historial-hasta')?.value;
  if (!desde || !hasta) {
    return showToast('Selecciona ambas fechas o usa Hoy / Limpiar', 'warning');
  }
  if (desde > hasta) {
    return showToast('La fecha inicial no puede ser posterior a la final', 'warning');
  }
  historialRango = { inicio: desde, fin: hasta };
  loadHistorialOrdenesDia('gestor');
}

function limpiarFiltroHistorial() {
  historialRango = { inicio: '', fin: '' };
  const desde = document.getElementById('historial-desde');
  const hasta = document.getElementById('historial-hasta');
  if (desde) desde.value = '';
  if (hasta) hasta.value = '';
  loadHistorialOrdenesDia('gestor');
}

function irHistorialHoy() {
  const hoy = obtenerAhoraManagua().fecha;
  const desde = document.getElementById('historial-desde');
  const hasta = document.getElementById('historial-hasta');
  if (desde) desde.value = hoy;
  if (hasta) hasta.value = hoy;
  historialRango = { inicio: hoy, fin: hoy };
  loadHistorialOrdenesDia('gestor');
}

async function loadHistorialOrdenesDia(target = 'gestor') {
  const container = document.getElementById(target === 'mesero' ? 'historial-ordenes-list-mesero' : 'historial-ordenes-list');
  if (!container) return;
  container.innerHTML = '<p style="text-align:center;color:color-mix(in srgb, #9ca3af var(--mix-ink-pct), var(--mix-ink-base));padding:12px;">Cargando historial…</p>';

  const query = target === 'gestor' ? _queryHistorialRango() : '';
  try {
    const data = await api('/caja/historial-diario' + query);
    renderHistorialOrdenesDia(data.ordenes || [], target);
  } catch {
    container.innerHTML = '<p style="text-align:center;color:color-mix(in srgb, #C54320 var(--mix-ink-pct), var(--mix-ink-base));padding:12px;">Error al cargar historial.</p>';
    return;
  }

  const rangoInfo = document.getElementById('historial-rango-info');
  if (rangoInfo) {
    rangoInfo.textContent = (historialRango.inicio && historialRango.fin)
      ? `Mostrando ${historialRango.inicio} al ${historialRango.fin}`
      : '';
  }
  const badge = document.getElementById('historial-ordenes-badge');
  if (badge) {
    badge.innerHTML = (historialRango.inicio && historialRango.fin)
      ? '<span class="material-symbols-outlined text-[15px]">date_range</span> Rango de fechas'
      : '<span class="material-symbols-outlined text-[15px]">receipt_long</span> Caja abierta';
  }
}

function renderHistorialOrdenesDia(ordenes, target = 'gestor') {
  const container = document.getElementById(target === 'mesero' ? 'historial-ordenes-list-mesero' : 'historial-ordenes-list');
  if (!container) return;

  if (ordenes.length === 0) {
    const enRango = target === 'gestor' && historialRango.inicio && historialRango.fin;
    container.innerHTML = enRango
      ? '<p class="ch-empty">Sin órdenes pagadas en el rango seleccionado.</p>'
      : '<p class="ch-empty">Sin órdenes pagadas en la caja actual todavía.</p>';
    return;
  }

  const sorted = [...ordenes].sort((a, b) => b.id - a.id);
  container.innerHTML = `
    <table class="cierre-hist-table">
      <thead>
        <tr>
          <th>N° Orden</th>
          <th>Mesa / Modalidad</th>
          <th>Fecha</th>
          <th class="right">Total</th>
          <th>Estado</th>
          ${target === 'gestor' ? '<th class="right">Acciones</th>' : ''}
        </tr>
      </thead>
      <tbody>
        ${sorted.map(o => {
          const mesa = o.mesa_id ? state.tables.find(t => t.id === o.mesa_id) : null;
          const mesaLabel = mesa ? textoMesasGrupo(mesa) : (o.nombre_cliente || 'Para Llevar');
          const modalidad = mesa ? 'Salón' : 'Para Llevar';
          const desc = parseFloat(o.descuento_total || 0);
          const fec = formatFechaHoraHistorial(o.fecha_creacion);
          const devueltos = (o.detalles || []).filter(d => (d.cantidad_devuelta || 0) > 0);
          const devueltosTxt = devueltos.length
            ? `<span class="td-sub" style="color:color-mix(in srgb, #F1E246 var(--mix-ink-pct), var(--mix-ink-base));">↩ ${devueltos.reduce((s, d) => s + d.cantidad_devuelta, 0)} devueltos</span>`
            : '';
          return `
            <tr>
              <td class="order-id">#${o.id}</td>
              <td>
                <span class="td-main">${mesaLabel}</span>
                <span class="td-sub">${modalidad}</span>
              </td>
              <td>
                <span class="td-main">${fec.hora || fec.fecha}</span>
                <span class="td-sub">${fec.fecha}</span>
              </td>
              <td class="right">
                <span class="td-total">C$${parseFloat(o.total).toFixed(2)}</span>
                ${desc > 0 ? `<span class="td-desc">−C$${desc.toFixed(2)} desc</span>` : ''}
                ${devueltosTxt}
              </td>
              <td>
                <span class="cierre-estado-badge ${o.estado === 'PAGADA' ? 'is-pagada' : 'is-otro'}">${o.estado}</span>
              </td>
              ${target === 'gestor' ? `<td class="right">
                <button type="button" class="btn-action admin-only" title="Devolver platillos" onclick="openDevolverItemModal(${o.id})">↩</button>
                <button type="button" class="btn-action btn-action-anular admin-only" title="Anular pedido (se conserva en auditoría)" onclick="openAnularOrdenModal(${o.id})">🚫</button>
                <button type="button" class="btn-action btn-action-danger admin-only" title="Eliminar definitivamente" onclick="openEliminarOrdenModal(${o.id})">🗑️</button>
              </td>` : ''}
            </tr>`;
        }).join('')}
      </tbody>
    </table>`;
}

function clearHistorialOrdenesDia() {
  const container = document.getElementById('historial-ordenes-list');
  if (container) container.innerHTML = '<p class="ch-empty">Historial limpiado tras el cierre de caja.</p>';
}

/* =========================================================================
   Historial mensual — cierres, órdenes y gastos
   ========================================================================= */
const MESES_LARGOS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

function _periodoMensualActual() {
  return obtenerAhoraManagua().fecha.slice(0, 7);
}

function _fechaReferenciaPeriodo(periodo) {
  if (periodo !== 'mensual') return null;
  const input = document.getElementById('historial-mensual-periodo');
  if (!input || !input.value) return null;
  const [anio, mes] = input.value.split('-').map(Number);
  const hoy = obtenerAhoraManagua().fecha;
  const [hoyAnio, hoyMes] = hoy.split('-').map(Number);
  if (anio === hoyAnio && mes === hoyMes) {
    return hoy;
  }
  const ultimoDia = new Date(anio, mes, 0).getDate();
  return `${anio}-${String(mes).padStart(2, '0')}-${String(ultimoDia).padStart(2, '0')}`;
}

function prepararHistorialMensual() {
  const input = document.getElementById('historial-mensual-periodo');
  if (input && !input.value) input.value = _periodoMensualActual();
  loadHistorialMensual(false);
}

async function loadHistorialMensual(sincronizarReporte = true) {
  const input = document.getElementById('historial-mensual-periodo');
  const cont = document.getElementById('historial-mensual-listas');
  if (!input || !cont) return;
  if (!input.value) return showToast('Selecciona un mes', 'warning');

  const [anio, mes] = input.value.split('-').map(Number);
  cont.innerHTML = '<p style="text-align:center;color:color-mix(in srgb, #9ca3af var(--mix-ink-pct), var(--mix-ink-base));padding:12px;">Cargando historial mensual…</p>';

  try {
    const data = await api(`/caja/cierres-mensual?mes=${mes}&anio=${anio}`);
    renderHistorialMensual(data);
  } catch {
    cont.innerHTML = '<p style="text-align:center;color:color-mix(in srgb, #C54320 var(--mix-ink-pct), var(--mix-ink-base));padding:12px;">Error al cargar historial mensual.</p>';
    return;
  }

  if (!sincronizarReporte) return;
  document.querySelectorAll('#screen-cuenta .period-tab').forEach(t => {
    t.classList.toggle('active', t.dataset.periodo === 'mensual');
  });
  loadCierreReportes('mensual', _fechaReferenciaPeriodo('mensual'));
}

function renderHistorialMensual(data) {
  const fmt = v => 'C$' + parseFloat(v || 0).toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const t = data.totales || {};

  const ventasEl = document.getElementById('hm-ventas');
  const gastosEl = document.getElementById('hm-gastos');
  const balanceEl = document.getElementById('hm-balance');
  const conteosEl = document.getElementById('hm-conteos');
  if (ventasEl) ventasEl.textContent = fmt(t.total_ventas);
  if (gastosEl) gastosEl.textContent = fmt(t.total_gastos);
  if (balanceEl) {
    balanceEl.textContent = fmt(t.balance_neto);
    balanceEl.classList.toggle('hm-total-value--rojo', (t.balance_neto || 0) < 0);
  }
  if (conteosEl) conteosEl.textContent = `${t.total_ordenes || 0} / ${t.total_cierres || 0}`;

  const ordenes = data.ordenes || [];
  const gastos = data.gastos || [];
  const cierres = data.cierres || [];
  const cont = document.getElementById('historial-mensual-listas');
  if (!cont) return;

  const ordenesHtml = ordenes.length ? `
    <table class="hm-tabla">
      <thead><tr><th>N° Orden</th><th>Fecha</th><th>Mesa / Modalidad</th><th class="right">Total</th><th class="right">Descuento</th></tr></thead>
      <tbody>
        ${ordenes.map(o => {
          const fec = formatFechaHoraHistorial(o.fecha_creacion);
          const mesa = o.mesa_id ? state.tables.find(x => x.id === o.mesa_id) : null;
          const mesaLabel = mesa ? textoMesasGrupo(mesa) : (o.nombre_cliente || 'Para Llevar');
          const desc = parseFloat(o.descuento_total || 0);
          return `<tr>
            <td class="order-id">#${o.id}</td>
            <td>${fec.texto}</td>
            <td>${escHtml(mesaLabel)}</td>
            <td class="right">C$${parseFloat(o.total || 0).toFixed(2)}</td>
            <td class="right">${desc > 0 ? `−C$${desc.toFixed(2)}` : '—'}</td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>` : '<p class="ch-empty">Sin órdenes en este mes.</p>';

  const gastosHtml = gastos.length ? `
    <table class="hm-tabla">
      <thead><tr><th>Fecha</th><th>Categoría</th><th>Concepto</th><th class="right">Monto</th><th>Cierre</th></tr></thead>
      <tbody>
        ${gastos.map(g => {
          const fec = formatFechaHoraHistorial(g.fecha);
          return `<tr>
            <td>${fec.texto}</td>
            <td>${escHtml(g.categoria || '')}</td>
            <td>${escHtml(g.concepto || '')}</td>
            <td class="right">C$${parseFloat(g.monto || 0).toFixed(2)}</td>
            <td>${g.cierre_caja_id ? `#${g.cierre_caja_id}` : 'Abierto'}</td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>` : '<p class="ch-empty">Sin gastos en este mes.</p>';

  const cierresHtml = cierres.length ? `
    <table class="hm-tabla">
      <thead><tr><th>Cierre</th><th>Fecha</th><th class="right">Órdenes</th><th class="right">Total ventas</th></tr></thead>
      <tbody>
        ${cierres.map(c => {
          const fec = formatFechaHoraHistorial(c.fecha_cierre);
          return `<tr>
            <td class="order-id">#${c.id}</td>
            <td>${fec.texto}</td>
            <td class="right">${c.total_ordenes}</td>
            <td class="right">C$${parseFloat(c.total_ventas || 0).toFixed(2)}</td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>` : '<p class="ch-empty">Sin cierres en este mes.</p>';

  const mesNombre = MESES_LARGOS[(data.mes || 1) - 1] || '';
  cont.innerHTML = `
    <p class="hm-periodo">${mesNombre} ${data.anio} · ${data.desde} al ${data.hasta}</p>
    <details class="hm-grupo" ${ordenes.length ? 'open' : ''}>
      <summary>Órdenes del mes (${ordenes.length})</summary>
      <div class="hm-tabla-wrap">${ordenesHtml}</div>
    </details>
    <details class="hm-grupo" ${gastos.length ? 'open' : ''}>
      <summary>Gastos del mes (${gastos.length})</summary>
      <div class="hm-tabla-wrap">${gastosHtml}</div>
    </details>
    <details class="hm-grupo">
      <summary>Cierres del mes (${cierres.length})</summary>
      <div class="hm-tabla-wrap">${cierresHtml}</div>
    </details>`;
}

/* =========================================================================
   Anulación / devolución de pedidos cobrados (Admin/Gerente)
   ========================================================================= */

async function openAnularOrdenModal(ordenId) {
  try {
    const orden = await api(`/ordenes/${ordenId}`);
    document.getElementById('anular-orden-id').value = orden.id;
    document.getElementById('anular-orden-texto').textContent =
      `#${orden.id} · ${(orden.detalles || []).length} ítem(s) · C$${parseFloat(orden.total).toFixed(2)}`;
    document.getElementById('anular-orden-motivo').value = '';
    document.getElementById('modal-anular-orden')?.classList.add('show');
  } catch { /* handled by api() */ }
}

function closeAnularOrdenModal() {
  document.getElementById('modal-anular-orden')?.classList.remove('show');
}

async function confirmarAnularOrden() {
  const id = document.getElementById('anular-orden-id').value;
  const motivo = document.getElementById('anular-orden-motivo').value.trim();
  if (!motivo) return showToast('El motivo de la anulación es obligatorio', 'warning');

  const btn = document.getElementById('confirm-anular-orden-btn');
  btn.disabled = true;
  btn.textContent = 'Anulando…';
  try {
    await api(`/ordenes/${id}/anular`, {
      method: 'POST',
      body: JSON.stringify({ motivo }),
    });
    closeAnularOrdenModal();
    showToast('Pedido anulado y registrado en auditoría', 'success');
    if (state.currentScreen === 'cuenta') { loadVentasDia(); loadHistorialOrdenesDia('gestor'); }
    if (state.currentScreen === 'comandero') loadCocinaOrdenes();
    loadTables();
  } catch { /* handled by api() */ }
  finally {
    btn.disabled = false;
    btn.textContent = 'Anular Pedido';
  }
}

async function openEliminarOrdenModal(ordenId) {
  try {
    const orden = await api(`/ordenes/${ordenId}`);
    document.getElementById('eliminar-orden-numero').textContent = `#${orden.id}`;
    document.getElementById('eliminar-orden-total').textContent =
      `C$${parseFloat(orden.total || 0).toFixed(2)}`;
    document.getElementById('eliminar-orden-motivo').value = '';
    document.getElementById('modal-eliminar-orden')?.classList.add('show');
  } catch { /* handled by api() */ }
}

function closeEliminarOrdenModal() {
  document.getElementById('modal-eliminar-orden')?.classList.remove('show');
}

async function confirmarEliminarOrden() {
  const numero = document.getElementById('eliminar-orden-numero').textContent.replace('#', '').trim();
  const motivo = document.getElementById('eliminar-orden-motivo').value.trim();
  if (!motivo) return showToast('El motivo de la eliminación es obligatorio', 'warning');
  if (!numero) return showToast('No se pudo identificar la orden', 'error');

  if (!confirm(`¿Eliminar definitivamente la orden #${numero}? Esta acción no se puede deshacer.`)) return;

  const btn = document.getElementById('confirm-eliminar-orden');
  btn.disabled = true;
  btn.textContent = 'Eliminando…';
  try {
    await api(`/ordenes/${numero}`, {
      method: 'DELETE',
      body: JSON.stringify({ motivo }),
    });
    closeEliminarOrdenModal();
    showToast('Orden eliminada definitivamente', 'success');
    if (state.currentScreen === 'cuenta') { loadVentasDia(); loadHistorialOrdenesDia('gestor'); }
    if (state.currentScreen === 'comandero') loadCocinaOrdenes();
    loadTables();
  } catch { /* handled by api() */ }
  finally {
    btn.disabled = false;
    btn.textContent = 'Eliminar';
  }
}

async function openDevolverItemModal(ordenId) {
  try {
    const orden = await api(`/ordenes/${ordenId}`);
    const vendibles = (orden.detalles || []).filter(d => (d.cantidad - (d.cantidad_devuelta || 0)) > 0);
    if (!vendibles.length) {
      return showToast('Esta orden no tiene ítems por devolver', 'warning');
    }
    document.getElementById('devolver-orden-id').value = orden.id;
    const sel = document.getElementById('devolver-detalle');
    sel.innerHTML = vendibles.map(d => {
      const vigentes = d.cantidad - (d.cantidad_devuelta || 0);
      return `<option value="${d.id}" data-max="${vigentes}">${escHtml(d.producto_nombre || ('Platillo #' + d.producto_id))} — quedan ${vigentes} de ${d.cantidad}</option>`;
    }).join('');
    const cant = document.getElementById('devolver-cantidad');
    cant.value = 1;
    cant.max = vendibles[0].cantidad - (vendibles[0].cantidad_devuelta || 0);
    document.getElementById('devolver-motivo').value = '';
    document.getElementById('modal-devolver-item')?.classList.add('show');
  } catch { /* handled by api() */ }
}

function closeDevolverItemModal() {
  document.getElementById('modal-devolver-item')?.classList.remove('show');
}

async function confirmarDevolverItem() {
  const ordenId = document.getElementById('devolver-orden-id').value;
  const sel = document.getElementById('devolver-detalle');
  const detalleId = sel.value;
  const max = parseInt(sel.options[sel.selectedIndex]?.dataset.max || '1', 10);
  const cantidad = parseInt(document.getElementById('devolver-cantidad').value, 10);
  const motivo = document.getElementById('devolver-motivo').value.trim();

  if (!cantidad || cantidad <= 0) return showToast('Ingresa una cantidad válida', 'warning');
  if (cantidad > max) return showToast(`Solo quedan ${max} unidad(es) por devolver`, 'warning');
  if (!motivo) return showToast('El motivo de la devolución es obligatorio', 'warning');

  const btn = document.getElementById('confirm-devolver-item-btn');
  btn.disabled = true;
  btn.textContent = 'Devolviendo…';
  try {
    await api(`/ordenes/${ordenId}/devolver-item`, {
      method: 'POST',
      body: JSON.stringify({ detalle_id: parseInt(detalleId, 10), cantidad, motivo }),
    });
    closeDevolverItemModal();
    showToast('Devolución registrada y total actualizado', 'success');
    if (state.currentScreen === 'cuenta') { loadVentasDia(); loadHistorialOrdenesDia('gestor'); }
    if (state.currentScreen === 'comandero') loadCocinaOrdenes();
  } catch { /* handled by api() */ }
  finally {
    btn.disabled = false;
    btn.textContent = 'Registrar Devolución';
  }
}

/* =========================================================================
   Venta Retroactiva — Modal + CRUD
   ========================================================================= */
let vrItems = [];

function openVentaRetroactivaModal() {
  const fechaInput = document.getElementById('vr-fecha');
  if (fechaInput) {
    fechaInput.value = obtenerAhoraManagua().fecha;
  }
  vrItems = [{ producto_id: '', cantidad: 1 }];
  renderVRItems();
  const tipoDesc = document.getElementById('vr-descuento-tipo');
  if (tipoDesc) tipoDesc.value = 'ninguno';
  sincronizarDescuentoVR();
  loadVRMesaSelect();
  document.getElementById('modal-venta-retroactiva')?.classList.add('show');
}

function closeVentaRetroactivaModal() {
  document.getElementById('modal-venta-retroactiva')?.classList.remove('show');
}

async function loadVRMesaSelect() {
  const select = document.getElementById('vr-mesa');
  if (!select) return;
  try {
    const zonas = await api('/salon/zonas');
    let html = '<option value="">Venta directa / Para llevar</option>';
    for (const z of zonas) {
      const mesas = z.mesas || [];
      if (!mesas.length) continue;
      html += `<optgroup label="${z.nombre}">`;
      for (const m of mesas) {
        html += `<option value="${m.id}">Mesa ${m.numero}</option>`;
      }
      html += '</optgroup>';
    }
    select.innerHTML = html;
  } catch { /* keep default option */ }
}

async function loadVRMenuItems() {
  if (!state.menuItems?.length) {
    try {
      state.menuItems = await api('/menu/items');
    } catch { return []; }
  }
  return state.menuItems.filter(m => m.disponible !== false);
}

async function renderVRItems() {
  const container = document.getElementById('vr-items-list');
  if (!container) return;
  const items = await loadVRMenuItems();
  const optionsHtml = items.map(m =>
    `<option value="${m.id}">${m.nombre} — C$${parseFloat(m.precio).toFixed(2)}</option>`
  ).join('');

  container.innerHTML = vrItems.map((item, i) => `
    <div style="display:flex;gap:8px;align-items:center;margin-bottom:8px;">
      <select class="form-input vr-item-producto" data-idx="${i}" style="flex:2;">
        <option value="">Seleccionar plato…</option>
        ${optionsHtml}
      </select>
      <input type="number" class="form-input vr-item-cantidad" data-idx="${i}" value="${item.cantidad}" min="1" style="width:60px;flex:0;">
      <button type="button" class="btn" onclick="removeVRItem(${i})" style="color:var(--rojo-cangrejo);background:none;border:none;font-size:18px;padding:0 6px;" title="Eliminar">✕</button>
    </div>
  `).join('');

  container.querySelectorAll('.vr-item-producto').forEach(sel => {
    sel.value = vrItems[sel.dataset.idx]?.producto_id || '';
    sel.addEventListener('change', () => {
      vrItems[sel.dataset.idx].producto_id = sel.value;
      updateVRTotal();
    });
  });
  container.querySelectorAll('.vr-item-cantidad').forEach(inp => {
    inp.addEventListener('input', () => {
      vrItems[inp.dataset.idx].cantidad = parseInt(inp.value) || 1;
      updateVRTotal();
    });
  });
  updateVRTotal();
}

function addVRItem() {
  vrItems.push({ producto_id: '', cantidad: 1 });
  renderVRItems();
}

function removeVRItem(idx) {
  vrItems.splice(idx, 1);
  if (!vrItems.length) vrItems.push({ producto_id: '', cantidad: 1 });
  renderVRItems();
}

function updateVRTotal() {
  let subtotal = 0;
  const items = state.menuItems || [];
  for (const item of vrItems) {
    const prod = items.find(p => String(p.id) === String(item.producto_id));
    if (prod) subtotal += parseFloat(prod.precio) * item.cantidad;
  }

  const tipo = document.getElementById('vr-descuento-tipo')?.value || 'ninguno';
  const valorIngresado = parseFloat(document.getElementById('vr-descuento-valor')?.value || '0') || 0;
  let descuento = 0;
  if (tipo === 'porcentaje') {
    descuento = subtotal * Math.min(Math.max(valorIngresado, 0), 100) / 100;
  } else if (tipo === 'monto') {
    descuento = Math.min(Math.max(valorIngresado, 0), subtotal);
  }
  const total = Math.max(subtotal - descuento, 0);

  const fmt = v => 'C$' + v.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const subEl = document.getElementById('vr-subtotal');
  const descEl = document.getElementById('vr-descuento');
  const totalEl = document.getElementById('vr-total');
  if (subEl) subEl.textContent = fmt(subtotal);
  if (descEl) descEl.textContent = `-${fmt(descuento)}`;
  if (totalEl) totalEl.textContent = fmt(total);
}

function sincronizarDescuentoVR() {
  const tipo = document.getElementById('vr-descuento-tipo')?.value || 'ninguno';
  const valor = document.getElementById('vr-descuento-valor');
  const motivo = document.getElementById('vr-descuento-motivo');
  const activo = tipo === 'porcentaje' || tipo === 'monto';
  if (valor) valor.disabled = !activo;
  if (motivo) motivo.disabled = !activo;
  if (!activo) {
    if (valor) valor.value = '';
    if (motivo) motivo.value = '';
  }
  updateVRTotal();
}

async function guardarVentaRetroactiva() {
  const fecha = document.getElementById('vr-fecha')?.value;
  const mesaId = document.getElementById('vr-mesa')?.value;

  if (!fecha) return showToast('Selecciona una fecha', 'warning');

  const detalles = vrItems
    .filter(item => item.producto_id)
    .map(item => ({
      producto_id: parseInt(item.producto_id),
      cantidad: item.cantidad,
    }));

  if (!detalles.length) return showToast('Agrega al menos un plato', 'warning');

  const tipoDesc = document.getElementById('vr-descuento-tipo')?.value || 'ninguno';
  const valorDesc = parseFloat(document.getElementById('vr-descuento-valor')?.value || '0') || 0;
  const motivoDesc = document.getElementById('vr-descuento-motivo')?.value.trim() || '';

  const body = { fecha, detalles };
  if (mesaId) body.mesa_id = parseInt(mesaId);
  if (tipoDesc === 'porcentaje' || tipoDesc === 'monto') {
    if (!(valorDesc > 0)) {
      return showToast('Ingresa un valor de descuento mayor a 0', 'warning');
    }
    body.descuento_tipo = tipoDesc;
    body.descuento_valor = valorDesc;
    if (motivoDesc) body.descuento_motivo = motivoDesc;
  }

  const btn = document.getElementById('save-venta-retroactiva');
  btn.disabled = true;
  btn.textContent = 'Registrando…';
  try {
    await api('/ordenes/retroactiva', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    closeVentaRetroactivaModal();
    showToast('Venta pasada registrada con éxito', 'success');
    loadCierreReportes('diario');
    loadHistorialOrdenesDia();
  } catch { /* handled by api() */ }
  finally {
    btn.disabled = false;
    btn.textContent = 'Registrar Venta';
  }
}

/* =========================================================================
   Ejecutar Cierre de Caja
   ========================================================================= */
async function ejecutarCierreCaja() {
  if (!confirm('¿Estás seguro de cerrar la caja? Se archivarán todas las órdenes pagadas y gastos de la caja actual.')) return;

  const btn = document.getElementById('btn-cerrar-caja');
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="material-symbols-outlined text-[18px]">progress_activity</span> Cerrando…'; }

  try {
    const data = await api('/caja/cierre', { method: 'POST' });
    showToast(`Caja cerrada: ${data.total_ordenes} órdenes archivadas, C$${parseFloat(data.total_ventas).toFixed(2)} en ventas`, 'success');
    clearHistorialOrdenesDia();
    loadCierreReportes('diario');
  } catch (err) {
    console.error('Error al cerrar la caja:', err);
    showToast(`Error al cerrar la caja: ${err.message}`, 'error', 5000);
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = '<span class="material-symbols-outlined text-[18px]">lock</span> Cerrar Caja'; }
  }
}

/* =========================================================================
   Cierre automático de caja (medianoche hora Managua)
   ========================================================================= */
function formatearFechaHoraCorta(iso) {
  if (!iso) return '—';
  const [fecha, hora] = String(iso).split('T');
  const [anio, mes, dia] = (fecha || '').split('-');
  if (!anio) return '—';
  const meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const etiquetaMes = meses[parseInt(mes, 10) - 1] || mes;
  const etiquetaHora = hora ? formatLocalTime(iso) : '';
  return `${parseInt(dia, 10)} ${etiquetaMes} ${anio}${etiquetaHora ? `, ${etiquetaHora}` : ''}`;
}

function renderCierreAutomatico(data) {
  state.cierreAutomatico = data;
  const boton = document.getElementById('btn-toggle-cierre-automatico');
  const etiqueta = document.getElementById('cierre-auto-switch-label');
  const estado = document.getElementById('cierre-auto-estado');
  if (!boton) return;

  const activo = !!data.activo;
  boton.setAttribute('aria-checked', activo ? 'true' : 'false');
  if (etiqueta) etiqueta.textContent = activo ? 'Activado' : 'Desactivado';

  if (!estado) return;
  if (activo) {
    const ultima = formatearFechaHoraCorta(data.ultima_ejecucion);
    if (data.ultima_fecha !== hoyISOLocal()) {
      estado.innerHTML = `<strong>Activo</strong> · cierre pendiente (se ejecutará en el próximo chequeo) · último: ${ultima}`;
      return;
    }
    const proxima = formatearFechaHoraCorta(data.proxima_ejecucion);
    estado.innerHTML =
      `<strong>Activo</strong> · próximo cierre: ${proxima} · último: ${ultima}`;
  } else {
    estado.textContent = 'Desactivado — la caja solo se cierra manualmente.';
  }
}

async function loadCierreAutomatico() {
  try {
    const data = await api('/caja/cierre-automatico', { silent: true });
    renderCierreAutomatico(data);
  } catch {
    const estado = document.getElementById('cierre-auto-estado');
    if (estado) estado.textContent = 'No se pudo cargar el estado del cierre automático.';
  }
}

async function toggleCierreAutomatico() {
  const boton = document.getElementById('btn-toggle-cierre-automatico');
  if (!boton) return;

  const activoActual = boton.getAttribute('aria-checked') === 'true';
  const nuevoEstado = !activoActual;

  if (!nuevoEstado && !confirm('¿Desactivar el cierre automático de caja? La caja quedará abierta hasta que alguien la cierre manualmente.')) return;

  boton.disabled = true;
  try {
    const data = await api('/caja/cierre-automatico', {
      method: 'PUT',
      body: JSON.stringify({ activo: nuevoEstado }),
      silent: true,
    });
    renderCierreAutomatico(data);
    showToast(
      nuevoEstado
        ? 'Cierre automático activado: la caja se cerrará a las 12:00 AM (hora Managua)'
        : 'Cierre automático desactivado',
      nuevoEstado ? 'success' : 'warning'
    );
  } catch {
    showToast('No se pudo actualizar el cierre automático', 'error');
  } finally {
    boton.disabled = false;
  }
}

/* =========================================================================
   Clock
   ========================================================================= */
function updateClock() {
  const now = new Date();
  const time = now.toLocaleTimeString('es-NI', { hour: '2-digit', minute: '2-digit' });
  const dateStr = now.toLocaleDateString('es-NI', { weekday: 'long', day: 'numeric', month: 'long' });
  [
    'salon-clock-m',
    'kds-clock-m',
    'carta-clock-m',
    'menu-mgmt-clock-m',
    'inventory-clock-m',
    'personal-clock-m',
    'cuenta-clock-m',
    'gastos-clock-m',
    'desktop-clock',
  ].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.textContent = time;
  });
  const fecha = document.getElementById('desktop-date');
  if (fecha) fecha.textContent = dateStr;
}

/* =========================================================================
   Estudio de Mercado (IA)
   ========================================================================= */
const EM_ETIQUETAS_PERIODO = { DIA: 'Día', SEMANA: 'Semana', MES: 'Mes', ANIO: 'Año' };
const EM_ESTADOS = {
  GENERANDO: { texto: 'Generando…', clase: 'em-badge-generando' },
  COMPLETADO: { texto: 'Listo', clase: 'em-badge-listo' },
  ERROR: { texto: 'Falló', clase: 'em-badge-error' },
};
const EM_BLOQUES = [
  { clave: 'metodos_pago', titulo: 'Métodos de pago', icono: 'credit_card' },
  { clave: 'ganancias', titulo: 'Ganancias y margen', icono: 'trending_up' },
  { clave: 'populares', titulo: 'Productos populares', icono: 'local_fire_department' },
  { clave: 'perdidas', titulo: 'Pérdidas y fugas', icono: 'trending_down' },
];

state.estudioPeriodo = 'SEMANA';
state.estudios = [];
state.estudioAbierto = null;
state.estudioPoll = null;
state.chatEstudio = [];
state.documentosEstudio = [];
state.documentoAdjunto = null;
state.pendingEstudioId = null;

function emFecha(iso) {
  if (!iso) return '';
  const partes = String(iso).slice(0, 10).split('-');
  if (partes.length !== 3) return String(iso);
  return `${partes[2]}/${partes[1]}/${partes[0]}`;
}

function emTexto(valor) {
  return escHtml(valor ?? '').replace(/\n/g, '<br>');
}

function emMoneda(valor) {
  const numero = Number(valor || 0);
  return `C$${numero.toFixed(2)}`;
}

function emPeriodoActual() {
  return EM_ETIQUETAS_PERIODO[state.estudioPeriodo] ? state.estudioPeriodo : 'MES';
}

function renderEmPeriodos() {
  document.querySelectorAll('#em-periodos .em-chip').forEach(chip => {
    const activo = chip.dataset.periodo === state.estudioPeriodo;
    chip.classList.toggle('active', activo);
    chip.setAttribute('aria-selected', activo ? 'true' : 'false');
  });
}

function renderEmEstado(tipo, mensaje, opciones = {}) {
  const contenedor = document.getElementById('em-estado');
  if (!contenedor) return;
  const iconos = { info: 'schedule', error: 'error', ok: 'check_circle' };
  const boton = opciones.reintentar
    ? '<button type="button" class="em-link em-estado-accion" onclick="generarEstudioMercado()">Reintentar</button>'
    : '';
  contenedor.className = `em-status em-status-${tipo}`;
  contenedor.innerHTML = `
    <span class="material-symbols-outlined text-[20px]">${iconos[tipo] || 'info'}</span>
    <div class="em-status-copy">${emTexto(mensaje)}</div>
    ${boton}
  `;
  contenedor.hidden = false;
}

function ocultarEmEstado() {
  const contenedor = document.getElementById('em-estado');
  if (contenedor) contenedor.hidden = true;
}

async function loadEstudioMercado() {
  renderEmPeriodos();
  const historial = document.getElementById('em-historial');
  if (historial) historial.innerHTML = '<p class="em-empty">Cargando análisis…</p>';
  const [estudios, documentos, mensajes] = await Promise.allSettled([
    api('/estudio-mercado/', { silent: true }),
    api('/estudio-mercado/documentos', { silent: true }),
    api('/estudio-mercado/chat/historial', { silent: true }),
  ]);
  state.estudios = estudios.status === 'fulfilled' ? estudios.value || [] : [];
  state.documentosEstudio = documentos.status === 'fulfilled' ? documentos.value || [] : [];
  state.chatEstudio = mensajes.status === 'fulfilled' ? mensajes.value || [] : [];
  renderHistorialEstudios();
  renderDocumentosEstudio();
  renderChatEstudio();

  if (estudios.status === 'rejected') {
    if (historial) {
      historial.innerHTML = `<p class="em-empty em-empty-error">${escHtml(estudios.reason?.message || 'No se pudo cargar el módulo')}</p>`;
    }
    return;
  }

  const pendiente = state.pendingEstudioId;
  state.pendingEstudioId = null;
  if (pendiente) {
    await abrirEstudio(pendiente);
    return;
  }
  if (!state.estudioAbierto) {
    const ultimo = state.estudios.find(e => e.estado === 'COMPLETADO') || state.estudios[0];
    if (ultimo) await abrirEstudio(ultimo.id);
  }
}

function renderHistorialEstudios() {
  const contenedor = document.getElementById('em-historial');
  if (!contenedor) return;
  if (!state.estudios.length) {
    contenedor.innerHTML = '<p class="em-empty">Todavía no hay análisis. Genera el primero con el botón de arriba.</p>';
    return;
  }
  contenedor.innerHTML = state.estudios.map(estudio => {
    const estado = EM_ESTADOS[estudio.estado] || EM_ESTADOS.GENERANDO;
    const activo = state.estudioAbierto?.id === estudio.id ? ' em-historial-item-on' : '';
    const origen = estudio.tipo === 'AUTOMATICO' ? 'Automático' : 'Manual';
    return `
      <button type="button" class="em-historial-item${activo}" onclick="abrirEstudio(${estudio.id})">
        <div class="em-historial-top">
          <span class="em-historial-periodo">${EM_ETIQUETAS_PERIODO[estudio.periodo] || estudio.periodo}</span>
          <span class="em-badge ${estado.clase}">${estado.texto}</span>
        </div>
        <div class="em-historial-titulo">${emTexto(estudio.titulo || 'Estudio sin título')}</div>
        <div class="em-historial-meta">${emFecha(estudio.desde)} → ${emFecha(estudio.hasta)} · ${origen}</div>
      </button>
    `;
  }).join('');
}

async function generarEstudioMercado() {
  const boton = document.getElementById('em-btn-generar');
  if (!boton || boton.disabled) return;
  const periodo = emPeriodoActual();
  boton.disabled = true;
  boton.dataset.texto = boton.innerHTML;
  boton.innerHTML = '<span class="material-symbols-outlined text-[18px]">hourglass_top</span> Analizando…';
  ocultarEmEstado();
  try {
    const estudio = await api('/estudio-mercado/generar', {
      method: 'POST',
      body: JSON.stringify({ periodo }),
    });
    state.estudios = [estudio, ...state.estudios.filter(e => e.id !== estudio.id)];
    renderHistorialEstudios();
    if (estudio.estado === 'GENERANDO') {
      renderEmEstado('info', 'La IA está analizando las ventas, compras y temporada del periodo. Esto puede tardar un minuto.');
      renderEmDetalle(estudio);
      await pollEstudio(estudio.id);
    } else {
      await abrirEstudio(estudio.id);
    }
  } catch (error) {
    renderEmEstado('error', error.message || 'No se pudo iniciar el análisis.', { reintentar: true });
  } finally {
    boton.disabled = false;
    if (boton.dataset.texto) boton.innerHTML = boton.dataset.texto;
  }
}

function detenerPollEstudio() {
  if (state.estudioPoll) {
    clearTimeout(state.estudioPoll);
    state.estudioPoll = null;
  }
}

async function pollEstudio(estudioId, intentos = 0) {
  detenerPollEstudio();
  if (intentos > 90) {
    renderEmEstado('error', 'El análisis está tardando más de lo normal. Vuelve a intentarlo en unos minutos.');
    return;
  }
  state.estudioPoll = setTimeout(async () => {
    try {
      const estudio = await api(`/estudio-mercado/${estudioId}`, { silent: true });
      state.estudios = state.estudios.map(e => (e.id === estudio.id ? estudio : e));
      renderHistorialEstudios();
      if (estudio.estado === 'GENERANDO') {
        void pollEstudio(estudioId, intentos + 1);
        return;
      }
      await abrirEstudio(estudioId);
    } catch (error) {
      if (intentos < 4) {
        void pollEstudio(estudioId, intentos + 1);
        return;
      }
      renderEmEstado('error', error.message || 'No se pudo consultar el estado del análisis.');
    }
  }, 4000);
}

async function abrirEstudio(estudioId) {
  try {
    const estudio = await api(`/estudio-mercado/${estudioId}`, { silent: true });
    state.estudioAbierto = estudio;
    renderHistorialEstudios();
    renderEmDetalle(estudio);
    if (estudio.estado === 'GENERANDO') {
      renderEmEstado('info', 'La IA sigue analizando este periodo…');
      void pollEstudio(estudioId);
    } else {
      ocultarEmEstado();
    }
  } catch (error) {
    renderEmEstado('error', error.message || 'No se pudo abrir el análisis.');
  }
}

function renderEmDetalle(estudio) {
  const contenedor = document.getElementById('em-detalle');
  if (!contenedor) return;
  state.estudioAbierto = estudio;
  if (!estudio) {
    contenedor.innerHTML = '';
    return;
  }

  if (estudio.estado === 'GENERANDO') {
    contenedor.innerHTML = `
      <div class="em-panel em-cargando">
        <span class="em-spinner" aria-hidden="true"></span>
        <p class="em-cargando-titulo">Analizando ${EM_ETIQUETAS_PERIODO[estudio.periodo] || estudio.periodo} · ${emFecha(estudio.desde)} → ${emFecha(estudio.hasta)}</p>
        <p class="em-cargando-sub">Cruzando ventas, compras, temporada, métodos de pago y popularidad de productos.</p>
      </div>
    `;
    return;
  }

  if (estudio.estado === 'ERROR') {
    contenedor.innerHTML = `
      <div class="em-panel em-cargando">
        <span class="material-symbols-outlined text-[36px] em-icono-error">error</span>
        <p class="em-cargando-titulo">No se pudo completar el análisis</p>
        <p class="em-cargando-sub">${emTexto(estudio.error || 'La IA no devolvió una respuesta válida.')}</p>
        <button type="button" class="em-generate em-generate-inline" onclick="generarEstudioMercado()">Reintentar</button>
      </div>
    `;
    return;
  }

  const analisis = estudio.analisis || {};
  const metricas = estudio.metricas || {};
  const ventas = metricas.ventas || {};
  const rentabilidad = metricas.rentabilidad || {};
  const temporada = metricas.temporada || {};

  const tiles = [
    { etiqueta: 'Ingresos del periodo', valor: emMoneda(ventas.ingresos), icono: 'payments' },
    { etiqueta: 'Órdenes cobradas', valor: String(ventas.ordenes ?? 0), icono: 'receipt_long' },
    { etiqueta: 'Ticket promedio', valor: emMoneda(ventas.ticket_promedio), icono: 'shopping_basket' },
    { etiqueta: 'Margen estimado', valor: `${Number(rentabilidad.margen_pct || 0).toFixed(1)}%`, icono: 'percent' },
  ];

  const fortalezas = (estudio.fortalezas || []).map(t => `<li>${emTexto(t)}</li>`).join('');
  const debilidades = (estudio.debilidades || []).map(t => `<li>${emTexto(t)}</li>`).join('');

  const bloques = EM_BLOQUES.map(({ clave, titulo, icono }) => {
    const bloque = analisis[clave];
    if (!bloque) return '';
    const recomendaciones = Array.isArray(bloque.recomendaciones)
      ? bloque.recomendaciones.map(r => `<li>${emTexto(r)}</li>`).join('')
      : '';
    return `
      <article class="em-panel em-bloque">
        <h3 class="em-bloque-titulo">
          <span class="material-symbols-outlined text-[20px]">${icono}</span> ${titulo}
        </h3>
        <p class="em-bloque-texto">${emTexto(bloque.analisis || '')}</p>
        ${recomendaciones ? `<ul class="em-lista em-lista-acciones">${recomendaciones}</ul>` : ''}
      </article>
    `;
  }).join('');

  const estrategias = Array.isArray(analisis.estrategias)
    ? analisis.estrategias.map(estrategia => {
      if (!estrategia || typeof estrategia !== 'object') return '';
      const impacto = String(estrategia.impacto || 'MEDIO').toUpperCase();
      const esfuerzo = String(estrategia.esfuerzo || 'MEDIO').toUpperCase();
      return `
        <article class="em-estrategia">
          <div class="em-estrategia-head">
            <h4>${emTexto(estrategia.titulo || 'Acción')}</h4>
            <span class="em-tag em-tag-${impacto.toLowerCase()}">Impacto ${impacto}</span>
            <span class="em-tag em-tag-${esfuerzo.toLowerCase()}">Esfuerzo ${esfuerzo}</span>
          </div>
          <p>${emTexto(estrategia.detalle || '')}</p>
        </article>
      `;
    }).join('')
    : '';

  const proximos = Array.isArray(analisis.proximos_pasos)
    ? analisis.proximos_pasos.map(p => `<li>${emTexto(p)}</li>`).join('')
    : '';

  contenedor.innerHTML = `
    <div class="em-panel em-resumen">
      <div class="em-resumen-head">
        <div class="min-w-0">
          <span class="em-resumen-periodo">${EM_ETIQUETAS_PERIODO[estudio.periodo] || estudio.periodo} · ${emFecha(estudio.desde)} → ${emFecha(estudio.hasta)}</span>
          <h2 class="em-resumen-titulo">${emTexto(estudio.titulo || 'Estudio de mercado')}</h2>
        </div>
        <span class="em-tag em-tag-temporada">Temporada ${emTexto(temporada.temporada || 'MEDIA')} · ${emTexto(temporada.estacion || 'Seca')}</span>
      </div>
      <p class="em-resumen-texto">${emTexto(estudio.resumen || '')}</p>
    </div>

    <div class="em-tiles">${tiles.map(tile => `
      <div class="em-tile">
        <span class="material-symbols-outlined text-[20px]">${tile.icono}</span>
        <div>
          <span class="em-tile-valor">${tile.valor}</span>
          <span class="em-tile-etiqueta">${tile.etiqueta}</span>
        </div>
      </div>`).join('')}
    </div>

    <div class="em-grid-2">
      <article class="em-panel em-bloque em-bloque-fortalezas">
        <h3 class="em-bloque-titulo"><span class="material-symbols-outlined text-[20px]">military_tech</span> Fortalezas</h3>
        <ul class="em-lista">${fortalezas || '<li>Sin datos suficientes en el periodo.</li>'}</ul>
      </article>
      <article class="em-panel em-bloque em-bloque-debilidades">
        <h3 class="em-bloque-titulo"><span class="material-symbols-outlined text-[20px]">warning</span> Debilidades</h3>
        <ul class="em-lista">${debilidades || '<li>Sin datos suficientes en el periodo.</li>'}</ul>
      </article>
    </div>

    ${bloques}

    ${estrategias ? `<section class="em-panel em-bloque">
      <h3 class="em-bloque-titulo"><span class="material-symbols-outlined text-[20px]">lightbulb</span> Estrategias recomendadas</h3>
      <div class="em-estrategias">${estrategias}</div>
    </section>` : ''}

    ${proximos ? `<section class="em-panel em-bloque">
      <h3 class="em-bloque-titulo"><span class="material-symbols-outlined text-[20px]">checklist</span> Próximos pasos</h3>
      <ul class="em-lista em-lista-acciones">${proximos}</ul>
    </section>` : ''}

    <div class="em-pie">
      <span>Generado ${emFecha((estudio.completado_en || estudio.creado_en || '').slice(0, 10))}${estudio.modelo_ia ? ` · ${emTexto(estudio.modelo_ia)}` : ''}</span>
      <div class="em-pie-acciones">
        <button type="button" class="em-descargar" id="em-btn-descargar" onclick="descargarEstudioMercado(${estudio.id})">
          <span class="material-symbols-outlined">download</span> Descargar informe
        </button>
        <button type="button" class="em-link em-link-danger" onclick="eliminarEstudioMercado(${estudio.id})">Eliminar análisis</button>
      </div>
    </div>
  `;
}

async function descargarEstudioMercado(estudioId) {
  const boton = document.getElementById('em-btn-descargar');
  const estudio = state.estudios.find(e => e.id === estudioId) || state.estudioAbierto;
  if (boton) boton.disabled = true;
  try {
    const respuesta = await fetch(`${API_BASE}/estudio-mercado/${estudioId}/exportar`, {
      headers: state.token ? { Authorization: `Bearer ${state.token}` } : {},
      cache: 'no-store',
    });
    if (!respuesta.ok) {
      let detalle = `No se pudo descargar el informe (HTTP ${respuesta.status})`;
      try {
        const error = await respuesta.json();
        if (error && error.detail) detalle = error.detail;
      } catch {
        /* la respuesta no era JSON */
      }
      throw new Error(detalle);
    }
    const blob = await respuesta.blob();
    const url = URL.createObjectURL(blob);
    const enlace = document.createElement('a');
    const fecha = estudio?.desde ? String(estudio.desde).slice(0, 10) : 'informe';
    enlace.href = url;
    enlace.download = `estudio-mercado-${fecha}.html`;
    document.body.appendChild(enlace);
    enlace.click();
    enlace.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast('Informe descargado. Ábrelo y usa "Imprimir / Guardar PDF".', 'success', 7000);
  } catch (error) {
    showToast(error.message || 'No se pudo descargar el informe', 'error', 6000);
  } finally {
    if (boton) boton.disabled = false;
  }
}

async function eliminarEstudioMercado(estudioId) {
  if (!confirm('¿Eliminar este análisis de mercado? Esta acción no se puede deshacer.')) return;
  try {
    await api(`/estudio-mercado/${estudioId}`, { method: 'DELETE' });
    state.estudios = state.estudios.filter(e => e.id !== estudioId);
    if (state.estudioAbierto?.id === estudioId) {
      state.estudioAbierto = null;
      const contenedor = document.getElementById('em-detalle');
      if (contenedor) contenedor.innerHTML = '';
      ocultarEmEstado();
    }
    renderHistorialEstudios();
    showToast('Análisis eliminado', 'success');
  } catch (error) {
    showToast(error.message || 'No se pudo eliminar el análisis', 'error');
  }
}

/* ----------------------------- Chat ----------------------------- */

function renderChatEstudio() {
  const contenedor = document.getElementById('em-chat-mensajes');
  if (!contenedor) return;
  if (!state.chatEstudio.length) {
    contenedor.innerHTML = '<p class="em-empty">Pregunta lo que necesites: ventas, costos, menú, personal o marketing.</p>';
    return;
  }
  contenedor.innerHTML = state.chatEstudio.map(mensaje => {
    const esUsuario = mensaje.rol === 'USUARIO';
    const clases = [
      'em-msg',
      esUsuario ? 'em-msg-usuario' : 'em-msg-asesor',
      mensaje.permitido === false ? 'em-msg-bloqueado' : '',
    ].filter(Boolean).join(' ');
    return `<div class="${clases}">${emTexto(mensaje.contenido)}</div>`;
  }).join('');
  contenedor.scrollTop = contenedor.scrollHeight;
}

async function enviarConsultaEstudio(evento) {
  if (evento) evento.preventDefault();
  const input = document.getElementById('em-chat-input');
  const boton = document.getElementById('em-btn-enviar');
  const texto = (input?.value || '').trim();
  if (!texto || !boton || boton.disabled) return;

  const documentoId = state.documentoAdjunto?.id || null;
  state.chatEstudio.push({ rol: 'USUARIO', contenido: texto, permitido: true });
  if (input) input.value = '';
  renderChatEstudio();

  boton.disabled = true;
  boton.textContent = 'Pensando…';
  try {
    const respuesta = await api('/estudio-mercado/chat', {
      method: 'POST',
      body: JSON.stringify({ mensaje: texto, documento_id: documentoId }),
      silent: true,
    });
    state.chatEstudio.push({
      rol: 'ASISTENTE',
      contenido: respuesta.respuesta,
      permitido: respuesta.permitido,
    });
    renderChatEstudio();
  } catch (error) {
    showToast(error.message || 'No se pudo obtener la respuesta del asesor', 'error', 6000);
  } finally {
    boton.disabled = false;
    boton.textContent = 'Enviar';
    if (input) input.focus();
  }
}

async function limpiarChatEstudio() {
  if (!state.chatEstudio.length) return;
  if (!confirm('¿Borrar toda la conversación con el asesor?')) return;
  try {
    await api('/estudio-mercado/chat/historial', { method: 'DELETE' });
    state.chatEstudio = [];
    renderChatEstudio();
  } catch (error) {
    showToast(error.message || 'No se pudo limpiar el chat', 'error');
  }
}

/* -------------------------- Documentos -------------------------- */

function renderDocumentosEstudio() {
  const contenedor = document.getElementById('em-documentos');
  if (!contenedor) return;
  if (!state.documentosEstudio.length) {
    contenedor.innerHTML = '';
    return;
  }
  contenedor.innerHTML = state.documentosEstudio.map(documento => `
    <div class="em-doc">
      <span class="material-symbols-outlined text-[18px]">description</span>
      <div class="em-doc-copy">
        <span class="em-doc-nombre">${emTexto(documento.nombre)}</span>
        <span class="em-doc-meta">${emTexto(documento.tipo_archivo)} · ${documento.caracteres} caracteres</span>
      </div>
      <button type="button" class="em-doc-accion" onclick="adjuntarDocumento(${documento.id})" title="Usar en la próxima consulta">Adjuntar</button>
      <button type="button" class="em-doc-accion em-link-danger" onclick="eliminarDocumentoEstudio(${documento.id})" title="Eliminar">✕</button>
    </div>
  `).join('');
}

function adjuntarDocumento(documentoId) {
  const documento = state.documentosEstudio.find(d => d.id === documentoId);
  if (!documento) return;
  state.documentoAdjunto = documento;
  const chip = document.getElementById('em-adjunto');
  if (chip) {
    chip.hidden = false;
    chip.innerHTML = `
      <span class="material-symbols-outlined text-[16px]">attach_file</span>
      <span>${emTexto(documento.nombre)}</span>
      <button type="button" class="em-chip-quitar" onclick="quitarDocumentoAdjunto()" title="Quitar">✕</button>
    `;
  }
}

function quitarDocumentoAdjunto() {
  state.documentoAdjunto = null;
  const chip = document.getElementById('em-adjunto');
  if (chip) {
    chip.hidden = true;
    chip.innerHTML = '';
  }
}

async function subirDocumentoEstudio(archivo) {
  if (!archivo) return;
  const chip = document.getElementById('em-adjunto');
  if (chip) {
    chip.hidden = false;
    chip.innerHTML = '<span class="em-spinner em-spinner-sm" aria-hidden="true"></span><span>Extrayendo texto de ' + escHtml(archivo.name) + '…</span>';
  }
  const datos = new FormData();
  datos.append('archivo', archivo);
  try {
    const documento = await api('/estudio-mercado/documentos', {
      method: 'POST',
      body: datos,
      silent: true,
    });
    state.documentosEstudio = [documento, ...state.documentosEstudio];
    renderDocumentosEstudio();
    adjuntarDocumento(documento.id);
    showToast(`Documento listo: ${documento.caracteres} caracteres extraídos`, 'success');
  } catch (error) {
    quitarDocumentoAdjunto();
    showToast(error.message || 'No se pudo leer el documento', 'error', 7000);
  } finally {
    const input = document.getElementById('em-doc-input');
    if (input) input.value = '';
  }
}

async function eliminarDocumentoEstudio(documentoId) {
  if (!confirm('¿Eliminar este documento del módulo?')) return;
  try {
    await api(`/estudio-mercado/documentos/${documentoId}`, { method: 'DELETE' });
    state.documentosEstudio = state.documentosEstudio.filter(d => d.id !== documentoId);
    if (state.documentoAdjunto?.id === documentoId) quitarDocumentoAdjunto();
    renderDocumentosEstudio();
  } catch (error) {
    showToast(error.message || 'No se pudo eliminar el documento', 'error');
  }
}

/* =========================================================================
   Event Listeners
   ========================================================================= */
document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('btn-cancelar-fusion-mapa')?.addEventListener('click', cancelarSeleccionFusionEnMapa);
  document.addEventListener('click', event => {
    const target = event.target instanceof Element
      ? event.target.closest('button[aria-label="Notificaciones"]')
      : null;
    if (target) alternarNotificaciones();
  });
  document.addEventListener('click', event => {
    const target = event.target instanceof Element
      ? event.target.closest('button[aria-label="Buscar"], button[aria-label="Buscar platillo"]')
      : null;
    if (!target) return;
    if (state.currentScreen !== 'menu-view') navigateTo('menu-view');
    setTimeout(() => document.getElementById('menu-search')?.focus(), 0);
  });
  document.getElementById('notifications-close')?.addEventListener('click', () => cerrarNotificaciones({ devolverFoco: true }));
  document.getElementById('notifications-push-toggle')?.addEventListener('click', alternarAjustesNotificaciones);
  try {
    aplicarAjustesNotificaciones(localStorage.getItem(NOTIF_AJUSTES_KEY) === '1');
  } catch (error) {
    aplicarAjustesNotificaciones(false);
  }
  document.getElementById('notifications-novedades')?.addEventListener('click', () => {
    void abrirNovedades();
  });
  document.getElementById('close-novedades')?.addEventListener('click', cerrarNovedades);
  document.getElementById('novedades-entendido')?.addEventListener('click', cerrarNovedades);
  document.getElementById('modal-novedades')?.addEventListener('click', event => {
    if (event.target === event.currentTarget) cerrarNovedades();
  });
  document.getElementById('notifications-clear')?.addEventListener('click', () => {
    const boton = document.getElementById('notifications-clear');
    if (boton?.dataset.modo === 'restablecer') {
      guardarNotificacionesVistas({});
    } else {
      limpiarNotificacionesVistas(notificacionesVisibles);
    }
    void cargarNotificaciones();
  });
  document.querySelectorAll('[data-push-toggle]').forEach(boton => {
    boton.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      alternarNotificacionesPush();
    });
  });
  document.getElementById('push-avisos-fuera-turno')?.addEventListener('change', event => {
    void alternarAvisosFueraDeTurno(event.target.checked);
  });
  document.getElementById('push-avisos-cocina')?.addEventListener('change', event => {
    void alternarPreferenciaPush('avisos_cocina', event.target.checked);
  });
  document.getElementById('push-avisos-mesero')?.addEventListener('change', event => {
    void alternarPreferenciaPush('avisos_mesero', event.target.checked);
  });
  document.getElementById('push-avisos-mesero-todas')?.addEventListener('change', event => {
    void alternarPreferenciaPush('avisos_mesero_todas', event.target.checked);
  });
  document.getElementById('avisos-usuario-mesero')?.addEventListener('change', sincronizarFilasAvisosUsuario);
  document.getElementById('close-avisos-usuario')?.addEventListener('click', closeAvisosUsuarioModal);
  document.getElementById('cancel-avisos-usuario')?.addEventListener('click', closeAvisosUsuarioModal);
  document.getElementById('confirm-avisos-usuario')?.addEventListener('click', () => { void confirmAvisosUsuario(); });
  document.getElementById('close-permisos-usuario')?.addEventListener('click', closePermisosUsuarioModal);
  document.getElementById('cancel-permisos-usuario')?.addEventListener('click', closePermisosUsuarioModal);
  document.getElementById('confirm-permisos-usuario')?.addEventListener('click', () => { void guardarPermisosUsuario(); });
  document.getElementById('btn-restablecer-permisos')?.addEventListener('click', restablecerPermisosSegunRol);
  document.getElementById('permisos-usuario-grupos')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.permiso-grupo-toggle');
    if (!btn) return;
    const claves = (btn.dataset.grupo || '').split(',').filter(Boolean);
    const todos = claves.every(clave => document.querySelector(`#permisos-usuario-grupos input[data-clave="${clave}"]`)?.checked);
    marcarGrupoPermisos(claves, !todos);
  });
  document.getElementById('permisos-usuario-grupos')?.addEventListener('change', (e) => {
    if (e.target.matches('input[type="checkbox"]')) {
      e.target.closest('.permiso-item')?.classList.toggle('concedido', e.target.checked);
    }
  });
  iniciarTema();
  document.getElementById('notifications-refresh')?.addEventListener('click', () => {
    void cargarNotificaciones();
  });
  document.getElementById('notifications-panel')?.addEventListener('click', event => {
    if (!(event.target instanceof Element)) return;
    const descartar = event.target.closest('[data-notification-dismiss]');
    if (descartar) {
      event.stopPropagation();
      descartarNotificacion(descartar.dataset.notificationDismiss);
      void cargarNotificaciones();
      return;
    }
    const target = event.target.closest('[data-notification-screen]');
    if (!target) return;
    cerrarNotificaciones();
    navigateTo(target.dataset.notificationScreen);
  });
  document.getElementById('notifications-panel')?.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const target = event.target instanceof Element
      ? event.target.closest('.notification-entry[data-notification-screen]')
      : null;
    if (!target || event.target.closest('[data-notification-dismiss]')) return;
    event.preventDefault();
    cerrarNotificaciones();
    navigateTo(target.dataset.notificationScreen);
  });
  document.addEventListener('click', event => {
    const panel = document.getElementById('notifications-panel');
    const target = event.target;
    if (panel && !panel.hidden && target instanceof Element
        && !panel.contains(target) && !target.closest('button[aria-label="Notificaciones"]')) {
      cerrarNotificaciones();
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      if (document.getElementById('modal-novedades')?.classList.contains('show')) {
        cerrarNovedades();
        return;
      }
      cerrarNotificaciones({ devolverFoco: true });
    }
  });

  // Login
  document.getElementById('login-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const user = document.getElementById('login-username').value.trim();
    const pass = document.getElementById('login-password').value;
    if (!user || !pass) return showToast('Ingresa usuario y contraseña', 'warning');
    await login(user, pass);
  });

  // Sidebar nav
  document.querySelectorAll('.sidebar-nav .nav-item').forEach(btn => {
    btn.addEventListener('click', () => {
      if (btn.classList.contains('nav-locked')) {
        return showToast('Acceso restringido — solo Gerente o Administrador', 'warning');
      }
      navigateTo(btn.dataset.screen);
    });
  });

  // Mobile sidebar toggle
  const sidebarToggle = document.getElementById('sidebar-toggle');
  const sidebarBackdrop = document.getElementById('sidebar-backdrop');
  const sidebarEl = document.getElementById('sidebar');
  sidebarToggle?.addEventListener('click', () => {
    sidebarEl.classList.toggle('open');
    sidebarBackdrop.classList.toggle('show');
    sidebarToggle.classList.toggle('open');
  });
  sidebarBackdrop?.addEventListener('click', () => {
    sidebarEl.classList.remove('open');
    sidebarBackdrop.classList.remove('show');
    sidebarToggle.classList.remove('open');
  });

  // Mobile bottom nav
  document.querySelectorAll('.bottom-nav-item').forEach(btn => {
    btn.addEventListener('click', () => {
      const screen = btn.dataset.screen;
      if (screen) {
        navigateTo(screen);
      } else if (btn.id === 'bottom-nav-more') {
        const sEl = document.getElementById('sidebar');
        const bEl = document.getElementById('sidebar-backdrop');
        const tEl = document.getElementById('sidebar-toggle');
        sEl.classList.toggle('open');
        bEl.classList.toggle('show');
        tEl.classList.toggle('open');
      }
    });
  });

  // KDS tab filters
  document.querySelectorAll('[data-cocina-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-cocina-tab]').forEach(b => {
        b.classList.remove('active');
        b.setAttribute('aria-selected', 'false');
      });
      btn.classList.add('active');
      btn.setAttribute('aria-selected', 'true');
      cocinaTab = btn.dataset.cocinaTab;
      if (cocinaTab === 'historial') {
        loadCocinaOrdenes();
      } else {
        renderCocinaCards();
      }
    });
  });

  document.getElementById('calendar-prev')?.addEventListener('click', () => {
    clearTimeout(state.calendarPressTimer);
    state.calendarMultiSelecting = false;
    state.calendarSelectedDays.clear();
    state.calendarMonth = new Date(state.calendarMonth.getFullYear(), state.calendarMonth.getMonth() - 1, 1);
    state.calendarSelectedDay = calendarDateKey(state.calendarMonth);
    loadCalendario();
  });
  document.getElementById('calendar-next')?.addEventListener('click', () => {
    clearTimeout(state.calendarPressTimer);
    state.calendarMultiSelecting = false;
    state.calendarSelectedDays.clear();
    state.calendarMonth = new Date(state.calendarMonth.getFullYear(), state.calendarMonth.getMonth() + 1, 1);
    state.calendarSelectedDay = calendarDateKey(state.calendarMonth);
    loadCalendario();
  });
  document.getElementById('calendar-today')?.addEventListener('click', () => {
    clearTimeout(state.calendarPressTimer);
    state.calendarMultiSelecting = false;
    state.calendarSelectedDays.clear();
    const today = new Date();
    state.calendarMonth = new Date(today.getFullYear(), today.getMonth(), 1);
    state.calendarSelectedDay = calendarDateKey(today);
    loadCalendario();
  });
  document.getElementById('calendar-selection-clear')?.addEventListener('click', () => {
    state.calendarSelectedDays.clear();
    renderCalendario();
  });
  document.getElementById('calendar-selection-cancel')?.addEventListener('click', exitCalendarMultiSelect);
  document.getElementById('calendar-selection-create')?.addEventListener('click', () => {
    if (state.calendarSelectedDays.size < 2) return;
    openCalendarEventModal(null, null, [...state.calendarSelectedDays]);
  });
  document.getElementById('btn-calendar-add')?.addEventListener('click', () => openCalendarEventModal());
  document.getElementById('calendar-event-type')?.addEventListener('change', setCalendarEventTypeFields);
  document.getElementById('calendar-event-insumo')?.addEventListener('change', updateCalendarQuantityUnit);
  document.getElementById('calendar-event-form')?.addEventListener('submit', saveCalendarEvent);
  document.getElementById('close-calendar-event')?.addEventListener('click', closeCalendarEventModal);
  document.getElementById('cancel-calendar-event')?.addEventListener('click', closeCalendarEventModal);
  document.getElementById('delete-calendar-event')?.addEventListener('click', deleteCalendarEvent);
  document.getElementById('modal-calendar-event')?.addEventListener('click', event => {
    if (event.target.id === 'modal-calendar-event') closeCalendarEventModal();
  });
  document.getElementById('camera-form')?.addEventListener('submit', guardarCamara);
  document.getElementById('camera-cancel-edit')?.addEventListener('click', resetCameraForm);
  document.getElementById('camera-clip-modal')?.addEventListener('click', event => {
    if (event.target.id === 'camera-clip-modal') cerrarClipModal();
  });

  // KDS refresh
  document.getElementById('btn-refresh-cocina')?.addEventListener('click', loadCocinaOrdenes);

  // Logout
  document.getElementById('btn-logout')?.addEventListener('click', logout);

  // Attendance toggle (iniciar / finalizar)
  document.getElementById('btn-enable-attendance-notifications')?.addEventListener('click', activarAvisosTurno);
  document.getElementById('turno-select')?.addEventListener('change', (event) => {
    const turnoId = event.currentTarget.value;
    const key = `pos_turno_seleccionado_${state.user?.id}`;
    if (turnoId) localStorage.setItem(key, turnoId);
    else localStorage.removeItem(key);
    verificarAvisosTurno();
  });
  document.getElementById('btn-attendance-toggle')?.addEventListener('click', async () => {
    if (state.turnoAccionEnCurso) return;
    const toggle = document.getElementById('btn-attendance-toggle');
    if (state.currentAsistencia) {
      if (Date.now() < (state.bloqueoTurnoHasta || 0)) return;
      openConfirmarFinalizarTurno();
      return;
    }
    const select = document.getElementById('turno-select');
    const turnoId = parseInt(select?.value);
    if (!turnoId) return showToast('Selecciona un turno primero', 'warning');
    state.turnoAccionEnCurso = true;
    if (toggle) { toggle.disabled = true; toggle.innerHTML = '<span class="material-symbols-outlined text-sm">schedule</span> ⏳ Iniciando…'; }
    try {
      await iniciarTurno(turnoId);
      state.bloqueoTurnoHasta = Date.now() + 2500;
    } catch { /* handled by iniciarTurno */ }
    finally {
      state.turnoAccionEnCurso = false;
      if (toggle) { toggle.disabled = false; renderAttendanceStatus(); }
    }
  });

  // Cierre de Caja — Period tabs
  document.querySelectorAll('#screen-cuenta .period-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('#screen-cuenta .period-tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      loadCierreReportes(tab.dataset.periodo, _fechaReferenciaPeriodo(tab.dataset.periodo));
      loadHistorialOrdenesDia();
    });
  });

  // Cierre de Caja — Filtros de historial
  document.getElementById('btn-filtrar-historial')?.addEventListener('click', filtrarHistorialOrdenes);
  document.getElementById('btn-hoy-historial')?.addEventListener('click', irHistorialHoy);
  document.getElementById('btn-limpiar-historial')?.addEventListener('click', limpiarFiltroHistorial);
  document.getElementById('historial-desde')?.addEventListener('change', filtrarHistorialOrdenes);
  document.getElementById('historial-hasta')?.addEventListener('change', filtrarHistorialOrdenes);

  // Cierre de Caja — Historial mensual
  document.getElementById('btn-cargar-historial-mensual')?.addEventListener('click', () => loadHistorialMensual());

  // Cierre de Caja — Botón cerrar
  document.getElementById('btn-cerrar-caja')?.addEventListener('click', ejecutarCierreCaja);
  document.getElementById('btn-toggle-cierre-automatico')?.addEventListener('click', toggleCierreAutomatico);

  // Venta retroactiva
  document.getElementById('btn-venta-retroactiva')?.addEventListener('click', openVentaRetroactivaModal);
  document.getElementById('close-venta-retroactiva')?.addEventListener('click', closeVentaRetroactivaModal);
  document.getElementById('cancel-venta-retroactiva')?.addEventListener('click', closeVentaRetroactivaModal);
  document.getElementById('vr-add-item')?.addEventListener('click', addVRItem);
  document.getElementById('vr-descuento-tipo')?.addEventListener('change', sincronizarDescuentoVR);
  document.getElementById('vr-descuento-valor')?.addEventListener('input', updateVRTotal);
  document.getElementById('venta-retroactiva-form')?.addEventListener('submit', (e) => { e.preventDefault(); guardarVentaRetroactiva(); });

  // Menu Management
  document.getElementById('btn-preparacion')?.addEventListener('click', async () => {
    await loadInsumos();
    openPreparacionModal();
  });
  document.getElementById('close-preparacion')?.addEventListener('click', closePreparacionModal);
  document.getElementById('cancel-preparacion')?.addEventListener('click', closePreparacionModal);
  document.getElementById('confirm-preparacion')?.addEventListener('click', submitPreparacion);
  document.getElementById('btn-add-prep-row')?.addEventListener('click', addPreparacionRow);
  document.getElementById('prep-lote-toggle')?.addEventListener('change', () => {
    const rows = document.querySelectorAll('#preparacion-rows .prep-row');
    rows.forEach(row => {
      const sel = row.querySelector('.prep-insumo');
      const prev = sel.value;
      const loteOnly = document.getElementById('prep-lote-toggle')?.checked;
      const insumos = state.insumos || [];
      let filtered = loteOnly ? insumos.filter(i => loteInsumoIds.includes(i.id)) : insumos;
      const sorted = [...filtered].sort((a, b) => {
        const aL = loteInsumoIds.includes(a.id), bL = loteInsumoIds.includes(b.id);
        if (aL && !bL) return -1; if (!aL && bL) return 1;
        return a.nombre.localeCompare(b.nombre);
      });
      const opts = sorted.map(i => {
        const badge = loteInsumoIds.includes(i.id) ? ' <span class="toggle-lote-badge">LOTE</span>' : '';
        return `<option value="${i.id}">${i.nombre} (Stock: ${i.cantidad_actual} ${i.unidad_medida})${badge}</option>`;
      }).join('');
      sel.innerHTML = `<option value="">Seleccionar…</option>${opts}`;
      if (sel.querySelector(`option[value="${prev}"]`)) sel.value = prev;
    });
  });

  document.getElementById('btn-nuevo-platillo')?.addEventListener('click', async () => {
    await loadCategories();
    populateCategorySelect();
    openNewDishModal();
  });
  document.getElementById('close-dish-modal')?.addEventListener('click', closeDishModal);
  document.getElementById('cancel-dish-modal')?.addEventListener('click', closeDishModal);
  document.getElementById('dish-form')?.addEventListener('submit', saveDish);
  document.getElementById('dish-image')?.addEventListener('change', previewDishImage);

  // Dish toggle
  document.getElementById('dish-active-btn')?.addEventListener('click', () => setDishToggle(true));
  document.getElementById('dish-inactive-btn')?.addEventListener('click', () => setDishToggle(false));

  // Add recipe row
  document.getElementById('btn-add-recipe-row')?.addEventListener('click', () => addRecipeRow());

  // Categorías panel toggle + CRUD
  document.getElementById('btn-toggle-cat-panel')?.addEventListener('click', () => { renderCatList(); toggleCatPanel(); });
  document.getElementById('btn-guardar-cat')?.addEventListener('click', guardarCategoriaMenu);
  document.getElementById('cat-nueva-nombre')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); guardarCategoriaMenu(); } });

  // Inventory
  document.getElementById('btn-nuevo-insumo')?.addEventListener('click', openNewInsumoModal);
  document.getElementById('close-insumo-modal')?.addEventListener('click', closeInsumoModal);
  document.getElementById('cancel-insumo-modal')?.addEventListener('click', closeInsumoModal);
  document.getElementById('insumo-form')?.addEventListener('submit', saveInsumo);

  // Inventory subpanels
  document.getElementById('btn-toggle-cat-insumo-panel')?.addEventListener('click', toggleCatInsumoPanel);
  document.getElementById('btn-save-cat-insumo')?.addEventListener('click', guardarCategoriaInsumo);
  document.getElementById('new-cat-insumo-nombre')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); guardarCategoriaInsumo(); } });
  document.getElementById('btn-toggle-unidad-panel')?.addEventListener('click', toggleUnidadPanel);
  document.getElementById('btn-save-unidad')?.addEventListener('click', guardarUnidadMedida);
  document.getElementById('new-unidad-nombre')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); guardarUnidadMedida(); } });
  document.getElementById('new-unidad-abrev')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); guardarUnidadMedida(); } });

  // Unidades modal
  document.getElementById('btn-unidades')?.addEventListener('click', openUnidadesModal);
  document.getElementById('close-unidades-modal')?.addEventListener('click', closeUnidadesModal);
  document.getElementById('btn-create-unidad')?.addEventListener('click', openCreateUnidadForm);
  document.getElementById('cancel-unidad-form')?.addEventListener('click', openUnidadesModal);
  document.getElementById('save-unidad-form')?.addEventListener('click', saveUnidadFormCompleta);
  document.getElementById('unidad-form-derivada')?.addEventListener('change', toggleUnidadDerivada);
  document.getElementById('unidad-form-magnitud')?.addEventListener('change', () => {
    if (document.getElementById('unidad-form-derivada').checked) {
      populateUnidadBaseSelect(document.getElementById('unidad-form-magnitud').value, null);
    }
    updateConversionPreview();
  });
  document.getElementById('unidad-form-base')?.addEventListener('change', updateConversionPreview);
  ['unidad-form-nombre', 'unidad-form-abrev', 'unidad-form-factor'].forEach(id => {
    document.getElementById(id)?.addEventListener('input', updateConversionPreview);
  });

  // Importación de inventario
  document.getElementById('btn-importar-inventario')?.addEventListener('click', openImportarInventario);
  document.getElementById('close-importar-modal')?.addEventListener('click', closeImportarInventario);
  document.getElementById('importar-archivo')?.addEventListener('change', actualizarNombreArchivoImportacion);
  document.getElementById('btn-analizar-importacion')?.addEventListener('click', analizarImportacion);
  document.getElementById('btn-aplicar-importacion')?.addEventListener('click', aplicarImportacion);
  document.getElementById('btn-descartar-importacion')?.addEventListener('click', descartarImportacion);
  document.getElementById('importar-tabla-body')?.addEventListener('change', (e) => {
    const select = e.target.closest('.importar-accion-select');
    if (select) marcarFilaImportacion(select);
  });

  // Stock modal
  document.getElementById('close-stock-modal')?.addEventListener('click', closeStockModal);
  document.getElementById('cancel-stock-modal')?.addEventListener('click', closeStockModal);
  document.getElementById('stock-form')?.addEventListener('submit', saveStock);
  document.getElementById('stock-entrada-btn')?.addEventListener('click', () => setStockType('ENTRADA'));
  document.getElementById('stock-salida-btn')?.addEventListener('click', () => setStockType('SALIDA'));
  document.querySelectorAll('#stock-tabs .period-tab').forEach(b => {
    b.addEventListener('click', () => switchStockTab(b.dataset.stockTab));
  });
  document.getElementById('stock-details-form')?.addEventListener('submit', saveStockDetails);
  document.querySelectorAll('#modal-stock .stock-cancel-details').forEach(b => {
    b.addEventListener('click', closeStockModal);
  });
  document.getElementById('stock-cat-toggle')?.addEventListener('click', toggleStockCatPanel);
  document.getElementById('stock-cat-save')?.addEventListener('click', guardarStockCategoriaInsumo);
  document.getElementById('stock-cat-cancel')?.addEventListener('click', toggleStockCatPanel);
  document.getElementById('stock-unidad-toggle')?.addEventListener('click', toggleStockUnidadPanel);
  document.getElementById('stock-unidad-save')?.addEventListener('click', guardarStockUnidadMedida);
  document.getElementById('stock-unidad-cancel')?.addEventListener('click', toggleStockUnidadPanel);
  document.getElementById('stock-mov-unidad')?.addEventListener('change', updateStockConversionPreview);
  document.getElementById('stock-qty')?.addEventListener('input', updateStockConversionPreview);
  document.getElementById('stock-empaque-select')?.addEventListener('change', updateStockDetailsEmpaquePreview);
  document.getElementById('stock-empaque-factor')?.addEventListener('input', updateStockDetailsEmpaquePreview);
  document.getElementById('stock-unidad-select')?.addEventListener('change', updateStockDetailsEmpaquePreview);

  // Insumo modal — packaging
  document.getElementById('insumo-unit')?.addEventListener('change', populateInsumoEmpaqueSelect);
  document.getElementById('insumo-empaque-unit')?.addEventListener('change', updateInsumoEmpaquePreview);
  document.getElementById('insumo-empaque-factor')?.addEventListener('input', updateInsumoEmpaquePreview);

  // Order modal
  document.getElementById('close-order-modal')?.addEventListener('click', closeOrderModal);
  document.getElementById('cancel-order-modal')?.addEventListener('click', closeOrderModal);
  document.getElementById('confirm-order-modal')?.addEventListener('click', submitOrder);

  // Order modal - barra de comanda & bottom sheet
  document.getElementById('order-modal-fab')?.addEventListener('click', openOrderCartSheet);
  document.getElementById('close-cart-sheet')?.addEventListener('click', closeOrderCartSheet);

  // Order modal — descuento global + promos
  document.getElementById('oc-cart-disc-toggle')?.addEventListener('click', (e) => {
    const tab = e.target.closest('.oc-disc-tab');
    if (tab) setCartDiscountTipo(tab.dataset.tipo);
  });
  document.getElementById('oc-cart-disc-apply')?.addEventListener('click', applyCartDiscount);
  document.getElementById('oc-cart-disc-clear')?.addEventListener('click', clearCartDiscount);
  document.getElementById('oc-cart-disc-value')?.addEventListener('input', () => {
    const btn = document.getElementById('oc-cart-disc-clear');
    if (btn) btn.style.display = 'none';
  });

  // Order modal — detalle de platillo (sheet)
  document.getElementById('dish-sheet-close')?.addEventListener('click', closeDishSheet);
  document.getElementById('dish-sheet-minus')?.addEventListener('click', () => changeDishSheetQty(-1));
  document.getElementById('dish-sheet-plus')?.addEventListener('click', () => changeDishSheetQty(1));
  document.getElementById('dish-sheet-add')?.addEventListener('click', confirmDishSheet);

  // Order modal search
  document.getElementById('order-modal-search')?.addEventListener('input', (e) => {
    const clearBtn = document.getElementById('order-modal-search-clear');
    if (clearBtn) clearBtn.style.display = e.target.value ? 'grid' : 'none';
    filterOrderModalBySearch(e.target.value);
  });
  document.getElementById('order-modal-search-clear')?.addEventListener('click', () => {
    const input = document.getElementById('order-modal-search');
    if (input) { input.value = ''; input.focus(); }
    const clearBtn = document.getElementById('order-modal-search-clear');
    if (clearBtn) clearBtn.style.display = 'none';
    filterOrderModalBySearch('');
  });

  // Carta (browse) search
  const cartaSearchInput = document.getElementById('menu-search');
  const cartaClearBtn = document.getElementById('menu-search-clear');
  const syncCartaSearch = () => {
    if (cartaClearBtn) cartaClearBtn.classList.toggle('hidden', !cartaSearch);
  };
  cartaSearchInput?.addEventListener('input', (e) => {
    cartaSearch = e.target.value.trim();
    syncCartaSearch();
    applyCartaFilter();
  });
  cartaClearBtn?.addEventListener('click', () => {
    if (cartaSearchInput) cartaSearchInput.value = '';
    cartaSearch = '';
    syncCartaSearch();
    applyCartaFilter();
    cartaSearchInput?.focus();
  });

  // Gestionar Mesas modal
  document.getElementById('btn-gestion-mesas')?.addEventListener('click', openGestionMesas);
  document.getElementById('close-gestion-mesas')?.addEventListener('click', closeGestionMesas);
  document.getElementById('gestion-guardar-mesa')?.addEventListener('click', guardarMesa);

  // Gestión de Turnos modal
  document.getElementById('btn-turnos')?.addEventListener('click', openTurnosModal);
  document.getElementById('close-turnos-modal')?.addEventListener('click', () => document.getElementById('modal-turnos').classList.remove('show'));
  document.getElementById('turno-save-btn')?.addEventListener('click', saveTurno);
  document.getElementById('turno-entrada')?.addEventListener('input', calcularHoraSalida);
  document.getElementById('turno-horas')?.addEventListener('input', calcularHoraSalida);
  document.getElementById('turno-cancel-edit')?.addEventListener('click', () => {
    document.getElementById('turno-edit-id').value = '';
    document.getElementById('turno-form-title').textContent = 'Nuevo Turno';
    document.getElementById('turno-save-btn').textContent = 'Crear Turno';
    document.getElementById('turno-cancel-edit').style.display = 'none';
    document.getElementById('turno-nombre').value = '';
    document.getElementById('turno-entrada').value = '08:00';
    document.getElementById('turno-horas').value = '8';
    calcularHoraSalida();
  });

  // Habilitación Dinámica de Turno (vendedores)
  document.getElementById('btn-toggle-all-turnos')?.addEventListener('click', toggleTurnoMasivo);
  document.getElementById('personal-table-container')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.btn-toggle-turno');
    if (!btn) return;
    toggleTurnoUsuario(Number(btn.dataset.id), btn.dataset.enabled !== 'true');
  });

  // Zonas panel toggle + CRUD
  document.getElementById('btn-toggle-zonas-panel')?.addEventListener('click', toggleZonasPanel);
  document.getElementById('btn-guardar-zona')?.addEventListener('click', guardarZona);
  document.getElementById('zona-nueva-nombre')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); guardarZona(); } });
  document.getElementById('gestion-cancelar-edicion')?.addEventListener('click', () => {
    document.getElementById('gestion-mesa-id').value = '';
    document.getElementById('gestion-mesa-numero').value = '';
    document.getElementById('gestion-mesa-capacidad').value = '4';
    document.getElementById('gestion-form-title').textContent = 'Nueva Mesa';
    document.getElementById('gestion-cancelar-edicion').style.display = 'none';
  });

  // Nómina modal
  document.getElementById('close-nomina-modal')?.addEventListener('click', closeNominaModal);
  document.getElementById('btn-calcular-nomina')?.addEventListener('click', calcularNomina);
  document.getElementById('btn-pagar-nomina')?.addEventListener('click', pagarNomina);
  document.getElementById('btn-registrar-adelanto')?.addEventListener('click', () => {
    if (nominaModalEmpleadoId) openRegistrarAdelantoModal(nominaModalEmpleadoId);
  });
  document.getElementById('close-adelanto-modal')?.addEventListener('click', closeRegistrarAdelantoModal);
  document.getElementById('cancel-adelanto-btn')?.addEventListener('click', closeRegistrarAdelantoModal);
  document.getElementById('adelanto-form')?.addEventListener('submit', guardarAdelanto);

  // Nuevo Empleado modal
  document.getElementById('btn-toggle-empleados-baja')?.addEventListener('click', toggleEmpleadosBaja);
  document.getElementById('btn-refresh-empleados-baja')?.addEventListener('click', loadEmpleadosBaja);
  document.getElementById('btn-nuevo-empleado')?.addEventListener('click', async () => {
    await loadPuestos();
    populatePuestoSelect();
    openNuevoEmpleadoModal();
  });
  document.getElementById('close-nuevo-empleado')?.addEventListener('click', closeNuevoEmpleadoModal);
  document.getElementById('cancel-nuevo-empleado')?.addEventListener('click', closeNuevoEmpleadoModal);
  document.getElementById('nuevo-empleado-form')?.addEventListener('submit', saveNuevoEmpleado);
  document.getElementById('close-email-empleado')?.addEventListener('click', closeEditarEmailEmpleado);
  document.getElementById('cancel-email-empleado')?.addEventListener('click', closeEditarEmailEmpleado);
  document.getElementById('email-empleado-form')?.addEventListener('submit', guardarEmailEmpleado);
  document.getElementById('btn-toggle-puesto-panel')?.addEventListener('click', togglePuestoPanel);
  document.getElementById('btn-save-puesto')?.addEventListener('click', guardarPuesto);

  // Reset Password modal
  document.getElementById('close-reset-password')?.addEventListener('click', closeResetPasswordModal);
  document.getElementById('cancel-reset-password')?.addEventListener('click', closeResetPasswordModal);
  document.getElementById('confirm-reset-password')?.addEventListener('click', confirmResetPassword);

  // Dar de Baja Empleado modal
  document.getElementById('close-eliminar-empleado')?.addEventListener('click', closeEliminarEmpleadoModal);
  document.getElementById('cancel-eliminar-empleado')?.addEventListener('click', closeEliminarEmpleadoModal);
  document.getElementById('confirm-eliminar-empleado')?.addEventListener('click', confirmEliminarEmpleado);
  document.getElementById('baja-empleado-password')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); confirmEliminarEmpleado(); }
  });

  // Eliminar Usuario modal
  document.getElementById('close-eliminar-usuario')?.addEventListener('click', closeEliminarUsuarioModal);
  document.getElementById('cancel-eliminar-usuario')?.addEventListener('click', closeEliminarUsuarioModal);
  document.getElementById('confirm-eliminar-usuario')?.addEventListener('click', confirmEliminarUsuario);
  document.getElementById('eliminar-usuario-password')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); confirmEliminarUsuario(); }
  });

  // Asistencias modal
  document.getElementById('close-asistencias')?.addEventListener('click', closeAsistenciasModal);

  // Anular Asistencia modal
  document.getElementById('close-anular-asistencia')?.addEventListener('click', closeAnularAsistenciaModal);
  document.getElementById('cancel-anular-asistencia')?.addEventListener('click', closeAnularAsistenciaModal);
  document.getElementById('confirm-anular-asistencia')?.addEventListener('click', confirmAnularAsistencia);

  // Reactivar turno
  document.getElementById('close-reactivar-asistencia')?.addEventListener('click', closeReactivarAsistenciaModal);
  document.getElementById('cancel-reactivar-asistencia')?.addEventListener('click', closeReactivarAsistenciaModal);
  document.getElementById('confirm-reactivar-asistencia')?.addEventListener('click', confirmReactivarAsistencia);

  // Confirmar finalizar turno
  document.getElementById('close-confirmar-finalizar-turno')?.addEventListener('click', closeConfirmarFinalizarTurno);
  document.getElementById('cancel-confirmar-finalizar-turno')?.addEventListener('click', closeConfirmarFinalizarTurno);
  document.getElementById('confirm-finalizar-turno')?.addEventListener('click', confirmarFinalizarTurno);

  // Editar Horas Extras modal
  document.getElementById('close-edit-ot')?.addEventListener('click', closeEditOTModal);
  document.getElementById('cancel-edit-ot')?.addEventListener('click', closeEditOTModal);
  document.getElementById('confirm-edit-ot')?.addEventListener('click', confirmEditOT);

  document.getElementById('close-editar-horarios')?.addEventListener('click', closeEditarHorariosModal);
  document.getElementById('cancel-editar-horarios')?.addEventListener('click', closeEditarHorariosModal);
  document.getElementById('confirm-editar-horarios')?.addEventListener('click', confirmEditarHorarios);

  // Gastos modal
  document.getElementById('btn-refresh-auditoria')?.addEventListener('click', loadAuditoria);
  document.getElementById('btn-filtrar-auditoria')?.addEventListener('click', () => {
    state.auditOffset = 0;
    loadAuditoria();
  });
  document.getElementById('btn-auditoria-anterior')?.addEventListener('click', () => {
    state.auditOffset = Math.max(0, state.auditOffset - state.auditLimit);
    loadAuditoria();
  });
  document.getElementById('btn-auditoria-siguiente')?.addEventListener('click', () => {
    state.auditOffset += state.auditLimit;
    loadAuditoria();
  });
  document.getElementById('auditoria-tbody')?.addEventListener('click', (event) => {
    const boton = event.target.closest('[data-borrar-auditoria]');
    if (!boton) return;
    openEliminarAuditoria(boton.dataset.borrarAuditoria);
  });
  document.getElementById('close-eliminar-auditoria')?.addEventListener('click', closeEliminarAuditoriaModal);
  document.getElementById('cancel-eliminar-auditoria')?.addEventListener('click', closeEliminarAuditoriaModal);
  document.getElementById('confirm-del-auditoria-btn')?.addEventListener('click', confirmarEliminarAuditoria);
  document.getElementById('btn-nuevo-gasto')?.addEventListener('click', openGastosModal);
  document.getElementById('close-gasto-modal')?.addEventListener('click', closeGastosModal);
  document.getElementById('cancel-gasto-modal')?.addEventListener('click', closeGastosModal);
  document.getElementById('gasto-form')?.addEventListener('submit', (e) => { e.preventDefault(); guardarGasto(); });

  // Descuentos predeterminados
  document.getElementById('btn-carta-descuentos')?.addEventListener('click', () => navigateTo('descuentos'));
  document.getElementById('btn-descuentos-volver')?.addEventListener('click', () => navigateTo('menu-view'));
  document.getElementById('btn-nuevo-descuento')?.addEventListener('click', openNuevoDescuento);
  document.getElementById('close-descuento-modal')?.addEventListener('click', closeDescuentoModal);
  document.getElementById('cancel-descuento-modal')?.addEventListener('click', closeDescuentoModal);
  document.getElementById('descuento-form')?.addEventListener('submit', guardarDescuento);

  // Para Llevar
  document.getElementById('btn-para-llevar')?.addEventListener('click', openParaLlevarModal);

  // Gastos: editar / eliminar
  document.getElementById('close-editar-gasto')?.addEventListener('click', closeEditarGastoModal);
  document.getElementById('cancel-editar-gasto')?.addEventListener('click', closeEditarGastoModal);
  document.getElementById('save-editar-gasto-btn')?.addEventListener('click', confirmarEditarGasto);
  document.getElementById('close-eliminar-gasto')?.addEventListener('click', closeEliminarGastoModal);
  document.getElementById('cancel-eliminar-gasto')?.addEventListener('click', closeEliminarGastoModal);
  document.getElementById('confirm-del-gasto-btn')?.addEventListener('click', confirmarEliminarGasto);

  // Pedidos: anular / devolver
  document.getElementById('close-anular-orden')?.addEventListener('click', closeAnularOrdenModal);
  document.getElementById('cancel-anular-orden')?.addEventListener('click', closeAnularOrdenModal);
  document.getElementById('confirm-anular-orden-btn')?.addEventListener('click', confirmarAnularOrden);
  document.getElementById('close-devolver-item')?.addEventListener('click', closeDevolverItemModal);
  document.getElementById('cancel-devolver-item')?.addEventListener('click', closeDevolverItemModal);
  document.getElementById('confirm-devolver-item-btn')?.addEventListener('click', confirmarDevolverItem);
  document.getElementById('close-eliminar-orden')?.addEventListener('click', closeEliminarOrdenModal);
  document.getElementById('cancel-eliminar-orden')?.addEventListener('click', closeEliminarOrdenModal);
  document.getElementById('confirm-eliminar-orden')?.addEventListener('click', confirmarEliminarOrden);

  // FAB Nueva comanda rápida (Salón)
  document.getElementById('btn-nueva-comanda')?.addEventListener('click', openParaLlevarModal);

  // Descuentos
  document.getElementById('btn-aplicar-descuento')?.addEventListener('click', aplicarDescuentoOrder);
  document.getElementById('oc-discount-value')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); aplicarDescuentoOrder(); }
  });

  // Detalle Mesa Ocupada modal
  document.getElementById('close-detalle-mesa-ocupada')?.addEventListener('click', closeDetalleMesaOcupada);
  document.getElementById('btn-oc-nueva-comanda')?.addEventListener('click', nuevaComandaDesdeDetalle);
  document.getElementById('btn-agregar-pedido')?.addEventListener('click', agregarAlPedido);
  document.getElementById('btn-pre-cuenta')?.addEventListener('click', openPreCuenta);
  document.getElementById('btn-cerrar-cuenta')?.addEventListener('click', cerrarCuenta);
  document.getElementById('btn-forzar-librar')?.addEventListener('click', forzarLibrarMesa);

  // Método de pago
  document.getElementById('close-metodo-pago')?.addEventListener('click', cerrarMetodoPago);
  document.getElementById('cancel-metodo-pago')?.addEventListener('click', cerrarMetodoPago);
  document.getElementById('btn-pago-efectivo')?.addEventListener('click', () => confirmarPagoLocal('EFECTIVO'));
  document.getElementById('btn-pago-tarjeta')?.addEventListener('click', () => confirmarPagoLocal('TARJETA'));
  document.getElementById('btn-pago-transferencia')?.addEventListener('click', () => confirmarPagoLocal('TRANSFERENCIA'));
  document.getElementById('btn-pago-online')?.addEventListener('click', iniciarPagoOnline);
  document.querySelectorAll('[data-payment-mode]').forEach(button => {
    button.addEventListener('click', () => seleccionarModoPago(button.dataset.paymentMode));
  });
  document.getElementById('payment-amount')?.addEventListener('input', actualizarControlesPago);
  document.getElementById('payment-selected-portion')?.addEventListener('click', (event) => {
    if (!event.target.closest('[data-payment-clear-division]')) return;
    state.paymentSelection = null;
    actualizarControlesPago();
  });
  document.getElementById('payment-items-all')?.addEventListener('click', alternarSeleccionTotalPago);
  document.getElementById('modal-metodo-pago')?.addEventListener('click', (event) => {
    if (event.target === event.currentTarget) cerrarMetodoPago();
  });

  // Estudio de Mercado
  document.getElementById('btn-estudio-mercado')?.addEventListener('click', () => navigateTo('estudio-mercado'));
  document.getElementById('btn-estudio-volver')?.addEventListener('click', () => navigateTo('gastos'));
  document.getElementById('em-btn-generar')?.addEventListener('click', generarEstudioMercado);
  document.getElementById('em-btn-refresh')?.addEventListener('click', loadEstudioMercado);
  document.getElementById('em-periodos')?.addEventListener('click', (event) => {
    const chip = event.target.closest('.em-chip');
    if (!chip) return;
    state.estudioPeriodo = chip.dataset.periodo;
    renderEmPeriodos();
  });
  document.getElementById('em-chat-form')?.addEventListener('submit', enviarConsultaEstudio);
  document.getElementById('em-chat-input')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      enviarConsultaEstudio();
    }
  });
  document.getElementById('em-btn-limpiar-chat')?.addEventListener('click', limpiarChatEstudio);
  document.getElementById('em-doc-input')?.addEventListener('change', (event) => {
    const archivo = event.target.files?.[0];
    if (archivo) subirDocumentoEstudio(archivo);
  });

  // Fusión de mesas desde el mapa del Salón
  document.getElementById('btn-separar-mesa')?.addEventListener('click', () => {
    const oc = state.currentOcupada;
    if (oc) separarMesaFusion(oc.id);
  });
  document.getElementById('close-fusion-mesa-modal')?.addEventListener('click', cerrarFusionModal);
  document.getElementById('cancel-fusion-mesa')?.addEventListener('click', cerrarFusionModal);
  document.getElementById('btn-agregar-fusion-mesa')?.addEventListener('click', agregarOtraMesaAFusion);
  document.getElementById('confirm-fusion-mesa')?.addEventListener('click', confirmarFusion);
  document.getElementById('fusion-colores')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-fusion-color]');
    if (!btn || btn.disabled || !state.fusion) return;
    state.fusion.color = btn.dataset.fusionColor;
    renderFusionColores();
  });

  // Apodo de mesa ocupada
  document.getElementById('btn-save-apodo')?.addEventListener('click', guardarApodo);
  document.getElementById('oc-apodo-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); guardarApodo(); }
  });

  // Pre-Cuenta modal
  document.getElementById('close-pre-cuenta')?.addEventListener('click', closePreCuenta);
  document.getElementById('close-pre-cuenta-btn')?.addEventListener('click', closePreCuenta);

  // Close modals on overlay click
  document.querySelectorAll('.modal-overlay').forEach(overlay => {
    overlay.addEventListener('click', (e) => {
      if (e.target !== overlay) return;
      if (overlay.id === 'modal-fusion-mesa') cerrarFusionModal();
      else overlay.classList.remove('show');
    });
  });

  // Clock
  updateClock();
  setInterval(updateClock, 30000);

  // Aviso cuando el servidor publica una versión nueva del frontend
  let etagAppActual = null;
  async function verificarVersionApp() {
    try {
      const res = await fetch('js/app.js', { method: 'HEAD', cache: 'no-store' });
      const etag = res.headers.get('etag') || res.headers.get('last-modified');
      if (!etag) return;
      if (!etagAppActual) {
        etagAppActual = etag;
        return;
      }
      if (etag !== etagAppActual) {
        etagAppActual = etag;
        showToast('Hay una actualización disponible. Recarga la página (Ctrl+F5) para ver los cambios.', 'info');
      }
    } catch (error) {
      // Sin conexión: se reintenta al volver a la pestaña.
    }
  }

  // Sincronización al volver a la pestaña/foco (recupera pausas de móvil/desktop)
  const alVolverPestana = () => {
    verificarVersionApp();
    if (!state.token || !state.user) return;
    verificarSesionTurno();
    enviarHeartbeat();
    syncAsistenciaActiva();
    verificarAvisosTurno();
  };
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) alVolverPestana();
  });
  window.addEventListener('focus', alVolverPestana);
  window.addEventListener('online', alVolverPestana);
  verificarVersionApp();

  // Restore session
  if (state.token && state.user) {
    updateUserBadges();
    applyRoleRestrictions();
    showApp();
    showAttendancePanel();
    loadTurnos();
    void aplicarDestinoSolicitado();
    iniciarIntervalosSesion();
    sincronizarPuestoUsuario();
    void sincronizarEstadoPush();
  } else {
    showLogin();
  }
});

async function sincronizarPuestoUsuario() {
  if (!state.token) return;
  try {
    const me = await api('/auth/me', { silent: true });
    if (!me) return;
    const puesto = me.puesto || null;
    const permisos = Array.isArray(me.permisos) ? me.permisos : [];
    const sinCambios = puesto === (state.user?.puesto || null)
      && JSON.stringify(permisos) === JSON.stringify(state.user?.permisos || []);
    if (sinCambios) return;
    state.user = { ...state.user, puesto, permisos };
    localStorage.setItem('pos_user', JSON.stringify(state.user));
    applyRoleRestrictions();
    if (!puedeVerPantalla(state.currentScreen)) navigateTo('salon');
    if (esUsuarioCocina() && !DESTINO_URL.pantalla) navigateTo('comandero');
  } catch {
    /* sesión inválida: el interceptor de api() ya maneja el logout */
  }
}

/* =========================================================================
   Copias de Seguridad
   ========================================================================= */
function formatFechaBackup(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleString('es-NI', { dateStyle: 'short', timeStyle: 'short' });
}

function tarjetaBackup(titulo, valor, icono) {
  return `
    <div class="rounded-2xl bg-white border border-slate-100 p-4 shadow-sm min-w-0">
      <div class="flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-slate-500">
        <span class="material-symbols-outlined text-[16px]">${icono}</span>${escHtml(titulo)}
      </div>
      <p class="mt-1 text-sm font-semibold text-brand-navy break-words">${valor}</p>
    </div>`;
}

async function loadBackups() {
  const tabla = document.getElementById('backups-tabla');
  const estado = document.getElementById('backups-estado');
  if (!tabla || !estado) return;

  tabla.innerHTML = '<p style="padding:24px;text-align:center;color:#6b7280;">Cargando copias…</p>';
  try {
    const [lista, info] = await Promise.all([
      api('/backups/'),
      api('/backups/estado'),
    ]);

    estado.innerHTML = [
      tarjetaBackup('Última copia',
        info.ultima ? formatFechaBackup(info.ultima.creado_en) : 'Sin copias todavía',
        'history'),
      tarjetaBackup('Próxima automática',
        info.proxima_automatica ? formatFechaBackup(info.proxima_automatica) : 'Se creará al iniciar',
        'event_repeat'),
    ].join('');

    if (!lista || lista.length === 0) {
      tabla.innerHTML = '<div class="nomina-empty">📦 Todavía no hay copias guardadas</div>';
      return;
    }

    tabla.innerHTML = `
      <table class="employee-table">
        <thead>
          <tr>
            <th>Archivo</th>
            <th>Fecha</th>
            <th>Origen</th>
            <th>Registros</th>
            <th>Tamaño</th>
            <th>Acciones</th>
          </tr>
        </thead>
        <tbody>
          ${lista.map(b => `
            <tr>
              <td style="font-size:12px;">${escHtml(b.nombre)}</td>
              <td>${formatFechaBackup(b.creado_en)}</td>
              <td>
                <span style="padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;background:${b.origen === 'automatico' ? '#dbeafe' : '#e5e7eb'};color:${b.origen === 'automatico' ? '#1e3a8a' : '#374151'};">
                  ${b.origen === 'automatico' ? 'Automática' : 'Manual'}
                </span>
              </td>
              <td>${b.total_registros}</td>
              <td>${b.tamano_kb} KB</td>
              <td>
                <button class="btn-action-action" title="Descargar" onclick="descargarBackup(${b.id})">⬇️</button>
                <button class="btn-action-action btn-action-danger" title="Eliminar" onclick="eliminarBackup(${b.id})">🗑️</button>
              </td>
            </tr>`).join('')}
        </tbody>
      </table>`;
  } catch {
    tabla.innerHTML = '<p style="padding:24px;text-align:center;color:#C54320;">No se pudieron cargar las copias</p>';
  }
}

async function crearBackupAhora() {
  showToast('Generando copia de seguridad…', 'success', 4000);
  try {
    const r = await api('/backups/crear', { method: 'POST' });
    showToast(r.mensaje || 'Copia de seguridad creada', 'success');
    loadBackups();
  } catch { /* api() ya muestra el error */ }
}

async function descargarBackup(id) {
  try {
    const res = await fetch(`${API_BASE}/backups/descargar/${id}`, {
      headers: { Authorization: `Bearer ${state.token}` },
      cache: 'no-store',
    });
    if (!res.ok) throw new Error('No se pudo descargar la copia');

    const disposicion = res.headers.get('Content-Disposition') || '';
    const match = /filename="?([^"]+)"?/.exec(disposicion);
    const nombre = match ? match[1] : `sazon_backup_${id}.json`;

    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const enlace = document.createElement('a');
    enlace.href = url;
    enlace.download = nombre;
    document.body.appendChild(enlace);
    enlace.click();
    enlace.remove();
    URL.revokeObjectURL(url);
    showToast('Copia descargada', 'success');
  } catch (e) {
    showToast(e.message || 'Error al descargar la copia', 'error');
  }
}

async function eliminarBackup(id) {
  if (!confirm('¿Eliminar esta copia de seguridad? Esta acción no se puede deshacer.')) return;
  try {
    await api(`/backups/${id}`, { method: 'DELETE' });
    showToast('Copia eliminada', 'success');
    loadBackups();
  } catch { /* api() ya muestra el error */ }
}

async function restaurarBackup(input) {
  const file = input.files && input.files[0];
  if (!file) return;

  const aviso = `¿Restaurar la copia "${file.name}"?\n\n` +
    'Se REEMPLAZARÁN los datos actuales de las tablas incluidas en el archivo.\n' +
    'Si la copia es antigua y no incluye tu usuario, podrías perder el acceso.\n\n' +
    'Se recomienda crear una copia manual antes de continuar.';
  if (!confirm(aviso)) {
    input.value = '';
    return;
  }

  const form = new FormData();
  form.append('file', file);
  showToast('Restaurando copia… no cierres la ventana', 'warning', 8000);
  try {
    const r = await api('/backups/subir-y-restaurar', { method: 'POST', body: form });
    showToast(
      `${r.mensaje || 'Copia restaurada'} (${r.tablas} tablas, ${r.registros} registros)`,
      'success',
      7000
    );
    loadBackups();
  } catch { /* api() ya muestra el error */ }
  input.value = '';
}