/* ===========================================================================
   Mis viajes — lógica de la aplicación
   Los datos vienen de tus hojas de Drive a través de un Apps Script. La app
   guarda la última copia en el móvil, así que todo funciona sin conexión:
   la red solo hace falta para ACTUALIZAR, nunca para enseñar.
   =========================================================================== */
"use strict";

/* ============================ 1. UTILIDADES ============================ */

const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

function esc(s) {
  if (s === null || s === undefined) return "";
  return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/* --- Husos horarios sin librerías: Intl hace el trabajo --- */

/** Desplazamiento (ms) de una zona respecto a UTC en un instante dado. */
function tzOffset(utcMs, tz) {
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hour12: false,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit"
  }).formatToParts(new Date(utcMs)).reduce((a, x) => (a[x.type] = x.value, a), {});
  let h = Number(p.hour); if (h === 24) h = 0;
  return Date.UTC(+p.year, p.month - 1, +p.day, h, +p.minute, +p.second) - utcMs;
}

/** "2027-01-11T22:25" en la zona `tz` -> instante UTC en ms. */
function aUTC(local, tz) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(local || "");
  if (!m) return NaN;
  const base = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
  let utc = base;
  for (let i = 0; i < 3; i++) utc = base - tzOffset(utc, tz);
  return utc;
}

function tzValida(tz) {
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch (e) { return false; }
}

const _cacheFmt = {};
function fmt(tz, opts) {
  const k = tz + JSON.stringify(opts);
  return _cacheFmt[k] || (_cacheFmt[k] = new Intl.DateTimeFormat("es-ES", Object.assign({ timeZone: tz }, opts)));
}
const hora     = (ms, tz) => fmt(tz, { hour: "2-digit", minute: "2-digit", hour12: false }).format(ms);
const diaMes   = (ms, tz) => fmt(tz, { day: "numeric", month: "short" }).format(ms).replace(".", "");
const diaSem   = (ms, tz) => fmt(tz, { weekday: "short" }).format(ms).replace(".", "");
const fechaISO = (ms, tz) => {
  const p = fmt(tz, { year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(ms)
    .reduce((a, x) => (a[x.type] = x.value, a), {});
  return `${p.year}-${p.month}-${p.day}`;
};
/** "2026-09-29" -> "29 sep" sin líos de zona horaria */
const fechaCorta = iso => diaMes(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10), 12), "UTC");

function dur(ms) {
  if (!isFinite(ms) || ms < 0) return "—";
  const t = Math.round(ms / 60000), h = Math.floor(t / 60), m = t % 60;
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}
function durLarga(ms) {
  if (!isFinite(ms)) return "—";
  const t = Math.max(0, Math.round(ms / 60000));
  const d = Math.floor(t / 1440), h = Math.floor((t % 1440) / 60), m = t % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${String(m).padStart(2, "0")}m`;
  return `${m} min`;
}
function haceCuanto(ms) {
  if (!ms) return "nunca";
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return "ahora mismo";
  if (s < 3600) return `hace ${Math.round(s / 60)} min`;
  if (s < 86400) return `hace ${Math.round(s / 3600)} h`;
  return `hace ${Math.round(s / 86400)} días`;
}
const r2 = n => Math.round(n * 100) / 100;
const eur = n => (n === null || n === undefined || !isFinite(n)) ? "—" :
  n.toLocaleString("es-ES", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }) + " €";
const miles = n => Number(n).toLocaleString("es-ES");

/* «Buscar en Maps» puede llevar detrás de una barra el place ID de Google:
   «Small thai restaurant | ChIJITkGioslUDAR8XJjM_0i_vY». Con el ID, Maps abre
   la ficha de ese sitio exacto; solo con texto, a veces enseña una lista. */
function sitioMaps(q) {
  const s = String(q || "").trim();
  const i = s.lastIndexOf("|");
  if (i < 0) return { q: s, id: "" };
  const id = s.slice(i + 1).trim(), nombre = s.slice(0, i).trim();
  return /^[A-Za-z0-9_-]{10,}$/.test(id) && nombre ? { q: nombre, id } : { q: s, id: "" };
}
const mapsUrl = q => {
  const s = sitioMaps(q);
  return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(s.q) +
    (s.id ? "&query_place_id=" + encodeURIComponent(s.id) : "");
};
const rutaUrl = q => {
  const s = sitioMaps(q);
  return "https://www.google.com/maps/dir/?api=1&destination=" + encodeURIComponent(s.q) +
    (s.id ? "&destination_place_id=" + encodeURIComponent(s.id) : "");
};
const hojaUrl = id => "https://docs.google.com/spreadsheets/d/" + encodeURIComponent(id) + "/edit";

const b64 = s => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const deb64 = s => decodeURIComponent(escape(atob(s.replace(/-/g, "+").replace(/_/g, "/"))));
const nuevoId = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/* ============================ 2. ICONOS ============================ */

const ICONOS = {
  rayo:       '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
  calendario: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  avion:      '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>',
  ruta:       '<circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/>',
  casa:       '<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/>',
  cartera:    '<path d="M21 12V7H5a2 2 0 0 1 0-4h14v4"/><path d="M3 5v14a2 2 0 0 0 2 2h16v-5"/><path d="M18 12a2 2 0 0 0 0 4h4v-4Z"/>',
  rejilla:    '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/>',
  reloj:      '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  pin:        '<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>',
  enlace:     '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6"/><path d="M10 14 21 3"/>',
  abajo:      '<path d="m6 9 6 6 6-6"/>',
  derecha:    '<path d="m9 18 6-6-6-6"/>',
  alerta:     '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4M12 17h.01"/>',
  info:       '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  doc:        '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M16 13H8M16 17H8"/>',
  hoja:       '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18"/>',
  hecho:      '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="m22 4-10 10.01-3-3"/>',
  circulo:    '<circle cx="12" cy="12" r="9.5"/>',
  mas:        '<path d="M12 5v14M5 12h14"/>',
  cerrar:     '<path d="M18 6 6 18M6 6l12 12"/>',
  subir:      '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
  papelera:   '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  flecha:     '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  coche:      '<path d="M14 16H9m10 0h3v-3.15a1 1 0 0 0-.84-.99L16 11l-2.7-3.6a1 1 0 0 0-.8-.4H5.24a2 2 0 0 0-1.8 1.1l-.8 1.63A6 6 0 0 0 2 12.42V16h2"/><circle cx="6.5" cy="16.5" r="2.5"/><circle cx="16.5" cy="16.5" r="2.5"/>',
  tren:       '<rect x="4" y="3" width="16" height="15" rx="2"/><path d="M4 11h16M12 3v8"/><path d="m8 18-2 3M16 18l2 3"/><circle cx="8" cy="14.5" r="1"/><circle cx="16" cy="14.5" r="1"/>',
  barco:      '<path d="M2 20c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2"/><path d="M19.4 19A11.6 11.6 0 0 0 21 13l-9-4-9 4c0 2.4.6 4.5 1.8 6.4"/><path d="M19 12V7a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v5"/><path d="M12 2v3"/>',
  bus:        '<path d="M8 6v6M15 6v6M4 12h16"/><rect x="4" y="3" width="16" height="15" rx="2"/><path d="M7 18v3M17 18v3"/>',
  comida:     '<path d="M3 2v7a3 3 0 0 0 3 3h1a3 3 0 0 0 3-3V2"/><path d="M6.5 2v6"/><path d="M13 22V2c3 0 5 2 5 6v6h-4"/>',
  cafe:       '<path d="M17 8h1a4 4 0 1 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"/><path d="M6 2v2M10 2v2M14 2v2"/>',
  playa:      '<path d="M12 12v8a2 2 0 0 0 4 0"/><path d="M2 12a10 10 0 0 1 20 0Z"/>',
  montana:    '<path d="m8 3 4 8 5-5 5 15H2Z"/>',
  compras:    '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
  ticket:     '<path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M13 5v14"/>',
  templo:     '<path d="M3 21h18"/><path d="M5 21V10l7-6 7 6v11"/><path d="M10 21v-6h4v6"/>',
  luna:       '<path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"/>',
  sol:        '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4"/>',
  solNube:    '<path d="M12 2v2M4.9 4.9l1.4 1.4M20 12h2M19.1 4.9l-1.4 1.4"/><path d="M15.9 12.7a4 4 0 1 0-6.8-3.6"/><path d="M13 22H7a5 5 0 1 1 4.9-6H13a3 3 0 0 1 0 6Z"/>',
  lluvia:     '<path d="M4 14.9A7 7 0 1 1 15.7 8h1.8a4.5 4.5 0 0 1 2.5 8.2"/><path d="M16 14v6M8 14v6M12 16v6"/>',
  tormenta:   '<path d="M6 16.3A7 7 0 1 1 15.7 8h1.8a4.5 4.5 0 0 1 .5 9"/><path d="m13 12-3 5h4l-3 5"/>',
  niebla:     '<path d="M4 14.9A7 7 0 1 1 15.7 8h1.8a4.5 4.5 0 0 1 2.5 8.2"/><path d="M16 17H7M17 21H9"/>',
  nieve:      '<path d="M4 14.9A7 7 0 1 1 15.7 8h1.8a4.5 4.5 0 0 1 2.5 8.2"/><path d="M8 15h.01M8 19h.01M12 17h.01M12 21h.01M16 15h.01M16 19h.01"/>',
  telefono:   '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.5c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/>',
  globo:      '<circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15 15 0 0 1 4 10 15 15 0 0 1-4 10 15 15 0 0 1-4-10 15 15 0 0 1 4-10z"/>',
  cambiar:    '<path d="M7 4v13"/><path d="m4 7 3-3 3 3"/><path d="M17 20V7"/><path d="m14 17 3 3 3-3"/>',
  bombilla:   '<path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7V18h8v-3.3A7 7 0 0 0 12 2z"/>',
  nube:       '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
  nubeOk:     '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/><path d="m9 13.5 2 2 4-4"/>',
  nubeNo:     '<path d="m2 2 20 20"/><path d="M5.78 5.78A7 7 0 0 0 9 19h8.5a4.5 4.5 0 0 0 1.31-.2"/><path d="M21.53 16.5A4.5 4.5 0 0 0 17.5 10h-1.79A7 7 0 0 0 10 5.07"/>',
  refrescar:  '<path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><path d="M21 3v5h-5"/>',
  persona:    '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  compartir:  '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.59 13.51 6.83 3.98M15.41 6.51l-6.82 3.98"/>',
  llave:      '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6M15.5 7.5l3 3L22 7l-3-3"/>',
  lapiz:      '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>'
};
const RELLENOS = { avion: true, rayo: true, montana: true, luna: true, telefono: true };

function ico(n, t = 20, extra = "") {
  const c = ICONOS[n] || ICONOS.pin;
  const relleno = RELLENOS[n];
  return `<svg width="${t}" height="${t}" viewBox="0 0 24 24" aria-hidden="true" ${extra}
    fill="${relleno ? "currentColor" : "none"}" stroke="${relleno ? "none" : "currentColor"}"
    stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${c}</svg>`;
}

const ICO_TIPO = {
  avion: "avion", tren: "tren", ferry: "barco", barco: "barco", bus: "bus", coche: "coche",
  hotel: "casa", comida: "comida", gastronomia: "comida", playa: "playa", montana: "montana",
  compras: "compras", actividad: "ticket", visita: "pin", templo: "templo", idea: "bombilla"
};
const COMIDAS = [
  { k: "desayuno",  lb: "Desayuno",   ico: "cafe" },
  { k: "comida",    lb: "Comida",     ico: "comida" },
  { k: "cena",      lb: "Cena",       ico: "luna" },
  { k: "paracomer", lb: "Para comer", ico: "comida" }
];
const ES_COMIDA = { desayuno: 1, comida: 1, cena: 1, paracomer: 1, comer: 1 };
const MOMENTOS = {
  manana: { lb: "Mañana", ancla: "09:00" },
  tarde:  { lb: "Tarde",  ancla: "16:00" },
  noche:  { lb: "Noche",  ancla: "21:00" }
};
const MODO = {
  avion: { nombre: "Vuelo",  num: "Vuelo",   veh: "Avión",    docs: "Tarjetas de embarque", subir: "Subir tarjeta de embarque", llegar: "para aterrizar", plural: "Vuelos" },
  tren:  { nombre: "Tren",   num: "Tren",    veh: "Tren",     docs: "Billetes", subir: "Subir billete", llegar: "para llegar", plural: "Trenes" },
  bus:   { nombre: "Bus",    num: "Línea",   veh: "Vehículo", docs: "Billetes", subir: "Subir billete", llegar: "para llegar", plural: "Buses" },
  ferry: { nombre: "Barco",  num: "Barco",   veh: "Barco",    docs: "Billetes", subir: "Subir billete", llegar: "para llegar", plural: "Barcos" },
  coche: { nombre: "Coche",  num: "Ref.",    veh: "Vehículo", docs: "Documentos", subir: "Subir documento", llegar: "para llegar", plural: "Coche" }
};
const modoDe = t => MODO[t.modo] || MODO.avion;
const CATEGORIAS = ["Comida", "Transporte", "Alojamiento", "Actividad", "Compras", "Otros"];
const ICO_CAT = { Comida: "comida", Transporte: "ruta", Alojamiento: "casa", Actividad: "ticket", Compras: "compras", Otros: "cartera" };

/* ============================ 3. ESTADO LOCAL ============================ */

const CLAVE = "misviajes.estado.v1";
let estado = {
  viajeActivo: null, tema: "dia", pestana: "ahora",
  check: {}, tipos: {}, gastos: {}, contactos: {},
  conexion: null,   // { url, clave }
  cola: []          // cambios de gastos pendientes de subir a la hoja
};

function cargarEstado() {
  try {
    const raw = localStorage.getItem(CLAVE);
    if (raw) estado = Object.assign(estado, JSON.parse(raw));
  } catch (e) { console.warn("No se pudo leer el estado guardado", e); }
  if (estado.pestana === "vuelos") estado.pestana = "transportes";
  if (!Array.isArray(estado.cola)) estado.cola = [];
}
function guardarEstado() {
  try { localStorage.setItem(CLAVE, JSON.stringify(estado)); }
  catch (e) { console.warn("No se pudo guardar el estado", e); }
}

/* Última copia de los datos de las hojas. Es lo que se enseña sin conexión. */
const CLAVE_DATOS = "misviajes.datos.v1";
let DATOS = { viajes: [], generado: null, recibido: null, errores: [] };
function cargarDatos() {
  try { const r = localStorage.getItem(CLAVE_DATOS); if (r) DATOS = Object.assign(DATOS, JSON.parse(r)); }
  catch (e) { console.warn("No se pudo leer la copia de datos", e); }
}
function guardarDatos() {
  try { localStorage.setItem(CLAVE_DATOS, JSON.stringify(DATOS)); }
  catch (e) { console.warn("No se pudo guardar la copia de datos", e); }
}

/* ============================ 4. CONEXIÓN CON LAS HOJAS ================== */

const SYNC = { estado: "reposo", error: null, enCurso: null, enviando: null };

async function llamar(opciones, params, espera) {
  const c = estado.conexion;
  if (!c) throw new Error("Sin conexión configurada");
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), espera || 45000);
  try {
    let url = c.url, init = { redirect: "follow", signal: ctrl.signal };
    if (opciones === "GET") {
      url += (url.includes("?") ? "&" : "?") + new URLSearchParams(Object.assign({ clave: c.clave }, params));
    } else {
      init.method = "POST";
      init.headers = { "Content-Type": "text/plain;charset=utf-8" };
      init.body = JSON.stringify(Object.assign({ clave: c.clave }, params));
    }
    const resp = await fetch(url, init);
    if (!resp.ok) throw new Error("El script respondió " + resp.status);
    const texto = await resp.text();
    let j;
    try { j = JSON.parse(texto); }
    catch (e) { throw new Error("La dirección no parece la del script (¿acaba en /exec?)"); }
    if (!j.ok) throw new Error(j.error === "clave" ? "La clave no coincide con la del script" : (j.error || "Error del script"));
    return j;
  } catch (e) {
    if (e.name === "AbortError") throw new Error("El script tarda demasiado en responder");
    throw e;
  } finally { clearTimeout(t); }
}

/** Sube los gastos pendientes y descarga todo de nuevo. */
function sincronizar() {
  if (!estado.conexion) return Promise.resolve();
  if (SYNC.enCurso) return SYNC.enCurso;
  SYNC.enCurso = (async () => {
    SYNC.estado = "cargando"; pintarSync();
    try {
      const antes = JSON.stringify(DATOS.viajes) + estado.cola.length;
      await enviarCola();
      const r = await llamar("GET", { accion: "todo" });
      DATOS = { viajes: r.viajes || [], generado: r.generado, recibido: Date.now(), errores: r.errores || [] };
      migrarGastosAntiguos();
      guardarDatos();
      SYNC.estado = "ok"; SYNC.error = null;
      if (JSON.stringify(DATOS.viajes) + estado.cola.length !== antes || !VIAJE_ACTIVO) {
        montarViajes();
        await recargarDocs();
        pintar(true);
      }
      if (estado.cola.length) empujar();
      docsNube();                                  // subir y bajar documentos, por detrás
    } catch (e) {
      SYNC.estado = navigator.onLine === false ? "offline" : "error";
      SYNC.error = e.message;
      console.warn("Sincronización:", e);
      if (!VIAJES.length) pintar();
    } finally {
      SYNC.enCurso = null;
      pintarSync();
    }
  })();
  return SYNC.enCurso;
}

/** Manda la cola de cambios (gastos, nombres y borrados de documentos).
 *  Lo que no sale se queda para luego. */
async function enviarCola() {
  if (!estado.cola.length || !estado.conexion) return;
  const ops = estado.cola.slice();
  const r = await llamar("POST", { accion: "lote", ops });
  const hechas = new Set(r.hechas || []);
  estado.cola = estado.cola.filter(o => !hechas.has(o.opId));
  guardarEstado();
  Object.entries(r.gastosViaje || {}).forEach(([hoja, lista]) => {
    DATOS.viajes.filter(v => v.hoja === hoja).forEach(v => v.gastosViaje = lista);
    VIAJES.filter(v => v.hoja === hoja).forEach(v => v.gastosViaje = lista);
  });
  Object.entries(r.documentos || {}).forEach(([hoja, lista]) => ponerListaDocs(hoja, lista));
  guardarDatos();
}

/** Intento rápido de subir la cola (tras apuntar un gasto). */
function empujar() {
  if (SYNC.enviando || SYNC.enCurso) return;
  if (navigator.onLine === false) { SYNC.estado = "offline"; pintarSync(); return; }
  SYNC.enviando = (async () => {
    try { await enviarCola(); SYNC.estado = "ok"; SYNC.error = null; }
    catch (e) { SYNC.estado = navigator.onLine === false ? "offline" : "error"; SYNC.error = e.message; }
    finally {
      SYNC.enviando = null; pintarSync();
      if (estado.pestana === "dinero" && $("#hoja").dataset.abierto !== "1") pintar(true);
    }
  })();
}

/** Gastos que se apuntaron en el móvil con la versión anterior de la app. */
function migrarGastosAntiguos() {
  let movidos = 0;
  Object.entries(estado.gastos || {}).forEach(([vid, lista]) => {
    const v = DATOS.viajes.find(x => x.id === vid);
    if (!v || !Array.isArray(lista)) return;
    lista.forEach(g => {
      estado.cola.push({ opId: nuevoId("o"), tipo: "gasto", hoja: v.hoja, gasto: {
        id: g.id || nuevoId("g"), fecha: g.fecha, quien: "", concepto: g.concepto,
        categoria: g.categoria, importe: g.importe, moneda: g.moneda, eur: null, creado: g.creado || Date.now()
      }});
      movidos++;
    });
    delete estado.gastos[vid];
  });
  if (movidos) guardarEstado();
}

/* ============================ 5. ALMACÉN DE DOCUMENTOS (IndexedDB) ======= */

const DB = {
  _p: null,
  abrir() {
    if (this._p) return this._p;
    this._p = new Promise((ok, ko) => {
      const r = indexedDB.open("misviajes-docs", 1);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains("docs")) {
          const s = db.createObjectStore("docs", { keyPath: "id" });
          s.createIndex("porRef", ["viajeId", "refId"], { unique: false });
          s.createIndex("porViaje", "viajeId", { unique: false });
        }
      };
      r.onsuccess = () => ok(r.result);
      r.onerror = () => ko(r.error);
    });
    return this._p;
  },
  async _tx(modo, fn) {
    const db = await this.abrir();
    return new Promise((ok, ko) => {
      const tx = db.transaction("docs", modo);
      const res = fn(tx.objectStore("docs"));
      tx.oncomplete = () => ok(res && res.result !== undefined ? res.result : res);
      tx.onerror = () => ko(tx.error);
    });
  },
  poner(doc)     { return this._tx("readwrite", s => s.put(doc)); },
  borrar(id)     { return this._tx("readwrite", s => s.delete(id)); },
  todos(viajeId) {
    return this._tx("readonly", s => s.index("porViaje").getAll(viajeId));
  },
  todosTodos()   { return this._tx("readonly", s => s.getAll()); },
  /** Un documento por su ID, o null si ya no está. */
  async uno(id) {
    const db = await this.abrir();
    return new Promise((ok, ko) => {
      const r = db.transaction("docs", "readonly").objectStore("docs").get(id);
      r.onsuccess = () => ok(r.result || null);
      r.onerror = () => ko(r.error);
    });
  }
};

/* Cada documento vive en el móvil (IndexedDB) y, si el script ya sabe de
   documentos, también en tu Drive, con una fila en 📱 Documentos.
     subido: false → solo está en este móvil; se sube en cuanto hay red.
     subido: true  → está en Drive; si desaparece de la hoja, se borra aquí.
   Los que están en Drive y aún no en este móvil salen como «remotos» (sin
   imagen) hasta que se bajan. */
let DOCS = [];                                   // los de este móvil, del viaje activo
const NUBE = { enCurso: null, otraVez: false, subiendo: new Set(), bajando: new Set(), pendientes: 0, error: null };

const nubeActiva = v => !!(v && Array.isArray(v.documentos));      // el script sabe de documentos
const fechaDoc = c => typeof c === "number" ? c : (Date.parse(c || "") || 0);
const opsDoc = (tipo, id) => estado.cola.filter(o => o.tipo === tipo && o.id === id);
const opDoc = (tipo, id) => { const l = opsDoc(tipo, id); return l[l.length - 1] || null; };

/** Lo de este móvil + lo que está en Drive y aún no se ha bajado. */
function docsDe(ref) {
  const v = viaje();
  const aqui = new Set(DOCS.map(d => d.id));
  const remotos = (nubeActiva(v) ? v.documentos : [])
    .filter(s => s.ref === ref && !aqui.has(s.id) && !opDoc("doc_borrar", s.id))
    .map(s => ({ id: s.id, refId: s.ref, nombre: (opDoc("doc_nombre", s.id) || s).nombre,
                 creado: fechaDoc(s.creado), paginas: s.paginas || [], imagenes: [], remoto: true }));
  return DOCS.filter(d => d.refId === ref).concat(remotos).sort((a, b) => a.creado - b.creado);
}

async function recargarDocs() {
  try {
    const todos = (await DB.todosTodos()) || [];
    const v = viaje();
    DOCS = v ? todos.filter(d => d.viajeId === v.id) : [];
    NUBE.pendientes = todos.filter(d => !d.subido && nubeActiva(VIAJES.find(x => x.id === d.viajeId))).length;
  } catch (e) { DOCS = []; console.warn("IndexedDB no disponible", e); }
}

/** La lista de 📱 Documentos que acaba de mandar el script. */
function ponerListaDocs(hoja, lista) {
  if (!Array.isArray(lista)) return;
  DATOS.viajes.filter(v => v.hoja === hoja).forEach(v => v.documentos = lista);
  VIAJES.filter(v => v.hoja === hoja).forEach(v => v.documentos = JSON.parse(JSON.stringify(lista)));
}
/** Cambia algo de un documento en la lista guardada, sin esperar al script. */
function tocarListaDocs(hoja, id, fn) {
  DATOS.viajes.concat(VIAJES).filter(v => v.hoja === hoja && Array.isArray(v.documentos)).forEach(v => {
    v.documentos = v.documentos.map(d => d.id === id ? fn(Object.assign({}, d)) : d).filter(Boolean);
  });
}

/* --- Imágenes para el viaje de ida y vuelta a Drive --- */

const LADO_MAX = 2000, CALIDAD = 0.82;
function imagenHtml(blob) {
  return new Promise((ok, ko) => {
    const u = URL.createObjectURL(blob), i = new Image();
    i.onload = () => { URL.revokeObjectURL(u); ok(i); };
    i.onerror = () => { URL.revokeObjectURL(u); ko(new Error("Formato de imagen no admitido")); };
    i.src = u;
  });
}
function cargarImagen(blob) {
  return window.createImageBitmap ? createImageBitmap(blob).catch(() => imagenHtml(blob)) : imagenHtml(blob);
}
const blobABase64 = b => new Promise((ok, ko) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(",")[1] || "");
  r.onerror = () => ko(r.error);
  r.readAsDataURL(b);
});
function base64ABlob(s, tipo) {
  const bin = atob(s), a = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
  return new Blob([a], { type: tipo || "image/jpeg" });
}
/** Una página lista para subir: JPEG de 2000 px como mucho, en base64. */
async function aJpegBase64(blob) {
  const img = await cargarImagen(blob);
  const k = Math.min(1, LADO_MAX / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  if (img.close) img.close();
  const jpg = await new Promise((ok, ko) => c.toBlob(b => b ? ok(b) : ko(new Error("No se pudo preparar la imagen")), "image/jpeg", CALIDAD));
  return blobABase64(jpg);
}

/* --- Sincronización de documentos con Drive ---
   Va por detrás y nunca bloquea la app: sube lo que solo está aquí, aplica
   los cambios de nombre y los borrados hechos en el otro móvil y baja lo que
   falta del viaje activo. Los nombres y borrados hechos aquí van por la cola
   de cambios, como los gastos. */

function docsNube() {
  if (!estado.conexion) return Promise.resolve();
  if (NUBE.enCurso) { NUBE.otraVez = true; return NUBE.enCurso; }
  NUBE.enCurso = (async () => {
    NUBE.error = null;
    try {
      await subirDocs();
      await alinearDocs();
      await bajarDocs();
    } catch (e) { NUBE.error = e.message; console.warn("Documentos:", e); }
    finally {
      NUBE.enCurso = null;
      await recargarDocs();
      pintarSync();
      repintarDocs();
      if (NUBE.otraVez) { NUBE.otraVez = false; docsNube(); }
    }
  })();
  return NUBE.enCurso;
}

/** Vuelve a pintar si en pantalla hay documentos y no hay nada abierto encima. */
function repintarDocs() {
  if ($("#hoja").dataset.abierto === "1" || $("#visor").dataset.abierto === "1") return;
  if (["ahora", "transportes", "mas"].includes(estado.pestana) && viaje()) pintar(true);
}

async function subirDocs() {
  const todos = (await DB.todosTodos()) || [];
  let hubo = false;
  for (const d of todos) {
    if (d.subido || !d.imagenes || !d.imagenes.length) continue;
    const v = VIAJES.find(x => x.id === d.viajeId);
    if (!nubeActiva(v)) continue;
    if (navigator.onLine === false) break;
    NUBE.subiendo.add(d.id); repintarDocs();
    try {
      const paginas = [];
      for (const b of d.imagenes.slice(0, 10)) paginas.push(await aJpegBase64(b));
      const r = await llamar("POST", { accion: "doc_subir", hoja: v.hoja,
        doc: { id: d.id, nombre: d.nombre, ref: d.refId, creado: d.creado }, paginas }, 180000);
      if (!Array.isArray(r.documentos)) throw new Error("el script no está actualizado");
      ponerListaDocs(v.hoja, r.documentos);
      const ahora = await DB.uno(d.id);
      if (ahora) {
        ahora.subido = true; ahora.nube = true;
        await DB.poner(ahora);
        // Si le cambiaste el nombre mientras subía, el nombre nuevo va detrás
        if (ahora.nombre !== d.nombre) estado.cola.push({ opId: nuevoId("o"), tipo: "doc_nombre", hoja: v.hoja, id: d.id, nombre: ahora.nombre });
      } else {
        // Lo borraste mientras subía: se borra también de Drive
        estado.cola.push({ opId: nuevoId("o"), tipo: "doc_borrar", hoja: v.hoja, id: d.id });
        tocarListaDocs(v.hoja, d.id, () => null);
      }
      hubo = true;
    } catch (e) {
      NUBE.error = "No se pudo subir «" + d.nombre + "»: " + e.message;
      console.warn(NUBE.error);
      if (/no está actualizado|clave/.test(e.message)) break;
    } finally { NUBE.subiendo.delete(d.id); }
  }
  if (hubo) { guardarDatos(); guardarEstado(); if (estado.cola.length) empujar(); }
  return hubo;
}

/** Nombres, a qué va cada uno y borrados: manda lo que diga la hoja, salvo
 *  un cambio de nombre hecho aquí que aún no ha salido. */
async function alinearDocs() {
  const todos = (await DB.todosTodos()) || [];
  let hubo = false;
  for (const d of todos) {
    if (!d.subido) continue;
    const v = VIAJES.find(x => x.id === d.viajeId);
    if (!nubeActiva(v)) continue;
    const s = v.documentos.find(x => x.id === d.id);
    if (!s) { await DB.borrar(d.id); hubo = true; continue; }       // lo borró el otro móvil
    const pend = opDoc("doc_nombre", d.id);
    const nombre = pend ? pend.nombre : s.nombre;
    if (nombre !== d.nombre || s.ref !== d.refId) {
      d.nombre = nombre; d.refId = s.ref;
      await DB.poner(d); hubo = true;
    }
  }
  return hubo;
}

/** Baja al móvil lo que está en Drive y aquí no, del viaje que estás viendo. */
async function bajarDocs() {
  const v = viaje();
  if (!nubeActiva(v)) return false;
  const aqui = new Set(((await DB.todos(v.id)) || []).map(d => d.id));
  let hubo = false;
  for (const s of v.documentos.slice()) {
    if (aqui.has(s.id) || opDoc("doc_borrar", s.id) || NUBE.bajando.has(s.id)) continue;
    if (navigator.onLine === false) break;
    NUBE.bajando.add(s.id); repintarDocs();
    try {
      const imagenes = [];
      for (const a of s.paginas || []) {
        const r = await llamar("GET", { accion: "doc", hoja: v.hoja, archivo: a }, 90000);
        if (!r.datos) throw new Error("el script no está actualizado");
        imagenes.push(base64ABlob(r.datos, r.tipo));
      }
      if (!imagenes.length) continue;
      const pend = opDoc("doc_nombre", s.id);
      await DB.poner({ id: s.id, viajeId: v.id, refId: s.ref, nombre: pend ? pend.nombre : s.nombre,
        tipo: "image/jpeg", creado: fechaDoc(s.creado) || Date.now(), imagenes, subido: true, nube: true });
      hubo = true;
    } catch (e) {
      NUBE.error = "No se pudo bajar «" + s.nombre + "»: " + e.message;
      console.warn(NUBE.error);
      if (/no está actualizado|clave/.test(e.message)) break;
    } finally { NUBE.bajando.delete(s.id); }
  }
  return hubo;
}

/** Lápiz: cambia el nombre aquí y, si está en Drive, también allí. */
async function renombrarDoc(id, nombre) {
  const v = viaje();
  const local = await DB.uno(id);
  if (local) { local.nombre = nombre; await DB.poner(local); }
  const enNube = nubeActiva(v) && ((local && local.subido) || (!local && v.documentos.some(s => s.id === id)));
  if (enNube) {
    estado.cola = estado.cola.filter(o => !(o.tipo === "doc_nombre" && o.id === id));
    estado.cola.push({ opId: nuevoId("o"), tipo: "doc_nombre", hoja: v.hoja, id, nombre });
    tocarListaDocs(v.hoja, id, d => Object.assign(d, { nombre }));
    guardarEstado(); guardarDatos(); empujar();
  }
  await recargarDocs();
}

/** Papelera del visor: se borra aquí y, si estaba en Drive, de los dos móviles. */
async function borrarDoc(id) {
  const v = viaje();
  const local = await DB.uno(id);
  await DB.borrar(id);
  if (local && local.subido && nubeActiva(v)) {
    estado.cola = estado.cola.filter(o => !(o.tipo === "doc_nombre" && o.id === id));
    estado.cola.push({ opId: nuevoId("o"), tipo: "doc_borrar", hoja: v.hoja, id });
    tocarListaDocs(v.hoja, id, () => null);
    guardarEstado(); guardarDatos(); empujar();
  }
  await recargarDocs();
}

/* --- Importar un archivo (imagen o PDF) --- */

let _pdfjsCargado = null;
function cargarPdfJs() {
  if (_pdfjsCargado) return _pdfjsCargado;
  _pdfjsCargado = new Promise((ok, ko) => {
    const s = document.createElement("script");
    s.src = "lib/pdf.min.js";
    s.onload = () => {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = "lib/pdf.worker.min.js";
      ok(window.pdfjsLib);
    };
    s.onerror = () => ko(new Error("No se pudo cargar pdf.js"));
    document.head.appendChild(s);
  });
  return _pdfjsCargado;
}

async function pdfAImagenes(file) {
  const pdfjs = await cargarPdfJs();
  const buf = await file.arrayBuffer();
  const pdf = await pdfjs.getDocument({ data: buf }).promise;
  const paginas = [];
  const n = Math.min(pdf.numPages, 6);
  for (let i = 1; i <= n; i++) {
    const page = await pdf.getPage(i);
    const v1 = page.getViewport({ scale: 1 });
    const escala = Math.min(1800 / v1.width, 3);
    const vp = page.getViewport({ scale: escala });
    const c = document.createElement("canvas");
    c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    paginas.push(await new Promise(r => c.toBlob(r, "image/jpeg", 0.92)));
  }
  return paginas;
}

async function importarArchivo(file, refId, etiqueta) {
  const id = "d" + Date.now() + Math.random().toString(36).slice(2, 7);
  const doc = {
    id, viajeId: viaje().id, refId,
    nombre: String(etiqueta || file.name || "Documento").replace(/\.[a-z0-9]{2,5}$/i, "") || "Documento",
    tipo: file.type, creado: Date.now(),
    original: file, imagenes: [], subido: false
  };
  if (/pdf/i.test(file.type) || /\.pdf$/i.test(file.name || "")) {
    doc.imagenes = await pdfAImagenes(file);
  } else if (/^image\//i.test(file.type)) {
    doc.imagenes = [file];
  } else {
    throw new Error("Solo se admiten imágenes y PDF.");
  }
  await DB.poner(doc);
  await recargarDocs();
  return doc;
}

/* ============================ 6. MODELO ============================ */

let VIAJES = [];
let VIAJE_ACTIVO = null;
const viaje = () => VIAJE_ACTIVO;

const tzDe = (v, ciudad) => (v.lugares[ciudad] && v.lugares[ciudad].tz) || v.casa.tz;

function montarViajes() {
  VIAJES = (DATOS.viajes || []).map(v => {
    try { return prepararViaje(JSON.parse(JSON.stringify(v))); }
    catch (e) { console.error("Viaje con datos rotos", v && v.nombre, e); return null; }
  }).filter(Boolean).sort((a, b) => a.inicio.localeCompare(b.inicio));
  VIAJE_ACTIVO = VIAJES.find(v => v.id === estado.viajeActivo) || elegirViajePorFecha();
  if (VIAJE_ACTIVO) estado.viajeActivo = VIAJE_ACTIVO.id;
}

function elegirViajePorFecha() {
  const n = Date.now();
  return VIAJES.find(v => n <= v._finMs) || VIAJES[VIAJES.length - 1] || null;
}

/** Deja un viaje listo para pintar: horas en UTC, días, avisos… */
function prepararViaje(v) {
  v._avisosApp = [];
  ["transportes", "alojamientos", "plan", "gastos", "mochila", "emergencia", "gastosViaje", "monedas", "avisos", "viajeros"]
    .forEach(k => { if (!Array.isArray(v[k])) v[k] = []; });
  v.lugares = v.lugares || {};
  v.casa = v.casa || { ciudad: "Casa", tz: "Europe/Madrid" };
  if (!tzValida(v.casa.tz)) { av(v, `La zona horaria de casa «${v.casa.tz}» no existe. Uso Europe/Madrid.`); v.casa.tz = "Europe/Madrid"; }
  Object.entries(v.lugares).forEach(([c, l]) => {
    if (!tzValida(l.tz)) { av(v, `📱 Lugares: la zona horaria de ${c} («${l.tz}») no existe. Uso la de casa.`); l.tz = v.casa.tz; }
  });
  const revisa = (ciudad, donde) => {
    if (ciudad && !v.lugares[ciudad] && !v._avisosApp.some(x => x.includes(`«${ciudad}»`)))
      av(v, `«${ciudad}» (${donde}) no está en 📱 Lugares: uso la hora de casa. Añádela o escríbela igual.`);
  };

  /* Fechas del viaje: si faltan, se deducen de lo que haya */
  const fechas = [].concat(
    v.transportes.map(t => t.salida.slice(0, 10)), v.transportes.map(t => t.llegada.slice(0, 10)),
    v.alojamientos.map(a => a.entrada), v.alojamientos.map(a => a.salida),
    v.plan.filter(p => p.fecha).map(p => p.fecha)).filter(Boolean).sort();
  v._vacio = !v.inicio && !fechas.length;
  if (!v.inicio) v.inicio = fechas[0] || fechaISO(Date.now(), v.casa.tz);
  if (!v.fin) v.fin = fechas[fechas.length - 1] || v.inicio;
  if (v.fin < v.inicio) { av(v, "📱 Viaje: el Fin es anterior al Inicio."); v.fin = v.inicio; }

  /* Transportes */
  v._trans = v.transportes.map(t => {
    revisa(t.desde.ciudad, "Transportes"); revisa(t.hasta.ciudad, "Transportes");
    const tzO = tzDe(v, t.desde.ciudad), tzD = tzDe(v, t.hasta.ciudad);
    const sal = aUTC(t.salida, tzO), lle = aUTC(t.llegada, tzD);
    if (lle < sal) av(v, `📱 Transportes: ${t.desde.ciudad} → ${t.hasta.ciudad} llega antes de salir. Revisa fechas y zonas horarias.`);
    return Object.assign({}, t, { tzO, tzD, sal, lle, durMs: lle - sal });
  }).filter(t => isFinite(t.sal) && isFinite(t.lle)).sort((a, b) => a.sal - b.sal);

  v._trans.forEach((t, i) => {
    const sig = v._trans[i + 1];
    t.conexion = null;
    if (sig && !sig.pendiente && sig.desde.ciudad === t.hasta.ciudad) {
      const ms = sig.sal - t.lle;
      if (ms >= 0 && ms < 20 * 3600e3) {
        sig.esEnlace = true;
        t.conexion = {
          ms, ciudad: t.hasta.ciudad, siguiente: sig,
          cambiaTerminal: !!(t.hasta.terminal && sig.desde.terminal && t.hasta.terminal !== sig.desde.terminal),
          ajustada: ms < 150 * 60e3
        };
      }
    }
  });

  /* Alojamientos */
  v._camas = v.alojamientos.map(a => {
    revisa(a.ciudad, "Alojamientos");
    const tz = tzDe(v, a.ciudad);
    return Object.assign({}, a, {
      tz,
      inMs: aUTC(a.entrada + "T" + (a.horaEntrada || "15:00"), tz),
      outMs: aUTC(a.salida + "T" + (a.horaSalida || "12:00"), tz)
    });
  }).sort((a, b) => a.inMs - b.inMs);

  v._inicioMs = aUTC(v.inicio + "T00:00", v.casa.tz);
  v._finMs = aUTC(v.fin + "T23:59", v.casa.tz);

  construirDias(v);
  v._nochesSinCama = nochesSinCama(v);
  v.monedas.forEach(m => { if (!m.porEuro) m.porEuro = null; });
  return v;
}

/** Dónde estáis a una hora concreta, según lo último que haya pasado. */
function ciudadEn(v, ms) {
  let mejor = null, t = -Infinity;
  v._trans.forEach(x => { if (x.lle <= ms && x.lle > t) { t = x.lle; mejor = x.hasta.ciudad; } });
  v._camas.forEach(a => {
    /* La hora de entrada es «desde cuándo se puede»: si ese día llegáis más
       tarde en avión, tren…, el hotel no cuenta hasta haber llegado. */
    const llega = v._trans.reduce((m, x) => fechaISO(x.lle, x.tzD) === a.entrada ? Math.max(m, x.lle) : m, a.inMs);
    if (llega <= ms && llega >= t) { t = llega; mejor = a.ciudad; }
  });
  if (!mejor) mejor = v._trans[0] ? v._trans[0].desde.ciudad : v.casa.ciudad;
  return mejor;
}

/** Un día por fecha del viaje, con su ciudad, sus planes y sus comidas. */
function construirDias(v) {
  const tzRef = v.casa.tz;
  const dias = [];
  let cur = aUTC(v.inicio + "T12:00", tzRef);
  const fin = aUTC(v.fin + "T12:00", tzRef);
  while (cur <= fin && dias.length < 120) {
    dias.push({ fecha: fechaISO(cur, tzRef), ms: cur, ciudad: null, planes: [], comidas: [] });
    cur += 86400e3;
  }
  v._ideas = [];
  v.plan.forEach((p, i) => {
    p._i = i;
    p.tipo = (p.tipo || "").replace(/[^a-z]/g, "");
    if (p.tipo === "comer") p.tipo = "paracomer";
    if (!p.fecha) { if (p.texto) v._ideas.push(p); return; }
    const d = dias.find(x => x.fecha === p.fecha);
    if (!d) { av(v, `📱 Itinerario: «${p.texto || p.ciudad}» es del ${fechaCorta(p.fecha)}, fuera de las fechas del viaje.`); return; }
    if (p.ciudad && !d.ciudad) d.ciudad = p.ciudad;
    if (!p.texto) return;                               // fila que solo marca la ciudad
    (ES_COMIDA[p.tipo] ? d.comidas : d.planes).push(p);
  });

  dias.forEach(d => {
    if (!d.ciudad) {
      const cama = v._camas.find(a => a.entrada <= d.fecha && d.fecha < a.salida);
      d.ciudad = cama ? cama.ciudad : ciudadEn(v, d.ms);
    }
    const tz = tzDe(v, d.ciudad);
    d.tz = tz;
    /* Lo que no tiene hora hereda la de la fila anterior; si el día empieza
       con un trayecto de mañana, lo que no tiene hora va después de llegar. */
    let ancla = aUTC(d.fecha + "T00:00", tz);
    v._trans.forEach(t => {
      if (fechaISO(t.sal, t.tzO) === d.fecha && +hora(t.sal, t.tzO).slice(0, 2) < 12 && fechaISO(t.lle, t.tzD) === d.fecha)
        ancla = Math.max(ancla, t.lle);
    });
    let prev = ancla;
    /* Planes y comidas comparten el orden de la hoja, para que cada comida
       caiga en su sitio dentro del recorrido del día. */
    d.planes.concat(d.comidas).sort((a, b) => a._i - b._i).forEach(p => {
      if (p.hora) { p._ms = aUTC(d.fecha + "T" + p.hora, tz); p._blando = false; }
      else if (MOMENTOS[p.momento]) { p._ms = aUTC(d.fecha + "T" + MOMENTOS[p.momento].ancla, tz); p._blando = true; }
      else {
        /* «Tras el check-out…» en la Nota: va justo después de la salida del
           hotel de ese día, sin tener que ponerle hora. */
        const sale = /^\s*tras el check-?out/i.test(p.nota || "") && v._camas.find(a => a.salida === d.fecha);
        p._ms = Math.max(prev, sale ? sale.outMs : 0) + 1000; p._blando = true;
      }
      prev = p._ms;
    });
  });
  v.dias = dias;
}
function av(v, t) { if (!v._avisosApp.includes(t)) v._avisosApp.push(t); }

/** Noches entre inicio y fin sin hotel y sin ir de viaje en ese momento. */
function nochesSinCama(v) {
  if (v._vacio) return [];
  const out = [];
  v.dias.slice(0, -1).forEach((d, i) => {
    if (v._camas.some(a => a.entrada <= d.fecha && d.fecha < a.salida)) return;
    const sig = v.dias[i + 1];
    const madrugada = aUTC(sig.fecha + "T03:00", d.tz);
    if (v._trans.some(t => t.sal <= madrugada && t.lle >= madrugada)) return;
    out.push({ fecha: d.fecha, ciudad: d.ciudad });
  });
  return out;
}

/** Lista plana de todo lo que ocurre, ordenada en el tiempo. */
function eventos(v) {
  const ev = [];
  v._trans.forEach(t => {
    ev.push({
      ms: t.sal, tipo: t.modo, clase: "transporte", ref: t,
      titulo: `${t.desde.ciudad} → ${t.hasta.ciudad}`,
      sub: t.pendiente ? "Sin reservar" : [t.compania, t.numero].filter(Boolean).join(" · "),
      tz: t.tzO, fecha: fechaISO(t.sal, t.tzO)
    });
  });
  v._camas.forEach(a => {
    ev.push({ ms: a.inMs, tipo: "hotel", clase: "checkin", ref: a, titulo: "Entrada · " + a.nombre, sub: a.habitacion, tz: a.tz, fecha: a.entrada });
    /* Si ese día ya hay un paso tuyo que empieza por «Check-out», la salida
       automática sobra: saldría dos veces. */
    if (!v.plan.some(p => p.fecha === a.salida && /^\s*check-?out/i.test(p.texto || "")))
      ev.push({ ms: a.outMs, tipo: "hotel", clase: "checkout", ref: a, titulo: "Salida · " + a.nombre, sub: a.zona || a.ciudad, tz: a.tz, fecha: a.salida });
  });
  v.dias.forEach(d => {
    d.planes.forEach(p => {
      ev.push({
        ms: p._ms, blando: p._blando, momento: !p.hora && MOMENTOS[p.momento] ? p.momento : null,
        tipo: p.tipo || "visita", clase: "plan", ref: p,
        titulo: p.texto, sub: p.nota, tz: d.tz, fecha: d.fecha, orden: p._i
      });
    });
  });
  return ev.sort((a, b) => a.ms - b.ms || (a.orden || 0) - (b.orden || 0));
}

/** Dónde estoy ahora (o dónde estaré al empezar el viaje). */
function ubicacion(v, ahora) {
  const tzRef = v.casa.tz;
  const hoy = fechaISO(ahora, tzRef);
  let ciudad = null;
  const d = v.dias.find(x => x.fecha === hoy);
  /* Durante el viaje manda lo último que ha pasado (último trayecto o entrada
     de hotel), no la ciudad del día: un día con vuelo tiene dos. */
  if (d) ciudad = v._trans.length || v._camas.length ? ciudadEn(v, ahora) : d.ciudad;
  else if (ahora > v._finMs) ciudad = v.casa.ciudad;
  else if (ahora < v._inicioMs) {
    // Viaje sin empezar: apunta a la primera ciudad de destino con otra zona horaria.
    const primeraFuera = v.dias.find(x => tzDe(v, x.ciudad) !== tzRef);
    ciudad = primeraFuera ? primeraFuera.ciudad : (v.dias[v.dias.length - 1] || {}).ciudad;
  }
  const enRuta = v._trans.find(t => ahora >= t.sal && ahora <= t.lle);
  if (enRuta) ciudad = enRuta.hasta.ciudad;
  if (!ciudad) ciudad = v.casa.ciudad;
  return { ciudad, tz: tzDe(v, ciudad) };
}

/** El día de hoy según la hora de donde estáis (fuera del viaje, la de casa). */
function hoyDe(v, ahora) {
  return fechaISO(ahora, ahora >= v._inicioMs && ahora <= v._finMs ? ubicacion(v, ahora).tz : v.casa.tz);
}

/* ---------- El tiempo (Open-Meteo) ----------
   Gratis para uso personal y sin clave. Da hasta 16 días de previsión. Se
   guarda en el móvil, así que sin conexión sale la última que se bajó. Solo
   se mandan las coordenadas de cada ciudad. Si una ciudad no está en la lista,
   se busca por su nombre una vez y se recuerda. */
const CLAVE_TIEMPO = "misviajes.tiempo.v1";
let TIEMPO = { sitios: {}, ciudades: {} };
try { TIEMPO = Object.assign(TIEMPO, JSON.parse(localStorage.getItem(CLAVE_TIEMPO) || "{}")); } catch (e) {}
const COORD_CIUDAD = {
  "vigo": [42.24, -8.72], "pontevedra": [42.43, -8.64], "madrid": [40.42, -3.7], "doha": [25.29, 51.53],
  "bangkok": [13.756, 100.502], "chiang mai": [18.788, 98.985], "khao lak": [8.64, 98.25], "phuket": [7.89, 98.35],
  "kuala lumpur": [3.139, 101.687], "tokio": [35.68, 139.69], "kioto": [35.01, 135.77], "osaka": [34.69, 135.5]
};
const TIEMPO_CADA = 3 * 3600e3;
let _tiempoEnCurso = false;

/** [icono, texto] de un código del tiempo (tabla WMO). */
function cielo(c) {
  if (c <= 1) return ["sol", "Sol"];
  if (c === 2) return ["solNube", "Sol y nubes"];
  if (c === 3) return ["nube", "Nublado"];
  if (c <= 48) return ["niebla", "Niebla"];
  if (c <= 67) return ["lluvia", c <= 57 ? "Llovizna" : "Lluvia"];
  if (c <= 77 || c === 85 || c === 86) return ["nieve", "Nieve"];
  if (c <= 82) return ["lluvia", "Chubascos"];
  return ["tormenta", "Tormenta"];
}
/** Previsión de una ciudad un día: { ico, texto, max, min, lluvia } o null. */
function tiempoDe(ciudad, fecha) {
  const c = TIEMPO.ciudades[normCiudad(ciudad)], d = c && c.dias && c.dias[fecha];
  if (!d) return null;
  const [icono, texto] = cielo(d[0]);
  return { ico: icono, texto, max: Math.round(d[1]), min: Math.round(d[2]), lluvia: d[3], cuando: c.cuando };
}
async function traerTiempo() {
  const v = viaje(), ahora = Date.now();
  if (!v || v._vacio || _tiempoEnCurso || navigator.onLine === false) return;
  if (ahora > v._finMs || v._inicioMs - ahora > 16 * 86400e3) return;     // aún no hay previsión, o ya no hace falta
  const ciudades = [...new Set(v.dias.map(d => d.ciudad).concat(v._camas.map(a => a.ciudad)).filter(Boolean))]
    .filter(c => { const t = TIEMPO.ciudades[normCiudad(c)]; return !t || ahora - t.cuando > TIEMPO_CADA; });
  if (!ciudades.length) return;
  _tiempoEnCurso = true;
  const pedir = async u => { const x = await fetch(u); if (!x.ok) throw new Error("Open-Meteo respondió " + x.status); return x.json(); };
  try {
    const con = [];
    for (const c of ciudades) {
      const k = normCiudad(c);
      let xy = COORD_CIUDAD[k] || TIEMPO.sitios[k];
      if (!xy) {
        const g = await pedir("https://geocoding-api.open-meteo.com/v1/search?count=10&language=es&name=" + encodeURIComponent(c));
        // Hay ciudades repetidas por el mundo: vale la que tenga la misma zona horaria
        const s = (g.results || []).find(x => x.timezone === tzDe(v, c));
        if (!s) continue;
        xy = TIEMPO.sitios[k] = [s.latitude, s.longitude];
      }
      con.push([k, xy]);
    }
    if (!con.length) return;
    const j = await pedir("https://api.open-meteo.com/v1/forecast?latitude=" + con.map(x => x[1][0]).join(",") +
      "&longitude=" + con.map(x => x[1][1]).join(",") +
      "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=16");
    [].concat(j).forEach((x, i) => {
      const dias = {}, q = x.daily;
      q.time.forEach((f, n) => {
        if (q.weather_code[n] === null || q.temperature_2m_max[n] === null || q.temperature_2m_min[n] === null) return;
        dias[f] = [q.weather_code[n], q.temperature_2m_max[n], q.temperature_2m_min[n], q.precipitation_probability_max[n]];
      });
      TIEMPO.ciudades[con[i][0]] = { cuando: Date.now(), dias };
    });
    try { localStorage.setItem(CLAVE_TIEMPO, JSON.stringify(TIEMPO)); } catch (e) {}
    if (["ahora", "viaje"].includes(estado.pestana) && $("#hoja").dataset.abierto !== "1") pintar(true);
  } catch (e) { console.warn("Tiempo:", e.message); }
  finally { _tiempoEnCurso = false; }
}
/** El tiempo de un día en una línea: icono, máxima, mínima y lluvia. */
function lineaTiempo(t) {
  if (!t) return "";
  return `<span class="tiempo" title="${esc(t.texto)}">${ico(t.ico, 15)}<b class="num">${t.max}°</b><span class="num">${t.min}°</span>${t.lluvia >= 30 ? `<span class="num">lluvia ${t.lluvia}%</span>` : ""}</span>`;
}
/** Tarjeta con los próximos días, cada uno en la ciudad en la que estaréis. */
function tarjetaTiempo(v, desde) {
  const hoy = hoyDe(v, Date.now());
  const dias = v.dias.filter(d => d.fecha >= desde).map(d => {
    const ciudad = d.fecha === hoy ? ubicacion(v, Date.now()).ciudad : d.ciudad;
    return { d, ciudad, t: tiempoDe(ciudad, d.fecha) };
  }).filter(x => x.t).slice(0, 5);
  if (!dias.length) return "";
  return `<div class="tarjeta clima">
    <div class="clima-fila">${dias.map(({ d, ciudad, t }) => `
      <div class="clima-dia" aria-label="${esc(`${fechaCorta(d.fecha)}, ${ciudad}: ${t.texto}, máxima ${t.max}, mínima ${t.min}, lluvia ${t.lluvia == null ? 0 : t.lluvia} %`)}">
        <span class="d">${d.fecha === hoy ? "Hoy" : esc(diaSem(d.ms, v.casa.tz) + " " + +d.fecha.slice(8))}</span>
        ${ico(t.ico, 24)}
        <b class="num">${t.max}°</b><span class="m num">${t.min}°</span>
        <span class="l num">${t.lluvia == null ? "" : t.lluvia + "%"}</span>
        <span class="c">${esc(ciudad)}</span>
      </div>`).join("")}</div>
    <div class="clima-pie">% de lluvia · <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a> · ${haceCuanto(dias[0].t.cuando)}</div>
  </div>`;
}

/* ============================ 7. FRAGMENTOS REUTILIZABLES ============== */

function elMaps(texto, consulta, clase) {
  if (!consulta) return esc(texto);
  return `<a class="maps ${clase || ""}" href="${esc(mapsUrl(consulta))}" target="_blank" rel="noopener">${esc(texto)}${ico("enlace", 11)}</a>`;
}
function seccion(icono, titulo, sub, extra) {
  return `<div class="seccion"><div class="seccion-ico">${ico(icono, 17)}</div>
    <div style="flex:1;min-width:0"><h2>${esc(titulo)}</h2>${sub ? `<p>${esc(sub)}</p>` : ""}</div>${extra || ""}</div>`;
}

let _mini = [];
function urlMini(blob) { const u = URL.createObjectURL(blob); _mini.push(u); return u; }
function liberarMinis() { _mini.forEach(u => URL.revokeObjectURL(u)); _mini = []; }

/** Una fila de documento: miniatura, nombre, estado y lápiz. Los que están
 *  en Drive y aún no en este móvil salen con una nube en vez de miniatura. */
function filaDoc(d) {
  const id = esc(d.id);
  const paginas = d.remoto ? d.paginas.length : d.imagenes.length;
  let estadoTx = "";
  if (d.remoto) estadoTx = NUBE.bajando.has(d.id) ? "Bajando…" : "Sin bajar a este móvil";
  else if (!d.subido && nubeActiva(viaje())) estadoTx = NUBE.subiendo.has(d.id) ? "Subiendo…" : "Sin subir todavía";
  const mueve = NUBE.bajando.has(d.id) || NUBE.subiendo.has(d.id);
  const abrir = d.remoto ? `data-bajar="${id}"` : `data-ver="${id}"`;
  const mini = d.remoto
    ? `<div class="doc-mini doc-mini-nube" ${abrir}>${ico(mueve ? "refrescar" : "nube", 20, mueve ? 'class="gira"' : "")}</div>`
    : `<img class="doc-mini" ${abrir} alt="" src="${urlMini(d.imagenes[0])}">`;
  const sub = [paginas > 1 ? paginas + " páginas" : null, new Date(d.creado).toLocaleDateString("es-ES")].filter(Boolean).join(" · ");
  return `<div class="doc-fila${d.remoto ? " remoto" : ""}">
    ${mini}
    <div class="doc-nom" ${abrir}>${esc(d.nombre)}
      <div class="doc-sub">${esc(sub)}${estadoTx ? ` · <span class="doc-estado">${ico(mueve ? "refrescar" : "nube", 12, mueve ? 'class="gira"' : "")} ${esc(estadoTx)}</span>` : ""}</div>
    </div>
    <button class="doc-btn" data-renombrar="${id}" aria-label="Cambiar el nombre">${ico("lapiz", 16)}</button>
  </div>`;
}

function bloqueDocs(refId, titulo, textoBoton) {
  const ds = docsDe(refId).filter(d => d.remoto || (d.imagenes && d.imagenes.length));
  return `<div class="docs">
    <div class="docs-tit">${esc(titulo)}</div>
    ${ds.map(filaDoc).join("")}
    <label class="btn suave" style="margin-top:${ds.length ? "10" : "0"}px">
      ${ico("subir", 18)} ${esc(textoBoton)}
      <input type="file" accept="image/*,application/pdf" data-subir="${esc(refId)}" hidden>
    </label>
  </div>`;
}

/* ============================ 8. VISTA: AHORA ========================== */

/** Cabecera grande de «Ahora», con la foto de la ciudad si la hay. */
function heroe(ciudad, dentro) {
  const foto = fotoCiudad(ciudad);
  return `<div class="ahora-hero${foto ? " con-foto" : ""}">${fondoPortada(ciudad)}<div class="hero-txt">${dentro}</div></div>`;
}

/* «Ahora» cambia según el momento:
     antes de salir → cuenta atrás, primer trayecto y el tiempo que os espera
     de viaje       → dónde estáis, el plan de hoy, el hotel y el próximo trayecto
     al volver      → el resumen del viaje
   La tarjeta del trayecto sale entera solo el día antes (y encima del plan
   cuando faltan menos de 6 horas); hasta entonces, basta una línea. */
function vistaAhora() {
  const v = viaje(), ahora = Date.now();
  if (v._vacio) return vistaVacio(v);
  const ev = eventos(v);
  const prox = ev.find(e => e.ms > ahora && !e.blando);
  const actualTrans = v._trans.find(t => ahora >= t.sal && ahora <= t.lle);
  const loc = ubicacion(v, ahora);
  if (ahora > v._finMs || (v._trans.length && !prox && !actualTrans && fechaISO(ahora, v.casa.tz) === v.fin)) return vistaResumen(v);

  const proxT = v._trans.find(t => t.lle > ahora && !t.pendiente);
  const tarjetaT = () => {
    const m = modoDe(proxT);
    return `<div class="tarjeta">${cabeceraTrans(proxT)}${cuerpoTrans(proxT)}
      ${bloqueDocs(proxT.id, m.docs, docsDe(proxT.id).length ? "Añadir otro" : m.subir)}</div>`;
  };

  /* --- Antes de salir --- */
  if (ahora < v._inicioMs) {
    const dias = Math.ceil((v._inicioMs - ahora) / 86400e3);
    return heroe(loc.ciudad, `
      <div class="et">Salís en</div>
      <h3 class="num">${dias} ${dias === 1 ? "día" : "días"}</h3>
      <div class="sub">${esc(v.subtitulo || v.nombre)}</div>
      ${prox ? `<div class="cuenta"><div class="big num">${hora(prox.ms, prox.tz)}</div>
        <div class="lb">${esc(prox.titulo)} · ${diaMes(prox.ms, prox.tz)}</div></div>` : ""}`) +
      tarjetaTiempo(v, v.inicio) + (proxT ? tarjetaT() : "");
  }

  /* --- De viaje --- */
  const hoyISO = fechaISO(ahora, loc.tz);
  const dHoy = v.dias.find(d => d.fecha === hoyISO);
  let h = "";
  if (actualTrans) {
    const m = modoDe(actualTrans);
    h += heroe(actualTrans.hasta.ciudad, `
      <div class="et">Ahora mismo · en ruta</div>
      <h3>${esc(actualTrans.desde.iata || actualTrans.desde.ciudad)} → ${esc(actualTrans.hasta.iata || actualTrans.hasta.ciudad)}</h3>
      <div class="sub">${esc([actualTrans.compania, actualTrans.numero].filter(Boolean).join(" · "))}</div>
      <div class="cuenta"><div class="big num">${durLarga(actualTrans.lle - ahora)}</div>
        <div class="lb">${m.llegar} · llegada ${hora(actualTrans.lle, actualTrans.tzD)} hora local</div></div>`);
  } else {
    /* La cuenta atrás solo aparece si hay algo con hora hoy mismo */
    const pronto = prox && prox.fecha === hoyISO && prox.clase !== "checkin" ? prox : null;
    h += heroe(loc.ciudad, `
      <div class="et num">${dHoy ? `Día ${v.dias.indexOf(dHoy) + 1} de ${v.dias.length}` : "De viaje"}</div>
      <h3>${esc(loc.ciudad)}</h3>
      <div class="sub">${esc(diaSem(ahora, loc.tz))} ${esc(diaMes(ahora, loc.tz))}${lineaTiempo(tiempoDe(loc.ciudad, hoyISO))}</div>
      ${pronto ? `<div class="cuenta"><div class="big num">${durLarga(pronto.ms - ahora)}</div>
        <div class="lb">${esc(pronto.titulo)} · a las ${hora(pronto.ms, pronto.tz)}</div></div>` : ""}`);
  }

  const falta = proxT ? proxT.sal - ahora : Infinity;
  if (falta <= 6 * 3600e3) h += tarjetaT();

  /* El plan de hoy. Lo de antes de un trayecto ya hecho no sale: quedó atrás. */
  const hecho = v._trans.reduce((m, t) => t.lle <= ahora && fechaISO(t.sal, t.tzO) === hoyISO ? Math.max(m, t.sal) : m, -Infinity);
  const evHoy = ev.filter(e => e.fecha === hoyISO && (e.ms > ahora || (e.blando && e.ms > hecho)));
  const comidas = dHoy ? dHoy.comidas.filter(c => c._ms > hecho) : [];
  if (dHoy && (evHoy.length || comidas.length)) {
    const resto = Object.assign({}, dHoy, { comidas, planes: dHoy.planes.filter(p => p._ms > hecho) });
    h += `<div class="dia-cab hoy"><span class="pt"></span><h3>El plan de hoy</h3></div>
      <div class="tarjeta">${lineaDia(resto, evHoy)}${pieDia(v, resto)}</div>`;
  }

  /* «Esta noche» es el hotel que cubre la noche de hoy (fecha local; de
     madrugada, antes de las 5, aún cuenta la noche anterior). Así, el día que
     cambiáis de hotel sale el nuevo aunque todavía no hayáis dejado el viejo. */
  const noche = fechaISO(+hora(ahora, loc.tz).slice(0, 2) < 5 ? ahora - 86400e3 : ahora, loc.tz);
  const camaHoy = v._camas.find(a => a.entrada <= noche && noche < a.salida);
  const minis = [];
  if (camaHoy) minis.push(`<button class="mini" data-tab="camas"><span class="et">Esta noche</span><span class="vl">${esc(camaHoy.nombre)}</span></button>`);
  if (proxT && falta > 24 * 3600e3)
    minis.push(`<button class="mini" data-tab="transportes"><span class="et">Próximo ${esc(modoDe(proxT).nombre.toLowerCase())}</span><span class="vl">${esc(proxT.desde.iata || proxT.desde.ciudad)} → ${esc(proxT.hasta.iata || proxT.hasta.ciudad)}</span>
      <span class="sb num">${esc(diaSem(proxT.sal, proxT.tzO))} ${esc(diaMes(proxT.sal, proxT.tzO))}, ${hora(proxT.sal, proxT.tzO)}</span></button>`);
  if (minis.length) h += `<div class="mini-grid${minis.length === 1 ? " una" : ""}">${minis.join("")}</div>`;
  if (falta > 6 * 3600e3 && falta <= 24 * 3600e3) h += tarjetaT();
  return h + tarjetaTiempo(v, hoyISO);
}

/* ---------- Resumen al volver ----------
   Sale solo en «Ahora» cuando el viaje ha terminado. Los kilómetros son en
   línea recta entre aeropuertos; si falta alguno en la lista, no se inventan. */
const AEROPUERTOS = {
  VGO: [42.23, -8.63], SCQ: [42.9, -8.42], LCG: [43.3, -8.38], OPO: [41.24, -8.68], LIS: [38.77, -9.13], MAD: [40.47, -3.56], BCN: [41.3, 2.08],
  TFN: [28.48, -16.34], TFS: [28.04, -16.57], LPA: [27.93, -15.39], AGP: [36.67, -4.5], PMI: [39.55, 2.74],
  CDG: [49.01, 2.55], LHR: [51.47, -.45], AMS: [52.31, 4.76], FRA: [50.03, 8.57], MUC: [48.35, 11.79], ZRH: [47.46, 8.55], HEL: [60.32, 24.96], KEF: [63.99, -22.61],
  FCO: [41.8, 12.25], MXP: [45.63, 8.72], NAP: [40.88, 14.29], IST: [41.28, 28.75], CAI: [30.12, 31.41],
  DOH: [25.27, 51.61], DXB: [25.25, 55.36], AUH: [24.43, 54.65],
  BKK: [13.69, 100.75], DMK: [13.91, 100.61], CNX: [18.77, 98.96], HKT: [8.11, 98.32], KBV: [8.1, 98.99], USM: [9.55, 100.06], KUL: [2.75, 101.71], SIN: [1.36, 103.99],
  HAN: [21.22, 105.81], SGN: [10.82, 106.65], DAD: [16.04, 108.2], HKG: [22.31, 113.91], PEK: [40.08, 116.58], PVG: [31.14, 121.81], ICN: [37.46, 126.44],
  NRT: [35.76, 140.39], HND: [35.55, 139.78], KIX: [34.43, 135.24], ITM: [34.79, 135.44],
  LIM: [-12.02, -77.11], CUZ: [-13.54, -71.94], EZE: [-34.82, -58.54], AEP: [-34.56, -58.42]
};
function kmEntre(a, b) {
  const g = Math.PI / 180, x = Math.sin((b[0] - a[0]) * g / 2), y = Math.sin((b[1] - a[1]) * g / 2);
  return 12742 * Math.asin(Math.sqrt(x * x + Math.cos(a[0] * g) * Math.cos(b[0] * g) * y * y));
}
function vistaResumen(v) {
  const vuelos = v._trans.filter(t => t.modo === "avion" && !t.pendiente);
  const tramos = vuelos.map(t => { const a = AEROPUERTOS[t.desde.iata], b = AEROPUERTOS[t.hasta.iata]; return a && b ? kmEntre(a, b) : null; });
  const km = vuelos.length && tramos.every(x => x !== null) ? Math.round(tramos.reduce((x, y) => x + y, 0) / 10) * 10 : null;
  const aire = vuelos.reduce((x, t) => x + t.durMs, 0);
  const ciudades = [...new Set(v._camas.map(a => a.ciudad))];
  /* Una noche de paso en vuestro país no cuenta como país visitado */
  const todosPaises = [...new Set(ciudades.map(c => (v.lugares[c] || {}).pais).filter(Boolean))];
  const fuera = todosPaises.filter(p => p !== (v.lugares[v.casa.ciudad] || {}).pais);
  const paises = fuera.length ? fuera : todosPaises;
  const noches = v._camas.reduce((x, a) => x + Math.round((aUTC(a.salida, "UTC") - aUTC(a.entrada, "UTC")) / 86400e3), 0);
  const { gastados, items } = cuentas(v);
  const alli = gastados.reduce((x, g) => x + aEuros(g), 0), antes = items.reduce((x, g) => x + g.precio, 0), total = alli + antes;
  const num = (n, t) => `<div><b class="num">${n}</b><span>${esc(t)}</span></div>`;
  const pl = (n, uno, varios) => n === 1 ? uno : varios;
  const datos = [num(v.dias.length, pl(v.dias.length, "día", "días"))];
  if (paises.length > 1) datos.push(num(paises.length, "países"));
  if (ciudades.length) datos.push(num(ciudades.length, pl(ciudades.length, "ciudad", "ciudades")));
  if (noches) datos.push(num(noches, pl(noches, "noche", "noches")));
  if (vuelos.length) datos.push(num(vuelos.length, pl(vuelos.length, "vuelo", "vuelos")), num(Math.round(aire / 3600e3) + " h", "en el aire"));

  let h = heroe(ciudades[0] || (v.dias[0] || {}).ciudad, `<div class="et">Viaje terminado</div><h3>Bienvenidos a casa</h3>
    <div class="sub">${esc(v.nombre)} · ${esc(fechaCorta(v.inicio))} – ${esc(fechaCorta(v.fin))} ${v.fin.slice(0, 4)}</div>`);
  h += seccion("globo", "El viaje en números", paises.join(" y "));
  h += `<div class="tarjeta resumen">
    ${km ? `<div class="resumen-km"><b class="num">${miles(km)} km</b><span>volando, en línea recta${km >= 20000 ? `: ${(km / 40075).toLocaleString("es-ES", { maximumFractionDigits: 1 })} vueltas al mundo` : ""}</span></div>` : ""}
    <div class="resumen-datos">${datos.join("")}</div>
    ${ciudades.length > 1 ? `<div class="resumen-ruta">${ciudades.map(c => `<span>${esc(c)}</span>`).join(ico("flecha", 13))}</div>` : ""}
  </div>`;
  if (total > 0) {
    const porCat = {};
    gastados.forEach(g => { const c = g.categoria || "Otros"; porCat[c] = (porCat[c] || 0) + aEuros(g); });
    const cats = Object.entries(porCat).sort((a, b) => b[1] - a[1]);
    const mayor = gastados.slice().sort((a, b) => aEuros(b) - aEuros(a))[0];
    h += seccion("cartera", "Lo que ha costado", alli ? "Con lo reservado antes de salir" : "Lo reservado antes de salir; no hay gastos apuntados allí");
    h += `<div class="tarjeta resumen">
      <div class="resumen-km"><b class="num">${eur(r2(total))}</b><span class="num">${eur(r2(total / v.dias.length))} al día</span></div>
      ${alli ? `<div class="resumen-datos dos">${num(eur(r2(antes)), "antes de salir")}${num(eur(r2(alli)), "gastado allí")}</div>` : ""}
      ${cats.length > 1 ? `<div class="resumen-cats"><div class="apilada">${cats.map(([, n], i) => `<i style="width:${(n / alli * 100).toFixed(2)}%;background:var(--serie-${i % 6})"></i>`).join("")}</div>
        <div class="leyenda">${cats.map(([c, n], i) => `<span><i style="background:var(--serie-${i % 6})"></i>${esc(c)} <b class="num">${eur(r2(n))}</b></span>`).join("")}</div></div>` : ""}
      ${mayor ? `<div class="resumen-nota">El gasto más grande allí: <b>${esc(mayor.concepto)}</b>, <span class="num">${eur(r2(aEuros(mayor)))}</span></div>` : ""}
    </div>`;
  }
  return h;
}

function vistaVacio(v) {
  return `<div class="ahora-hero"><div class="et">Viaje nuevo</div><h3>${esc(v.nombre)}</h3>
    <div class="sub">Todavía no hay nada que enseñar.</div></div>
    <div class="tarjeta"><div style="padding:16px 16px 6px" class="nota">Rellena las pestañas <b>📱</b> de la hoja
    (empieza por <b>📱 Viaje</b> y <b>📱 Lugares</b>) y vuelve aquí: se actualiza solo al abrir la app.</div>
    <div style="padding:10px 14px 14px"><a class="btn" href="${esc(hojaUrl(v.hoja))}" target="_blank" rel="noopener">${ico("hoja", 18)} Abrir la hoja</a></div></div>`;
}

/* ============================ 9. VISTA: VIAJE ========================= */

/* ---------- Línea de tiempo del día ----------
   Cada paso enseña solo lo imprescindible: la hora y qué es. Al pulsarlo se
   abre el detalle (cómo llegar, precios, notas) con los botones de Maps y del
   enlace. Un paso sin nada más que contar no se abre. Los abiertos se
   recuerdan para que no se cierren solos al actualizar los datos. */
const ABIERTOS = new Set();

const esWeb = u => /^https?:\/\/\S+$/i.test(String(u || "").trim());

/** Botón «Abrir ↗» para la columna Enlace de 📱 Itinerario. */
function botonEnlace(p) {
  if (!p || !esWeb(p.enlace)) return "";
  const texto = p.tipo === "barco" || p.tipo === "tren" || p.tipo === "bus" ? "Ver horario" : "Abrir enlace";
  return `<a class="lt-enlace" href="${esc(p.enlace.trim())}" target="_blank" rel="noopener">${esc(texto)}${ico("enlace", 12)}</a>`;
}

/** Hora o momento en la columna izquierda del raíl. */
function horaLinea(e) {
  if (!e.blando) return `<span class="lt-h num">${esc(hora(e.ms, e.tz))}</span>`;
  return e.momento ? `<span class="lt-h m">${esc(MOMENTOS[e.momento].lb)}</span>` : `<span class="lt-h"></span>`;
}

const botonMaps = (consulta, texto) => consulta
  ? `<a class="lt-enlace" href="${esc(mapsUrl(consulta))}" target="_blank" rel="noopener">${ico("pin", 13)}${esc(texto || "Abrir en Maps")}</a>` : "";

/** Una nota de la hoja: cada trozo entre « · » (o cada línea), en su renglón. */
function listaNota(nota) {
  const t = String(nota || "").split(/\s+·\s+|\n+/).map(x => x.trim()).filter(Boolean);
  return t.length ? `<ul class="lt-lista">${t.map(x => `<li>${realzarDoc(mayus(x))}</li>`).join("")}</ul>` : "";
}

/** Un paso: la fila que se ve siempre y, si hay algo más, lo que se abre. */
function paso({ clave, clase, hora: hr, icono, titulo, aviso, detalle }) {
  const fila = `${hr}<span class="lt-ico">${ico(icono, 15)}</span>
    <span class="lt-cuerpo"><span class="lt-tit">${esc(titulo)}</span>${aviso ? `<span class="lt-aviso">${aviso}</span>` : ""}</span>`;
  if (!detalle) return `<div class="lt-paso${clase}"><div class="lt-fila">${fila}</div></div>`;
  return `<details class="lt-paso${clase}" data-paso="${esc(clave)}"${ABIERTOS.has(clave) ? " open" : ""}>
    <summary class="lt-fila">${fila}<span class="lt-flecha">${ico("abajo", 16)}</span></summary>
    <div class="lt-det">${detalle}</div>
  </details>`;
}

function pasoLinea(e) {
  const ref = e.ref || {};
  const hotel = e.clase === "checkin" || e.clase === "checkout";
  let aviso = "", detalle = "";
  if (e.clase === "transporte") {
    if (ref.pendiente) aviso = "Sin reservar";
    else if (ref.conexion && ref.conexion.ajustada) aviso = `Conexión de ${dur(ref.conexion.ms)}`;
    const lado = (x, ms, tz) => [hora(ms, tz), x.aeropuerto, x.terminal].filter(Boolean).join(", ");
    detalle = listaNota([e.sub, ref.localizador ? "Localizador " + ref.localizador : null,
      "Salida: " + lado(ref.desde, ref.sal, ref.tzO), "Llegada: " + lado(ref.hasta, ref.lle, ref.tzD)].concat(ref.notas || []).filter(Boolean).join("\n")) +
      `<div class="lt-botones"><button class="lt-enlace" data-tab="transportes">${ico("ruta", 13)}Ver en Transportes</button></div>`;
  } else {
    const botones = botonMaps(hotel ? ref.maps || (ref.nombre + ", " + ref.ciudad) : ref.maps) + (e.clase === "plan" ? botonEnlace(ref) : "");
    detalle = listaNota(e.sub) + (botones ? `<div class="lt-botones">${botones}</div>` : "");
  }
  return paso({ clave: [e.fecha, e.clase, e.titulo].join("|"), clase: e.clase === "transporte" ? " mover" : hotel ? " hotel" : "",
    hora: horaLinea(e), icono: ICO_TIPO[e.tipo] || "pin", titulo: e.titulo, aviso, detalle });
}

/** Una comida del día: un sitio, o varias opciones para elegir. */
function pasoComida(c, sitios, d) {
  const primero = sitios[0], varios = sitios.length > 1;
  const e = { ms: primero._ms, blando: primero._blando, tz: d.tz,
              momento: !primero.hora && MOMENTOS[primero.momento] ? primero.momento : null };
  const detalle = sitios.map(s => {
    const b = botonMaps(s.maps, varios ? s.texto : "") + botonEnlace(s);
    const dentro = (varios && !s.maps ? `<div class="lt-lead">${esc(s.texto)}</div>` : "") + (b ? `<div class="lt-botones">${b}</div>` : "") + listaNota(s.nota);
    return varios ? `<div class="lt-opcion">${dentro}</div>` : listaNota(s.nota) + (b ? `<div class="lt-botones">${b}</div>` : "");
  }).join("");
  return paso({ clave: [d.fecha, c.k].join("|"), clase: " lt-comer", hora: horaLinea(e), icono: c.ico,
    titulo: varios ? `${c.lb} · ${sitios.length} opciones` : `${c.lb} · ${primero.texto}`, detalle });
}

/** Todo el día en un solo raíl: planes, trayectos, hoteles y comidas. */
function lineaDia(d, evDia) {
  /* La entrada al hotel va al final del día: la hora de la hoja es «desde
     cuándo se puede», no cuándo llegáis, y en medio de los planes confunde. */
  const finDia = aUTC(d.fecha + "T23:59", d.tz);
  const pasos = evDia.map(e => e.clase === "checkin"
    ? { ms: finDia, orden: 1e9, html: pasoLinea(Object.assign({}, e, {
        blando: true, momento: null, titulo: "Dormís en " + e.ref.nombre,
        sub: [e.ref.horaEntrada ? "Entrada desde las " + e.ref.horaEntrada : null, e.ref.habitacion].filter(Boolean).join(" · ") })) }
    : { ms: e.ms, orden: e.orden || 0, html: pasoLinea(e) });
  COMIDAS.forEach(c => {
    const sitios = d.comidas.filter(x => x.tipo === c.k).sort((a, b) => a._i - b._i);
    if (sitios.length) pasos.push({ ms: sitios[0]._ms, orden: sitios[0]._i, html: pasoComida(c, sitios, d) });
  });
  pasos.sort((a, b) => a.ms - b.ms || a.orden - b.orden);
  return `<div class="lt">${pasos.map(p => p.html).join("")}</div>`;
}

/* ---------- Ruta del día en Google Maps ----------
   Sale del hotel donde habéis dormido, pasa por cada plan y cada comida que
   tenga «Buscar en Maps» (en el orden del día) y acaba en el hotel de esa
   noche. Cada parada va con su ciudad (la de la fila o, si está vacía, la del
   día), así que un día de cambio de ciudad tiene una ruta por ciudad y nunca
   una que cruce el país en coche. Los hoteles entran en la ruta de su ciudad.
   Las islas (Buscar en Maps con «isla», «island», «koh»…) no entran: se llega
   en barco y Maps no sabe calcularlo. Las comidas con varias opciones tampoco:
   todavía no sabéis cuál. Un tramo sin ningún plan no tiene ruta. Google
   admite 9 paradas intermedias por enlace; si hay más, salen varios botones. */
const esIsla = q => /\b(isla|islas|islote|island|islands|isle|koh|ko|pulau)\b/i.test(sitioMaps(q).q);

/** Devuelve [{ ciudad, puntos: [...] }], una entrada por ciudad con ruta. */
function rutaDia(v, d) {
  const sitioCama = a => a.maps || (a.nombre + ", " + a.ciudad);
  const igual = (a, b) => normCiudad(a) === normCiudad(b);
  const despierta = v._camas.find(a => a.entrada < d.fecha && d.fecha <= a.salida);
  const duerme = v._camas.find(a => a.entrada <= d.fecha && d.fecha < a.salida);
  const filas = d.planes.concat(d.comidas.filter(c =>
    d.comidas.filter(x => x.tipo === c.tipo).length === 1)).sort((a, b) => a._ms - b._ms || a._i - b._i);

  /* Paradas seguidas de la misma ciudad forman un tramo */
  const tramos = [];
  filas.filter(p => p.maps && !esIsla(p.maps)).forEach(p => {
    const ciudad = p.ciudad || d.ciudad || "";
    const ult = tramos[tramos.length - 1];
    if (ult && igual(ult.ciudad, ciudad)) ult.puntos.push(p.maps);
    else tramos.push({ ciudad, puntos: [p.maps] });
  });
  if (!tramos.length) return [];                     // un día sin planes no tiene ruta

  if (despierta) { const t = tramos.find(x => igual(x.ciudad, despierta.ciudad)); if (t) t.puntos.unshift(sitioCama(despierta)); }
  if (duerme) { const t = tramos.slice().reverse().find(x => igual(x.ciudad, duerme.ciudad)); if (t) t.puntos.push(sitioCama(duerme)); }

  return tramos.map(t => ({
    ciudad: t.ciudad,
    puntos: t.puntos.filter((q, i) => i === 0 || clavePunto(q) !== clavePunto(t.puntos[i - 1]))
  })).filter(t => t.puntos.length >= 2);
}

/** Dos paradas seguidas iguales (mismo ID o mismo texto) cuentan como una. */
const clavePunto = q => { const s = sitioMaps(q); return s.id || s.q.toLowerCase(); };

/* Google solo acepta los ID de las paradas intermedias si los llevan todas;
   si falta alguno, las intermedias van por texto (origen y destino, siempre
   con su ID si lo tienen). */
function urlRuta(puntos) {
  const enc = encodeURIComponent;
  const P = puntos.map(sitioMaps);
  const o = P[0], dst = P[P.length - 1], medio = P.slice(1, -1);
  let u = "https://www.google.com/maps/dir/?api=1&origin=" + enc(o.q) +
    (o.id ? "&origin_place_id=" + enc(o.id) : "") +
    "&destination=" + enc(dst.q) + (dst.id ? "&destination_place_id=" + enc(dst.id) : "");
  if (medio.length) {
    u += "&waypoints=" + medio.map(x => enc(x.q)).join("%7C");
    if (medio.every(x => x.id)) u += "&waypoint_place_ids=" + medio.map(x => enc(x.id)).join("%7C");
  }
  return u;
}

/* ---------- Notas de cada ciudad ----------
   Del Google Doc del itinerario la app solo enseña lo que hay bajo el título
   de una ciudad (BANGKOK, CHIANG MAI…) fuera de los días: sale plegado en el
   primer día que se pasa en ella. Lo de cada día ya está en sus pasos. */
const normCiudad = c => String(c || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
/* --- Texto con aire ---
   Los paréntesis van más suaves y las horas y los precios, resaltados. Lo usan
   el detalle de cada paso y las notas de cada ciudad. */
/** Parte un texto por un signo, sin entrar en los paréntesis ni en «Mr. Kom». */
function partirDoc(t, signo) {
  const out = [];
  let prof = 0, ini = 0;
  for (let i = 0; i < t.length; i++) {
    if (t[i] === "(") prof++;
    else if (t[i] === ")") prof = Math.max(0, prof - 1);
    else if (!prof && signo.includes(t[i]) && /\s/.test(t[i + 1] || "")) {
      if (t[i] === "." && (/\b(mr|mrs|dr|st|rd|aprox)$/i.test(t.slice(ini, i)) || !/^\s+["“«¿¡(]?[A-ZÁÉÍÓÚÑ0-9]/.test(t.slice(i + 1)))) continue;
      out.push(t.slice(ini, i)); ini = i + 1;
    }
  }
  out.push(t.slice(ini));
  return out.map(x => x.trim().replace(/[.,;]$/, "")).filter(Boolean);
}
const mayus = t => t.charAt(0).toUpperCase() + t.slice(1);
/** Paréntesis más suaves; horas y precios resaltados. */
function realzarDoc(t) {
  return esc(t)
    .replace(/\([^()]*\)/g, m => `<span class="doc-par">${m}</span>`)
    .replace(/\b\d{1,2}:\d{2}(?:\s?[-–]\s?\d{1,2}:\d{2})?\b|\b\d[\d.,]*(?:\s?[-–]\s?\d[\d.,]*)?\s?(?:THB|RM|฿|€)/g, m => `<b class="num">${m}</b>`);
}
/** Una frase: lo principal en negrita y el resto normal. */
function fraseDoc(t) {
  const [cab, ...resto] = partirDoc(t, ";");
  let corte = -1;
  for (let i = 0; i < cab.length && corte < 0; i++) if (cab[i] === "(" || (/[:,]/.test(cab[i]) && !/\d/.test(cab[i + 1] || ""))) corte = i;
  if (corte < 0 && cab.length <= 58) corte = cab.length;
  const titulo = corte > 0 && corte <= 58 ? cab.slice(0, corte) : "";
  return `<div>${titulo ? `<span class="doc-lead">${realzarDoc(titulo)}</span>` : ""}${realzarDoc(cab.slice(titulo.length))}</div>` +
    resto.map(r => `<div class="doc-mas">${realzarDoc(mayus(r))}</div>`).join("");
}
/** Las notas de una ciudad: una ficha por línea, y los «Mercados:» de título. */
function notasDoc(lineas) {
  return lineas.map(l => /^[^.]{1,40}:$/.test(l) ? `<h4>${esc(l.slice(0, -1))}</h4>`
    : (([a, ...b]) => `<div class="doc-nota">${fraseDoc(a)}${b.map(x => `<div class="doc-mas">${realzarDoc(x)}</div>`).join("")}</div>`)(partirDoc(l, "."))).join("");
}

function bloqueDocumento(v, d) {
  const doc = v.documento;
  if (!doc) return "";
  const primeroCiudad = v.dias.find(y => normCiudad(y.ciudad) === normCiudad(d.ciudad)) === d;
  const notas = primeroCiudad ? (doc.notas || []).filter(x => normCiudad(x.ciudad) === normCiudad(d.ciudad)) : [];
  let h = "";
  notas.forEach(x => {
    const t = x.texto.filter(l => !/^a tener en cuenta:?$/i.test(l));
    if (!t.length) return;
    h += `<details class="doc-dia"><summary>${ico("info", 15)}<span>A tener en cuenta en ${esc(x.ciudad)}</span></summary>
      <div class="doc-txt">${notasDoc(t)}</div></details>`;
  });
  return h;
}

/** Pie de cada día: la ruta en Google Maps. */
function pieDia(v, d) {
  const ruta = botonesRuta(v, d);
  return ruta ? `<div class="lt-ruta">${ruta}</div>` : "";
}

function botonesRuta(v, d) {
  const rutas = rutaDia(v, d);
  if (!rutas.length) return "";
  const variasCiudades = rutas.length > 1;
  return rutas.map(r => {
    const pts = r.puntos, partes = [];
    for (let i = 0; i < pts.length - 1; i += 10) partes.push(pts.slice(i, i + 11));
    const nombre = variasCiudades ? `Ruta · ${esc(r.ciudad)}` : "Ruta del día";
    return partes.map((t, i) => `
    <a class="lt-ruta-btn" href="${esc(urlRuta(t))}" target="_blank" rel="noopener">${ico("ruta", 16)}
      ${partes.length > 1 ? `${nombre} · parte ${i + 1} de ${partes.length}` : `${nombre} <span class="lt-ruta-n num">${pts.length}</span>`}</a>`).join("");
  }).join("");
}

/* ---------- Fotos de portada ----------
   Fotos reales de Unsplash, con su licencia gratuita: se pueden usar sin
   pagar y sin poner el nombre del autor. Se enlazan desde Unsplash (no viven
   en el repositorio) a 960 px. El service worker las guarda la primera vez,
   así que después también salen sin conexión. Si una no carga, la portada
   vuelve al dibujo. La ciudad decide la foto, como el dibujo. */
const FOTO_CIUDAD = [
  [/bangkok/i, "photo-1736128023093-9a2d76b20cf2"],
  [/chiang/i, "photo-1725107223095-93176a2bb4ef"],
  [/khao lak/i, "photo-1691222691453-b32eba6f451e"],
  [/phuket|kata/i, "photo-1551418843-01c6b62e864d"],
  [/kuala|lumpur/i, "photo-1757476622253-c79874b198ac"],
  [/vigo/i, "photo-1627834822528-c35fd087e254"],
  [/doha/i, "photo-1669300884869-e6e11c67c031"],
  [/tokio|tokyo/i, "photo-1547448526-5e9d57fa28f7"],
  [/kioto|kyoto/i, "photo-1772183095320-7a591ec6b9bd"],
  [/osaka/i, "photo-1584505489290-96eb4e406d08"],
  [/tenerife|teide|canarias/i, "photo-1635178082660-c8ab2b003543"]
];
const fotoCiudad = c => { for (const [re, id] of FOTO_CIUDAD) if (re.test(c || "")) return "https://images.unsplash.com/" + id + "?w=960&q=70&auto=format"; return null; };
function fondoPortada(ciudad) {
  const url = fotoCiudad(ciudad);
  if (!url) return "";
  return `<img class="portada-foto" src="${esc(url)}" alt="" loading="lazy" decoding="async"
      onerror="this.closest('.con-foto').classList.remove('con-foto');this.remove()">`;
}

/* ---------- Dibujos de portada ----------
   Uno por tipo de sitio, con los colores de la paleta del viaje, así encajan
   en las cuatro paletas y en modo noche. La ciudad decide el dibujo. */
const DIBUJO_CIUDAD = [
  [/bangkok|ayutthaya|sukhothai/i, "templo"],
  [/chiang|pai\b|doi/i, "montana"],
  [/phuket|khao lak|krabi|phi phi|samui|lanta|kata|playa|tenerife|canarias/i, "playa"],
  [/kuala|lumpur|singapur|hong kong/i, "torres"],
  [/tokio|kioto|osaka|nara|jap/i, "torii"]
];
function dibujoCiudad(ciudad, soloVuelo) {
  let t = "brujula";
  if (soloVuelo) t = "avion";
  else for (const [re, k] of DIBUJO_CIUDAD) if (re.test(ciudad || "")) { t = k; break; }
  const A = "var(--acento)", B = "var(--acento-2)", L = "var(--acento-luz)", T = "var(--tarjeta)";
  const sol = `<circle cx="96" cy="22" r="11" fill="${B}" opacity=".9"/>`;
  const suelo = `<path d="M0 74c22-6 40-6 60-2s40 6 60 0v16H0Z" fill="${L}"/>`;
  const D = {
    templo: `${sol}${suelo}<path d="M60 6c3 8 5 14 5 22H55c0-8 2-14 5-22Z" fill="${B}"/><path d="M48 28h24l3 8H45Z" fill="${A}"/>
      <path d="M40 36h40l5 10H35Z" fill="${A}" opacity=".85"/><rect x="38" y="46" width="44" height="26" rx="2" fill="${T}" stroke="${A}" stroke-width="2"/>
      <path d="M55 72V58a5 5 0 0 1 10 0v14Z" fill="${B}"/><path d="M14 72V56l8-6 8 6v16Z" fill="${A}" opacity=".45"/><path d="M90 72V58l7-5 7 5v14Z" fill="${A}" opacity=".45"/>`,
    montana: `${sol}<path d="M0 74 30 30l18 22 22-34 50 56Z" fill="${A}" opacity=".85"/><path d="M62 30l8-12 8 12-8-2Z" fill="${T}"/>
      <path d="M0 80 24 52l20 20 26-18 50 26v8H0Z" fill="${A}" opacity=".45"/><path d="M84 74V62l6-5 6 5v12Z" fill="${B}"/>`,
    playa: `${sol}<path d="M0 60c20-6 40 6 60 0s40-6 60 0v28H0Z" fill="${A}" opacity=".55"/><path d="M0 72c20-4 40 4 60 0s40-4 60 0v16H0Z" fill="${L}"/>
      <path d="M34 72c2-18 6-32 14-40" stroke="${B}" stroke-width="4" fill="none" stroke-linecap="round"/>
      <path d="M48 32c-10-6-20-4-26 4 8-2 16-1 26-4ZM48 32c2-10 10-16 20-14-8 2-14 7-20 14ZM48 32c10-4 20 0 24 8-8-4-16-5-24-8ZM48 32c-6 6-8 14-6 22 2-8 3-14 6-22Z" fill="${A}"/>`,
    torres: `${sol}${suelo}<path d="M44 74V24l4-10 4 10v50ZM68 74V24l4-10 4 10v50Z" fill="${A}"/><path d="M52 40h16v4H52Z" fill="${B}"/>
      <path d="M46 30h4M46 40h4M46 50h4M46 60h4M70 30h4M70 40h4M70 50h4M70 60h4" stroke="${T}" stroke-width="1.6"/><path d="M14 74V46h14v28ZM92 74V52h12v22Z" fill="${A}" opacity=".4"/>`,
    torii: `${sol}${suelo}<path d="M28 22c20 4 44 4 64 0l-2 8c-20 3-40 3-60 0Z" fill="${B}"/><path d="M34 36h52v5H34Z" fill="${B}"/>
      <path d="M40 30h6v44h-6ZM74 30h6v44h-6Z" fill="${B}"/>`,
    avion: `<path d="M8 66c30-4 70-24 104-52" stroke="${L}" stroke-width="3" stroke-dasharray="5 6" fill="none" stroke-linecap="round"/>
      <g transform="translate(78 30) rotate(-32)"><path d="M-22 0c0-3 3-4 6-4h32c5 0 8 2 8 4s-3 4-8 4h-32c-3 0-6-1-6-4Z" fill="${A}"/>
      <path d="M-2-4 6-20h6L8-4ZM-2 4 6 20h6L8 4ZM-18-3l-4-9h5l5 9ZM-18 3l-4 9h5l5-9Z" fill="${A}" opacity=".8"/></g>`,
    brujula: `${suelo}<circle cx="60" cy="40" r="24" fill="${T}" stroke="${A}" stroke-width="3"/><path d="M60 20l6 20-6 20-6-20Z" fill="${B}"/><circle cx="60" cy="40" r="3" fill="${A}"/>`
  };
  return `<svg viewBox="0 0 120 88" width="120" height="88">${D[t]}</svg>`;
}

function vistaViaje() {
  const v = viaje(), ahora = Date.now();
  if (v._vacio) return vistaVacio(v);
  const ev = eventos(v);
  const tzRef = v.casa.tz;
  const hoyISO = hoyDe(v, ahora);
  const dias = v.dias;

  let h = seccion("calendario", "Itinerario",
    `${diaMes(v._inicioMs, tzRef)} — ${diaMes(v._finMs, tzRef)} · ${dias.length} días`);

  /* Chips de ciudad */
  const ciudades = ["Todas"].concat([...new Set(dias.map(d => d.ciudad).filter(Boolean))]);
  if (ciudades.length > 2) {
    h += `<div class="chips">${ciudades.map(c =>
      `<button class="chip" data-ciudad="${esc(c)}" aria-pressed="${FILTRO_CIUDAD === c}">${esc(c)}</button>`).join("")}</div>`;
  }

  const visibles = FILTRO_CIUDAD === "Todas" ? dias : dias.filter(d => d.ciudad === FILTRO_CIUDAD);

  /* Tira de días: se queda pegada arriba y lleva a cualquier día */
  if (visibles.length > 2) {
    h += `<div class="tira" id="tira">${visibles.map((d, i) =>
      `<button class="tira-dia${d.fecha === hoyISO ? " hoy" : ""}${i && visibles[i - 1].ciudad !== d.ciudad ? " otra" : ""}" data-dia="${d.fecha}" aria-label="${esc(fechaCorta(d.fecha) + ", " + (d.ciudad || ""))}">
        <span>${esc(diaSem(d.ms, tzRef))}</span><b class="num">${+d.fecha.slice(8)}</b></button>`).join("")}</div>`;
  }

  visibles.forEach(d => {
    const evDia = ev.filter(e => e.fecha === d.fecha);
    const esHoy = d.fecha === hoyISO;
    const n = dias.indexOf(d) + 1;
    const vuela = v._trans.some(t => t.modo === "avion" && fechaISO(t.sal, t.tzO) === d.fecha);
    h += `<div class="tarjeta dia${esHoy ? " hoy" : ""}" id="dia-${d.fecha}">
      <div class="portada${fotoCiudad(d.ciudad) ? " con-foto" : ""}">
        ${fondoPortada(d.ciudad)}
        <div class="portada-txt">
          <div class="portada-n num">Día ${n} <span>de ${dias.length}</span>${esHoy ? `<b>hoy</b>` : ""}</div>
          <h3>${esc(diaSem(d.ms, tzRef))} ${esc(diaMes(d.ms, tzRef))}</h3>
          <div class="portada-ct">${esc(d.ciudad || "")}${vuela ? ` · ${ico("avion", 13)} día de vuelo` : ""}${lineaTiempo(d.fecha >= hoyISO ? tiempoDe(d.ciudad, d.fecha) : null)}</div>
        </div>
        <div class="portada-dib" aria-hidden="true">${dibujoCiudad(d.ciudad, vuela && !d.planes.length)}</div>
      </div>
      ${bloqueDocumento(v, d)}
      ${(evDia.length || d.comidas.length) ? lineaDia(d, evDia) : `<div class="vacio">Día libre</div>`}
      ${pieDia(v, d)}
    </div>`;
  });

  if (v._ideas.length) {
    h += `<div class="dia-cab"><span class="pt"></span><h3>Ideas sin fecha</h3></div>
      <div class="tarjeta">${v._ideas.map(i => `
        <div class="evento">
          <div class="evento-ico">${ico(ICO_TIPO[i.tipo] || "bombilla", 17)}</div>
          <div class="evento-cuerpo"><div class="evento-tit">${elMaps(i.texto, i.maps)}</div>
          ${i.nota ? `<div class="evento-sub">${esc(i.nota)}</div>` : ""}${botonEnlace(i)}</div>
        </div>`).join("")}</div>`;
  }
  return h;
}

/* ============================ 10. VISTA: TRANSPORTES =================== */

function cabeceraTrans(t) {
  return `<div class="vuelo-cab">
    ${ico(ICO_TIPO[t.modo] || "avion", 19)}
    <span class="rt">${esc(t.desde.ciudad)} → ${esc(t.hasta.ciudad)}</span>
    <span class="nm">${t.pendiente ? "Sin reservar" : esc(t.numero || modoDe(t).nombre)}</span>
  </div>`;
}

function cuerpoTrans(t) {
  const m = modoDe(t);
  const term = x => x.terminal ? `<br>${esc(x.terminal)}` : "";
  const cod = x => esc(x.iata || x.ciudad.slice(0, 3).toUpperCase());
  let h = `<div class="tramo">
    <div class="tramo-lado">
      <div class="iata num">${cod(t.desde)}</div>
      <div class="hora num">${hora(t.sal, t.tzO)}</div>
      <div class="meta">${esc(diaSem(t.sal, t.tzO))} ${esc(diaMes(t.sal, t.tzO))}${term(t.desde)}</div>
    </div>
    <div class="tramo-medio">
      <div class="dur num">${dur(t.durMs)}</div>
      <div class="ln"></div>
      <div class="meta" style="font-size:10.5px;color:var(--tinta-3)">${esc(t.compania || "—")}</div>
    </div>
    <div class="tramo-lado der">
      <div class="iata num">${cod(t.hasta)}</div>
      <div class="hora num">${hora(t.lle, t.tzD)}</div>
      <div class="meta">${esc(diaSem(t.lle, t.tzD))} ${esc(diaMes(t.lle, t.tzD))}${term(t.hasta)}</div>
    </div>
  </div>`;

  h += `<div class="datos">
    <div><div class="et">Localizador</div><div class="vl num">${esc(t.localizador || "—")}</div></div>
    <div><div class="et">${m.num}</div><div class="vl num">${esc(t.numero || "—")}</div></div>
    <div><div class="et">${m.veh}</div><div class="vl" style="font-size:12.5px">${esc(t.avion || "—")}</div></div>
  </div>`;

  if (t.pendiente) {
    h += `<div class="aviso" style="margin-top:12px">${ico("alerta", 16)}<div><b>Sin reservar.</b> Las horas que ves son un hueco, no un ${m.nombre.toLowerCase()} real.</div></div>`;
  }
  (t.notas || []).forEach(n => {
    h += `<div class="aviso neutro" style="margin-top:12px">${ico("info", 16)}<div>${esc(n)}</div></div>`;
  });
  if (!t.esEnlace) {
    h += `<div style="padding:0 14px 14px">
      <a class="btn suave" href="${esc(rutaUrl((t.desde.aeropuerto || t.desde.ciudad) + ", " + t.desde.ciudad))}" target="_blank" rel="noopener">
        ${ico("pin", 17)} Cómo llegar a ${esc(t.desde.iata || t.desde.aeropuerto || t.desde.ciudad)}</a>
    </div>`;
  } else {
    h += `<div style="height:4px"></div>`;
  }
  return h;
}

function vistaTransportes() {
  const v = viaje(), ahora = Date.now();
  const modos = [...new Set(v._trans.map(t => t.modo))];
  let h = seccion("ruta", "Transportes", `${v._trans.length} ${v._trans.length === 1 ? "trayecto" : "trayectos"}`);
  if (!v._trans.length) return h + `<div class="tarjeta"><div class="vacio">No hay trayectos en la pestaña 📱 Transportes.</div></div>`;

  if (modos.length > 1) {
    h += `<div class="chips">${["todos"].concat(modos).map(m =>
      `<button class="chip" data-modo="${m}" aria-pressed="${FILTRO_MODO === m}">${m === "todos" ? "Todos" : (MODO[m] || MODO.avion).plural}</button>`).join("")}</div>`;
  }
  const lista = v._trans.filter(t => FILTRO_MODO === "todos" || t.modo === FILTRO_MODO || !modos.includes(FILTRO_MODO));

  lista.forEach(t => {
    const pasado = t.lle < ahora;
    const m = modoDe(t);
    h += `<div class="tarjeta" style="${pasado ? "opacity:.55" : ""}">
      ${cabeceraTrans(t)}${cuerpoTrans(t)}
      ${t.pendiente ? "" : bloqueDocs(t.id, m.docs, docsDe(t.id).length ? "Añadir otro" : m.subir)}
    </div>`;
    if (t.conexion && (FILTRO_MODO === "todos" || lista.includes(t.conexion.siguiente))) {
      const c = t.conexion;
      h += `<div class="conexion${c.ajustada ? " ajustada" : ""}">
        ${ico(c.ajustada ? "alerta" : "reloj", 17)}
        <span>Conexión en ${esc(c.ciudad)}: <b>${dur(c.ms)}</b>${c.cambiaTerminal ? " · cambias de terminal" : ""}${c.ajustada ? " — vas justo" : ""}</span>
      </div>`;
    }
  });
  return h;
}

/* ============================ 11. VISTA: HOTELES ====================== */

function vistaCamas() {
  const v = viaje();
  const noches = v._camas.reduce((s, a) => s + (a.noches || 0), 0);
  let h = seccion("casa", "Hoteles", `${v._camas.length} estancias · ${noches} noches`);

  v._nochesSinCama.forEach(n => {
    h += `<div class="aviso" style="margin:0 0 12px">${ico("alerta", 16)}<div><b>Noche del ${esc(fechaCorta(n.fecha))} sin alojamiento</b> · ${esc(n.ciudad)}</div></div>`;
  });
  if (!v._camas.length) return h + `<div class="tarjeta"><div class="vacio">No hay alojamientos en la pestaña 📱 Alojamientos.</div></div>`;

  v._camas.forEach(a => {
    const pago = a.pagado === false ? `<span class="eti ambar">Sin pagar</span>`
      : a.pagado === "parte" ? `<span class="eti ambar">Pagado en parte</span>` : "";
    h += `<div class="tarjeta">
      <div class="cama-cab${fotoCiudad(a.ciudad) ? " con-foto" : ""}">
        ${fondoPortada(a.ciudad)}
        <span class="eti" style="background:rgba(255,255,255,.22);color:inherit">${esc(a.zona || a.ciudad)}</span>
        <h3>${esc(a.nombre)}</h3>
        <div class="hb">${esc(a.habitacion || "")}</div>
      </div>
      <div class="inout">
        <div><div class="et">Entrada</div><div class="vl num">${diaSem(a.inMs, a.tz)} ${diaMes(a.inMs, a.tz)}</div><div class="hr num">desde las ${esc(a.horaEntrada || "15:00")}</div></div>
        <div><div class="et">Salida</div><div class="vl num">${diaSem(a.outMs, a.tz)} ${diaMes(a.outMs, a.tz)}</div><div class="hr num">antes de las ${esc(a.horaSalida || "12:00")}</div></div>
      </div>
      <div class="datos">
        <div><div class="et">Noches</div><div class="vl num">${a.noches}</div></div>
        <div><div class="et">Total</div><div class="vl num">${a.puntos && !a.precio ? miles(a.puntos) + " pts" : eur(a.precio)}</div></div>
        <div><div class="et">${a.localizador ? "Localizador" : "Reserva"}</div><div class="vl" style="font-size:12.5px">${esc(a.localizador || a.plataforma || "—")}</div></div>
      </div>
      <div style="padding:12px 14px 0;display:flex;flex-wrap:wrap;gap:6px">
        ${pago}
        ${(a.servicios || []).map(s => `<span class="eti">${esc(s)}</span>`).join("")}
        ${a.puntos && a.precio ? `<span class="eti verde">+ ${miles(a.puntos)} puntos</span>` : ""}
        ${a.precioNoche ? `<span class="eti borde">${eur(a.precioNoche)} / noche</span>` : ""}
        ${a.localizador && a.plataforma ? `<span class="eti borde">${esc(a.plataforma)}</span>` : ""}
      </div>
      ${(a.notas || []).map(n => `<div class="aviso" style="margin-top:12px">${ico("info", 16)}<div>${esc(n)}</div></div>`).join("")}
      <div style="padding:12px 14px 14px">
        <a class="btn suave" href="${esc(rutaUrl(a.maps || a.nombre + ", " + a.ciudad))}" target="_blank" rel="noopener">
          ${ico("pin", 17)} Cómo llegar</a>
      </div>
    </div>`;
  });
  return h;
}

/* ============================ 12. VISTA: DINERO ======================= */

function tipoDe(cod) {
  const v = viaje();
  if (cod === "EUR") return 1;
  const k = v.id + "::" + cod;
  if (estado.tipos[k] !== undefined) return estado.tipos[k];
  const m = (v.monedas || []).find(x => x.codigo === cod);
  return (m && m.porEuro) || 1;
}
const aEuros = g => (g.eur !== null && g.eur !== undefined && g.eur !== "") ? Number(g.eur)
  : g.moneda === "EUR" ? g.importe : g.importe / (tipoDe(g.moneda) || 1);

/** Gastos compartidos: lo que dice la hoja + lo que este móvil aún no ha subido. */
function gastosVista(v) {
  const m = new Map((v.gastosViaje || []).map(g => [g.id, Object.assign({}, g)]));
  estado.cola.filter(o => o.hoja === v.hoja).forEach(o => {
    if (o.tipo === "gasto") m.set(o.gasto.id, Object.assign({}, o.gasto, { pendiente: true }));
    else if (o.tipo === "borrar") m.delete(o.id);
  });
  return [...m.values()].sort((a, b) => (b.fecha || "").localeCompare(a.fecha || "") || (b.creado || 0) - (a.creado || 0));
}

function lineaSync() {
  const pend = estado.cola.length;
  if (SYNC.estado === "cargando" || SYNC.enviando) return `${ico("refrescar", 13, 'class="gira"')} Sincronizando…`;
  if (pend) return `${ico("nube", 13)} ${pend} ${pend === 1 ? "cambio" : "cambios"} sin subir · se suben al tener conexión`;
  if (SYNC.estado === "error") return `${ico("nubeNo", 13)} No se pudo sincronizar`;
  return `${ico("nubeOk", 13)} Compartido con la hoja · ${haceCuanto(DATOS.recibido)}`;
}

/** Lo gastado durante el viaje y lo reservado antes (Precios, hoteles y lo
 *  apuntado con fecha anterior al primer día). Lo usan Dinero y el resumen. */
function cuentas(v) {
  const todos = gastosVista(v);
  const esReserva = g => !!g.fecha && g.fecha < v.inicio;
  const gastados = todos.filter(g => !esReserva(g)), reservas = todos.filter(esReserva);
  const items = v.gastos.filter(g => g.precio !== null && g.precio !== undefined).map(g => Object.assign({}, g));
  v._camas.forEach(a => {
    if (a.precio === null && !a.puntos) return;
    items.push({ categoria: "Alojamiento", fecha: a.entrada, detalle: a.nombre, precio: a.precio || 0,
      pagado: a.pagado !== false && a.pagado !== "parte", nota: [a.pagado === "parte" ? "pagado en parte" : null, a.puntos ? miles(a.puntos) + " puntos" : null].filter(Boolean).join(" · ") || null });
  });
  reservas.forEach(g => {
    items.push({ categoria: g.categoria || "Otros", fecha: g.fecha, detalle: g.concepto, precio: r2(aEuros(g)), pagado: true,
      nota: [g.moneda !== "EUR" ? miles(g.importe) + " " + g.moneda : null, "apuntado en la app"].filter(Boolean).join(" · "),
      gastoId: g.id, pendiente: !!g.pendiente });
  });
  return { gastados, reservas, items };
}

function vistaDinero() {
  const v = viaje();
  let h = "";

  /* --- Gastos apuntados en la app (compartidos) ---
     Lo apuntado con fecha ANTERIOR al primer día del viaje es una reserva
     hecha desde casa (un vuelo, una excursión…): va a Presupuesto, con lo de
     la pestaña Precios. Lo apuntado desde el primer día es gasto del viaje. */
  const { gastados: lista, reservas, items } = cuentas(v);
  const total = lista.reduce((s, g) => s + aEuros(g), 0);
  const desde = fechaCorta(v.inicio);
  const porCat = {};
  lista.forEach(g => { porCat[g.categoria || "Otros"] = (porCat[g.categoria || "Otros"] || 0) + aEuros(g); });
  const cats = Object.entries(porCat).sort((a, b) => b[1] - a[1]);

  h += `<div class="total-hero gastado">
    <div class="et">Gastado en el viaje</div>
    <div class="vl num">${eur(r2(total))}</div>
    <div class="sb">${lista.length ? `${lista.length} ${lista.length === 1 ? "gasto" : "gastos"} desde el ${esc(desde)}` : `Cuenta desde el ${esc(desde)}`}${reservas.length ? " · lo de antes está en Presupuesto" : ""}</div>
    <button class="btn apuntar" data-nuevo-gasto>${ico("mas", 18)} Apuntar un gasto</button>
    <div class="sync-linea" id="syncLinea">${lineaSync()}</div>
  </div>`;

  if (cats.length > 1 && total > 0) {
    h += `<div class="tarjeta" style="padding:14px">
      <div class="apilada">${cats.map(([c, n], i) => `<i style="width:${(n / total * 100).toFixed(2)}%;background:var(--serie-${i % 6})"></i>`).join("")}</div>
      <div class="leyenda">${cats.map(([c, n], i) => `<span><i style="background:var(--serie-${i % 6})"></i>${esc(c)} <b class="num">${eur(r2(n))}</b></span>`).join("")}</div>
    </div>`;
  }

  if (lista.length) {
    let fechaPrev = null;
    h += `<div class="tarjeta">`;
    lista.forEach(g => {
      if (g.fecha !== fechaPrev) {
        fechaPrev = g.fecha;
        const del = lista.filter(x => x.fecha === g.fecha).reduce((s, x) => s + aEuros(x), 0);
        h += `<div class="gasto-dia"><span>${g.fecha ? esc(diaSem(aUTC(g.fecha + "T12:00", "UTC"), "UTC") + " " + fechaCorta(g.fecha)) : "Sin fecha"}</span><b class="num">${eur(r2(del))}</b></div>`;
      }
      h += `<button class="gasto-fila" data-editar-gasto="${esc(g.id)}">
        <span class="gasto-ico">${ico(ICO_CAT[g.categoria] || "cartera", 16)}</span>
        <span class="tx"><span class="n">${esc(g.concepto)}</span>
          <span class="d">${esc(g.categoria || "Otros")}${g.moneda !== "EUR" ? " · " + miles(g.importe) + " " + esc(g.moneda) : ""}</span></span>
        ${g.pendiente ? `<span class="subiendo" title="Pendiente de subir">${ico("nube", 14)}</span>` : ""}
        <span class="pr num">${eur(r2(aEuros(g)))}</span>
      </button>`;
    });
    h += `</div>`;
  } else {
    h += `<div class="tarjeta"><div class="vacio">Aún no hay gastos del viaje.<br><span style="font-size:12.5px">Lo que apuntéis lo veréis los dos y queda en la pestaña 📱 Gastos viaje. Si es de antes del ${esc(desde)}, sale en Presupuesto.</span></div></div>`;
  }

  /* --- Conversor --- */
  if (v.monedas && v.monedas.length) {
    h += seccion("globo", "Conversor", "Funciona sin conexión");
    h += `<div class="tarjeta"><div class="conv">
      <div class="conv-fila">
        <input type="number" inputmode="decimal" id="convEur" placeholder="0" value="${esc(CONV.eur)}">
        <div class="conv-mon">EUR</div>
      </div>`;
    v.monedas.forEach(m => {
      const t = tipoDe(m.codigo);
      h += `<div class="conv-fila">
        <input type="number" inputmode="decimal" data-conv="${esc(m.codigo)}" placeholder="0" value="${esc(CONV.eur === "" ? "" : (Number(CONV.eur) * t).toFixed(2))}">
        <div class="conv-mon">${esc(m.codigo)}</div>
      </div>
      <div class="conv-tipo">1 € = <b class="num">${t}</b> ${esc(m.codigo)} · <button data-tipo="${esc(m.codigo)}" style="color:var(--acento);font-weight:700">cambiar</button></div>`;
    });
    h += `</div></div>`;
  }

  /* --- Presupuesto: lo reservado antes de salir --- */
  if (items.length) {
    const totalP = items.reduce((s, g) => s + g.precio, 0);
    const pend = items.filter(g => !g.pagado).reduce((s, g) => s + g.precio, 0);
    const porC = {};
    items.forEach(g => (porC[g.categoria] = porC[g.categoria] || []).push(g));
    const grupos = Object.entries(porC)
      .map(([c, it]) => ({ c, it, suma: it.reduce((s, x) => s + x.precio, 0) }))
      .sort((a, b) => b.suma - a.suma);

    h += seccion("ticket", "Presupuesto", `Lo reservado antes de salir · Precios, hoteles y lo apuntado antes del ${desde}`);
    h += `<div class="tarjeta resumen-p">
      <div><div class="et">Reservado</div><div class="vl num">${eur(r2(totalP))}</div></div>
      <div><div class="et">${pend ? "Por pagar" : "Estado"}</div><div class="vl num" style="color:${pend ? "var(--ambar)" : "var(--verde)"}">${pend ? eur(r2(pend)) : "Todo pagado"}</div></div>
      <div><div class="et">Viaje entero</div><div class="vl num">${eur(r2(totalP + total))}</div></div>
    </div>`;
    grupos.forEach(({ c, it, suma }) => {
      const abierto = ABIERTO_CAT === c;
      h += `<div class="tarjeta acor" data-abierto="${abierto ? 1 : 0}">
        <button style="width:100%;text-align:left;padding:13px 14px" data-cat="${esc(c)}">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
            <span style="font-weight:700;font-size:14.5px">${esc(c)}</span>
            <span style="display:flex;align-items:center;gap:8px">
              ${it.some(x => !x.pagado) ? `<span class="eti ambar">pendiente</span>` : ""}
              <b class="num" style="font-size:14.5px;color:var(--acento)">${eur(r2(suma))}</b>
              <span class="acor-flecha">${ico("abajo", 16)}</span></span>
          </div>
          <div class="barra"><i style="width:${totalP ? (suma / totalP * 100).toFixed(1) : 0}%"></i></div>
        </button>
        <div class="acor-cuerpo"><div>
          ${it.map(g => {
            const etiq = g.gastoId ? `button class="gasto-fila" data-editar-gasto="${esc(g.gastoId)}"` : `div class="gasto-fila estatica"`;
            return `<${etiq}>
            <span class="tx"><span class="n">${esc(g.detalle)}</span>
              <span class="d">${[g.fecha ? esc(fechaCorta(g.fecha)) : null, g.nota ? esc(g.nota) : null, g.pagado ? null : "pendiente"].filter(Boolean).join(" · ")}</span></span>
            ${g.pendiente ? `<span class="subiendo" title="Pendiente de subir">${ico("nube", 14)}</span>` : ""}
            <span class="pr num" style="color:${g.pagado ? "var(--tinta)" : "var(--ambar)"}">${eur(g.precio)}</span>
          </${g.gastoId ? "button" : "div"}>`;
          }).join("")}
        </div></div>
      </div>`;
    });
  }
  return h;
}

/* ============================ 13. VISTA: MÁS ========================== */

function vistaMas() {
  const v = viaje();
  let h = "";

  /* --- Documentos generales (antes de la mochila: se miran más) --- */
  const compartidos = nubeActiva(v);
  h += seccion("doc", "Documentos del viaje", compartidos
    ? "Seguro, visados, reservas… los veis en los dos móviles"
    : "Seguro, visados, reservas… guardados en este móvil");
  h += `<div class="tarjeta">
    ${NUBE.error ? `<div class="aviso" style="margin:12px 14px 0">${ico("alerta", 16)}<div>${esc(NUBE.error)}. Se reintenta solo al actualizar.</div></div>` : ""}
    ${bloqueDocs("general", compartidos ? "En los dos móviles" : "Guardados en este móvil", "Subir un documento")}</div>`;

  /* --- Mochila --- */
  if (v.mochila.length) {
    const total = v.mochila.reduce((s, g) => s + g.items.length, 0);
    const hechos = v.mochila.reduce((s, g) => s + g.items.filter(i => estado.check[v.id + "::" + g.categoria + "::" + i]).length, 0);
    h += seccion("rejilla", "Mochila", `${hechos} de ${total} metidos · de tu pestaña Mochila`);
    h += `<div class="barra" style="margin:0 2px 14px"><i style="width:${total ? (hechos / total * 100).toFixed(1) : 0}%;background:var(--verde)"></i></div>`;
    v.mochila.forEach(g => {
      const n = g.items.filter(i => estado.check[v.id + "::" + g.categoria + "::" + i]).length;
      h += `<div class="tarjeta">
        <div class="grupo-cab"><span class="nm">${esc(g.categoria)}</span><span class="ct num">${n}/${g.items.length}</span></div>
        ${g.items.map(i => {
          const k = v.id + "::" + g.categoria + "::" + i, on = !!estado.check[k];
          return `<button class="check-fila" data-check="${esc(k)}" aria-pressed="${on}">
            <span style="color:${on ? "var(--verde)" : "var(--borde)"};display:flex">${ico(on ? "hecho" : "circulo", 22)}</span>
            <span class="tx">${esc(i)}</span></button>`;
        }).join("")}
      </div>`;
    });
  }

  /* --- Emergencia --- */
  if (v.emergencia && v.emergencia.length) {
    h += seccion("telefono", "Si algo va mal", "Lo que necesitas rápido y sin red");
    h += `<div class="tarjeta">${v.emergencia.map(e => `
      <div class="evento">
        <div class="evento-ico">${ico("telefono", 16)}</div>
        <div class="evento-cuerpo">
          <div class="evento-tit">${esc(e.titulo)}</div>
          <div class="evento-sub">${e.tel ? `<a href="tel:${esc(e.tel)}" class="maps">${esc(e.valor || e.tel)}</a>` : (e.valor ? esc(e.valor) : `<span style="color:var(--ambar)">Sin rellenar en la hoja</span>`)}</div>
        </div>
      </div>`).join("")}</div>`;
  }

  /* --- La hoja y la sincronización --- */
  const avisos = (v.avisos || []).concat(v._avisosApp || []);
  const errores = DATOS.errores || [];
  h += seccion("hoja", "Datos del viaje", "Salen de tu hoja de Drive");
  h += `<div class="tarjeta">
    <a class="check-fila" href="${esc(hojaUrl(v.hoja))}" target="_blank" rel="noopener">
      <span class="ajuste-ico">${ico("hoja", 20)}</span>
      <span class="tx"><b>Abrir la hoja</b><br><span class="sub">${esc(v.hojaNombre || v.nombre)} · edita y la app se actualiza sola</span></span>
      <span style="color:var(--tinta-3);display:flex">${ico("enlace", 16)}</span>
    </a>
    <button class="check-fila" data-sincronizar aria-pressed="false">
      <span class="ajuste-ico">${ico("refrescar", 20, SYNC.estado === "cargando" ? 'class="gira"' : "")}</span>
      <span class="tx"><b>Actualizar ahora</b><br><span class="sub" id="syncAjuste">${esc(textoSync())}</span></span>
    </button>
    ${avisos.length || errores.length ? `<div class="revisar">
      <div class="revisar-tit">${ico("alerta", 15)} Cosas a revisar en la hoja</div>
      <ul>${avisos.map(a => `<li>${esc(a)}</li>`).join("")}${errores.map(e => `<li>Una hoja no se pudo leer: ${esc(e.error)}</li>`).join("")}</ul>
    </div>` : ""}
  </div>`;

  /* --- Ajustes --- */
  const noche = estado.tema === "noche";
  h += seccion("sol", "Ajustes", "");
  h += `<div class="tarjeta">
    <button class="check-fila" data-invitar aria-pressed="false">
      <span class="ajuste-ico">${ico("compartir", 20)}</span>
      <span class="tx"><b>Conectar otro móvil</b><br><span class="sub">Manda un enlace y se configura solo</span></span>
    </button>
    <button class="check-fila" data-anadir-viaje aria-pressed="false">
      <span class="ajuste-ico">${ico("mas", 20)}</span>
      <span class="tx"><b>Añadir un viaje</b><br><span class="sub">Pega el enlace de su hoja de Drive</span></span>
    </button>
    <button class="check-fila" data-cambiar-viaje aria-pressed="false">
      <span class="ajuste-ico">${ico("cambiar", 20)}</span>
      <span class="tx"><b>Cambiar de viaje</b></span>
    </button>
    <button class="check-fila" data-modo-noche aria-pressed="false">
      <span class="ajuste-ico">${ico(noche ? "luna" : "sol", 20)}</span>
      <span class="tx"><b>${noche ? "Modo noche" : "Modo día"}</b><br><span class="sub">${noche ? "Pulsa para volver al modo día" : "Alto contraste para el sol · pulsa para modo noche"}</span></span>
    </button>
    <button class="check-fila" data-conexion aria-pressed="false">
      <span class="ajuste-ico">${ico("llave", 20)}</span>
      <span class="tx"><b>Conexión con el script</b><br><span class="sub">${esc(estado.conexion ? recortarUrl(estado.conexion.url) : "Sin configurar")}</span></span>
    </button>
    <div class="check-fila" style="display:block">
      <div class="nota">Documentos guardados en este móvil: <b class="num">${DOCS.length}</b>${NUBE.pendientes ? ` · <b class="num">${NUBE.pendientes}</b> sin subir` : ""}.
      Se quedan aquí aunque cierres la app o te quedes sin datos${compartidos ? ", y una copia en tu Drive (carpeta «Documentos app») para el otro móvil" : ""}.</div>
    </div>
  </div>`;
  return h;
}

function textoSync() {
  if (SYNC.estado === "cargando") return "Sincronizando…";
  if (SYNC.estado === "error") return "No se pudo: " + (SYNC.error || "error") + " · enseñando la última copia";
  if (SYNC.estado === "offline") return "Sin conexión · enseñando la copia de " + haceCuanto(DATOS.recibido);
  return "Última actualización: " + haceCuanto(DATOS.recibido);
}
const recortarUrl = u => { const m = /\/s\/([^/]+)\//.exec(u || ""); return m ? "Script …" + m[1].slice(-8) : (u || ""); };

/* ============================ 14. PANTALLA DE CONEXIÓN ================ */

function vistaConectar(mensaje) {
  return `<div class="conectar">
    <div class="conectar-logo">🧭</div>
    <h2>Conecta tus hojas de viaje</h2>
    <p>La app lee tus viajes de Drive a través de tu script. Lo más fácil es abrir el <b>enlace de conexión</b>
       desde el otro móvil (Más › Conectar otro móvil). Si no, pega aquí los datos del script.</p>
    ${mensaje ? `<div class="aviso" style="margin:0 0 14px">${ico("alerta", 16)}<div>${esc(mensaje)}</div></div>` : ""}
    <div class="campo"><label>Dirección del script (acaba en /exec)</label>
      <input id="cUrl" type="url" inputmode="url" autocomplete="off" placeholder="https://script.google.com/macros/s/…/exec" value="${esc(estado.conexion ? estado.conexion.url : "")}"></div>
    <div class="campo"><label>Clave</label>
      <input id="cClave" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="La CLAVE de Codigo.gs" value="${esc(estado.conexion ? estado.conexion.clave : "")}"></div>
    <button class="btn" data-conectar>${ico("nubeOk", 18)} Conectar</button>
  </div>`;
}

function vistaCargando() {
  return `<div class="conectar"><div class="conectar-logo gira-lento">🧭</div>
    <h2>Trayendo tus viajes…</h2><p>La primera vez tarda unos segundos: el script abre tus hojas de Drive.</p></div>`;
}

async function conectar(url, clave) {
  url = (url || "").trim(); clave = (clave || "").trim();
  if (!/^https:\/\/script\.google(usercontent)?\.com\/.+/.test(url)) {
    pintar(false, "La dirección tiene que ser la del script: https://script.google.com/macros/s/…/exec");
    return;
  }
  estado.conexion = { url, clave };
  guardarEstado();
  pintar();
  await sincronizar();
  if (SYNC.estado !== "ok") { pintar(false, SYNC.error || "No se pudo conectar"); return; }
}

/* ============================ 15. VISOR ============================== */

let _urls = [];
let _wakeLock = null;

function liberarUrls() { _urls.forEach(u => URL.revokeObjectURL(u)); _urls = []; }

async function abrirVisor(id) {
  const d = DOCS.find(x => x.id === id);
  if (!d) return;
  const lienzo = $("#visorLienzo");
  liberarUrls();
  lienzo.innerHTML = d.imagenes.map(b => {
    const u = URL.createObjectURL(b); _urls.push(u);
    return `<img src="${u}" alt="">`;
  }).join("");
  $("#visorNombre").textContent = d.nombre;
  $("#visorBorrar").dataset.doc = id;
  $("#visor").dataset.abierto = "1";
  document.body.style.overflow = "hidden";
  try { if ("wakeLock" in navigator) _wakeLock = await navigator.wakeLock.request("screen"); } catch (e) {}
}
function cerrarVisor() {
  $("#visor").dataset.abierto = "0";
  document.body.style.overflow = "";
  liberarUrls();
  $("#visorLienzo").innerHTML = "";
  if (_wakeLock) { try { _wakeLock.release(); } catch (e) {} _wakeLock = null; }
}

/* ============================ 16. HOJAS MODALES ====================== */

function abrirHoja(html) {
  $("#hojaContenido").innerHTML = html;
  $("#hoja").dataset.abierto = "1";
  document.body.style.overflow = "hidden";
}
function cerrarHoja() {
  $("#hoja").dataset.abierto = "0";
  document.body.style.overflow = "";
  $("#hojaContenido").innerHTML = "";
}
const tituloHoja = (t, sub) => `<h3 class="hoja-tit">${esc(t)}</h3>${sub ? `<p class="nota" style="margin:-8px 0 14px">${sub}</p>` : ""}`;

let _toastT = null;
function toast(texto) {
  let t = $("#toast");
  if (!t) { t = document.createElement("div"); t.id = "toast"; t.className = "toast"; document.body.appendChild(t); }
  t.textContent = texto;
  t.dataset.visible = "1";
  clearTimeout(_toastT);
  _toastT = setTimeout(() => t.dataset.visible = "0", 3200);
}

function hojaGasto(id) {
  const v = viaje();
  const g = id ? gastosVista(v).find(x => x.id === id) : null;
  const monedas = ["EUR"].concat((v.monedas || []).map(m => m.codigo));
  const loc = ubicacion(v, Date.now());
  const monedaLocal = (v.lugares[loc.ciudad] && v.lugares[loc.ciudad].moneda) || "EUR";
  const hoy = fechaISO(Date.now(), loc.tz);
  const moneda = g ? g.moneda : (monedas.includes(monedaLocal) ? monedaLocal : "EUR");

  abrirHoja(`
    ${tituloHoja(g ? "Editar gasto" : "Apuntar un gasto")}
    <div class="campo"><label>Concepto</label><input id="gConcepto" placeholder="Cena en el mercado" value="${esc(g ? g.concepto : "")}"></div>
    <div class="fila-2">
      <div class="campo"><label>Importe</label><input id="gImporte" type="number" inputmode="decimal" step="any" placeholder="0" value="${g ? esc(g.importe) : ""}"></div>
      <div class="campo"><label>Moneda</label><select id="gMoneda">${monedas.map(m => `<option ${m === moneda ? "selected" : ""}>${m}</option>`).join("")}</select></div>
    </div>
    <div class="fila-2">
      <div class="campo"><label>Categoría</label><select id="gCat">
        ${CATEGORIAS.concat(g && !CATEGORIAS.includes(g.categoria) ? [g.categoria] : []).map(c => `<option ${g && g.categoria === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
      </select></div>
      <div class="campo"><label>Día</label><input id="gFecha" type="date" value="${esc(g ? g.fecha || hoy : hoy)}"></div>
    </div>
    <div class="nota" id="gEquiv" style="margin:-4px 0 12px;min-height:18px"></div>
    <button class="btn" id="gGuardar">${g ? "Guardar cambios" : "Guardar gasto"}</button>
    ${g ? `<button class="btn peligro" id="gBorrar" style="margin-top:6px">${ico("papelera", 16)} Borrar este gasto</button>` : ""}
    <button class="btn peligro" data-cerrar-hoja style="margin-top:2px;color:var(--tinta-3)">Cancelar</button>`);

  const equiv = () => {
    const imp = parseFloat($("#gImporte").value), mon = $("#gMoneda").value;
    $("#gEquiv").textContent = isFinite(imp) && mon !== "EUR" ? `≈ ${eur(r2(imp / tipoDe(mon)))} con 1 € = ${tipoDe(mon)} ${mon}` : "";
  };
  $("#gImporte").addEventListener("input", equiv);
  $("#gMoneda").addEventListener("change", equiv);
  equiv();
  if (!g) setTimeout(() => { const c = $("#gConcepto"); if (c) c.focus(); }, 250);

  $("#gGuardar").onclick = () => {
    const imp = parseFloat($("#gImporte").value);
    if (!isFinite(imp) || imp <= 0) { $("#gImporte").focus(); return; }
    const mon = $("#gMoneda").value;
    const nuevo = {
      id: g ? g.id : nuevoId("g"),
      concepto: $("#gConcepto").value.trim() || "Gasto",
      importe: imp, moneda: mon, eur: r2(mon === "EUR" ? imp : imp / tipoDe(mon)),
      categoria: $("#gCat").value, fecha: $("#gFecha").value || hoy,
      quien: "",
      creado: g ? (g.creado || Date.now()) : Date.now()
    };
    estado.cola.push({ opId: nuevoId("o"), tipo: "gasto", hoja: v.hoja, gasto: nuevo });
    guardarEstado(); cerrarHoja(); pintar(true); empujar();
  };
  if (g) $("#gBorrar").onclick = () => {
    // Si nunca llegó a subirse, basta con quitarlo de la cola
    const enCola = estado.cola.filter(o => o.tipo === "gasto" && o.gasto.id === g.id);
    const enHoja = (v.gastosViaje || []).some(x => x.id === g.id);
    estado.cola = estado.cola.filter(o => !(o.tipo === "gasto" && o.gasto.id === g.id));
    if (enHoja || !enCola.length) estado.cola.push({ opId: nuevoId("o"), tipo: "borrar", hoja: v.hoja, id: g.id });
    guardarEstado(); cerrarHoja(); pintar(true); empujar();
  };
}

function hojaTipo(cod) {
  const v = viaje();
  const m = v.monedas.find(x => x.codigo === cod) || { nombre: cod };
  abrirHoja(`
    ${tituloHoja("Tipo de cambio", `¿Cuántos ${esc(m.nombre || cod)} te dan por un euro? Esto cambia solo en este móvil; para los dos, cámbialo en 📱 Lugares.`)}
    <div class="campo"><label>1 EUR = ? ${esc(cod)}</label>
      <input id="tValor" type="number" inputmode="decimal" step="any" value="${tipoDe(cod)}"></div>
    <button class="btn" id="tGuardar">Guardar</button>
    ${estado.tipos[v.id + "::" + cod] !== undefined ? `<button class="btn peligro" id="tQuitar" style="margin-top:4px">Volver al de la hoja (${m.porEuro || "—"})</button>` : ""}
    <button class="btn peligro" data-cerrar-hoja style="margin-top:4px;color:var(--tinta-3)">Cancelar</button>`);
  $("#tGuardar").onclick = () => {
    const n = parseFloat($("#tValor").value);
    if (isFinite(n) && n > 0) { estado.tipos[viaje().id + "::" + cod] = n; guardarEstado(); }
    cerrarHoja(); pintar(true);
  };
  const q = $("#tQuitar");
  if (q) q.onclick = () => { delete estado.tipos[v.id + "::" + cod]; guardarEstado(); cerrarHoja(); pintar(true); };
}

function hojaViajes() {
  const ahora = Date.now();
  abrirHoja(`
    ${tituloHoja("Tus viajes")}
    ${VIAJES.map(v => `
      <button class="check-fila" data-elegir-viaje="${esc(v.id)}" aria-pressed="false">
        <span style="font-size:26px;width:34px;text-align:center">${v.emoji || "🧭"}</span>
        <span class="tx"><b>${esc(v.nombre)}</b><br>
          <span class="sub">${esc(fechaCorta(v.inicio))} – ${esc(fechaCorta(v.fin))} ${v.inicio.slice(0, 4)}${v._finMs < ahora ? " · pasado" : ""}</span></span>
        ${v.id === (viaje() || {}).id ? `<span style="color:var(--verde);display:flex">${ico("hecho", 20)}</span>` : ""}
      </button>`).join("")}
    <button class="btn suave" data-anadir-viaje style="margin-top:12px">${ico("mas", 18)} Añadir un viaje</button>
    <button class="btn peligro" data-cerrar-hoja style="margin-top:4px;color:var(--tinta-3)">Cerrar</button>`);
}

function enlaceInvitacion() {
  const c = estado.conexion;
  return location.origin + location.pathname + "#conectar=" + b64(JSON.stringify({ u: c.url, k: c.clave }));
}

async function invitar() {
  if (!estado.conexion) return;
  const url = enlaceInvitacion();
  abrirHoja(`
    ${tituloHoja("Conectar otro móvil", "Manda este enlace (por WhatsApp, por ejemplo) y ábrelo en el otro móvil con Chrome. Queda conectado a las mismas hojas y veréis los mismos gastos.")}
    <div class="enlace-caja num" id="enlaceInv">${esc(url)}</div>
    ${navigator.share ? `<button class="btn" id="invCompartir">${ico("compartir", 18)} Compartir enlace</button>` : ""}
    <button class="btn suave" id="invCopiar" style="margin-top:8px">Copiar enlace</button>
    <p class="nota" style="margin-top:12px">Ojo: quien tenga este enlace puede ver tus viajes y apuntar gastos. Mándalo solo a quien viaje contigo.</p>
    <button class="btn peligro" data-cerrar-hoja style="margin-top:4px;color:var(--tinta-3)">Cerrar</button>`);
  const comp = $("#invCompartir");
  if (comp) comp.onclick = () => navigator.share({ title: "Mis viajes", text: "Nuestros viajes, con los gastos compartidos:", url }).catch(() => {});
  $("#invCopiar").onclick = async () => {
    try { await navigator.clipboard.writeText(url); toast("Enlace copiado"); }
    catch (e) { const r = document.createRange(); r.selectNodeContents($("#enlaceInv")); getSelection().removeAllRanges(); getSelection().addRange(r); toast("Selecciónalo y cópialo"); }
  };
}

function hojaAnadirViaje() {
  abrirHoja(`
    ${tituloHoja("Añadir un viaje", "Haz una copia de la hoja de otro viaje en Drive (Archivo › Hacer una copia), cambia lo de dentro y pega aquí su enlace. Si la hoja no tiene pestañas 📱, el script se las crea vacías.")}
    <div class="campo"><label>Enlace de la hoja</label>
      <input id="aUrl" type="url" inputmode="url" autocomplete="off" placeholder="https://docs.google.com/spreadsheets/d/…"></div>
    <div class="nota" id="aMsg" style="min-height:18px;margin:-4px 0 10px"></div>
    <button class="btn" id="aOk">${ico("mas", 18)} Añadir</button>
    <button class="btn peligro" data-cerrar-hoja style="margin-top:4px;color:var(--tinta-3)">Cancelar</button>`);
  $("#aOk").onclick = async () => {
    const url = $("#aUrl").value.trim();
    if (!/docs\.google\.com\/spreadsheets\/d\//.test(url)) { $("#aMsg").textContent = "Tiene que ser el enlace de una hoja de cálculo de Google."; return; }
    $("#aOk").disabled = true; $("#aMsg").textContent = "Preparando la hoja…";
    try {
      const r = await llamar("POST", { accion: "registrar", url });
      cerrarHoja();
      toast(r.preparada ? `«${r.nombre}» añadida. Rellena sus pestañas 📱` : `«${r.nombre}» añadida`);
      estado.viajeActivo = null;
      await sincronizar();
      const nuevo = VIAJES.find(x => x.hoja === r.id);
      if (nuevo) cambiarViaje(nuevo.id);
    } catch (e) {
      $("#aOk").disabled = false; $("#aMsg").textContent = "No se pudo: " + e.message;
    }
  };
}

/** Lápiz de un documento (en la lista o en el visor). */
function hojaRenombrar(id) {
  const d = DOCS.find(x => x.id === id) || docsDeTodos().find(x => x.id === id);
  if (!d) return;
  const enNube = nubeActiva(viaje()) && (d.remoto || d.subido);
  abrirHoja(`
    ${tituloHoja("Cambiar el nombre", enNube ? "Lo veréis cambiado en los dos móviles y en la pestaña 📱 Documentos." : "")}
    <div class="campo"><label>Nombre</label>
      <input id="rNombre" maxlength="120" autocomplete="off" value="${esc(d.nombre)}"></div>
    <button class="btn" id="rOk">Guardar</button>
    <button class="btn peligro" data-cerrar-hoja style="margin-top:4px;color:var(--tinta-3)">Cancelar</button>`);
  const inp = $("#rNombre");
  setTimeout(() => { inp.focus(); inp.select(); }, 250);
  const guardar = async () => {
    const nombre = inp.value.replace(/\s+/g, " ").trim().slice(0, 120);
    if (!nombre) { inp.focus(); return; }
    $("#rOk").disabled = true;
    await renombrarDoc(id, nombre);
    cerrarHoja();
    if ($("#visor").dataset.abierto === "1") $("#visorNombre").textContent = nombre;
    else pintar(true);
    pintarSync();
  };
  $("#rOk").onclick = guardar;
  inp.addEventListener("keydown", e => { if (e.key === "Enter") guardar(); });
}
/** Todos los documentos del viaje, de cualquier trayecto (también los remotos). */
function docsDeTodos() {
  const v = viaje();
  const refs = new Set(DOCS.map(d => d.refId).concat(nubeActiva(v) ? v.documentos.map(s => s.ref) : []));
  return [...refs].flatMap(docsDe);
}

function hojaConexion() {
  abrirHoja(`
    ${tituloHoja("Conexión con el script")}
    <div class="campo"><label>Dirección del script</label><input id="xUrl" type="url" value="${esc(estado.conexion ? estado.conexion.url : "")}"></div>
    <div class="campo"><label>Clave</label><input id="xClave" autocapitalize="off" spellcheck="false" value="${esc(estado.conexion ? estado.conexion.clave : "")}"></div>
    <button class="btn" id="xOk">Guardar y actualizar</button>
    <button class="btn peligro" data-cerrar-hoja style="margin-top:4px;color:var(--tinta-3)">Cancelar</button>`);
  $("#xOk").onclick = () => { const u = $("#xUrl").value, k = $("#xClave").value; cerrarHoja(); conectar(u, k); };
}

/* ============================ 17. PINTADO Y EVENTOS ================== */

const TABS = [
  { id: "ahora",       lb: "Ahora",       ico: "rayo",       v: vistaAhora },
  { id: "viaje",       lb: "Viaje",       ico: "calendario", v: vistaViaje },
  { id: "transportes", lb: "Transportes", ico: "ruta",       v: vistaTransportes },
  { id: "camas",       lb: "Hoteles",     ico: "casa",       v: vistaCamas },
  { id: "dinero",      lb: "Dinero",      ico: "cartera",    v: vistaDinero },
  { id: "mas",         lb: "Más",         ico: "rejilla",    v: vistaMas }
];

let FILTRO_CIUDAD = "Todas";
let FILTRO_MODO = "todos";
let ABIERTO_CAT = null;
const CONV = { eur: "" };

function pintarCabecera() {
  const v = viaje(), ahora = Date.now();
  if (!v) {
    $("#cabTitulo").textContent = "Mis viajes";
    $("#cabSub").textContent = "";
    $("#cabEmoji").textContent = "🧭";
    $("#relojes").innerHTML = "";
    $("#progreso").innerHTML = "";
    $("#cabHora").textContent = "";
    return;
  }
  const loc = ubicacion(v, ahora);
  const tzCasa = v.casa.tz;

  $("#cabTitulo").textContent = v.nombre;
  $("#cabSub").textContent = v.subtitulo || "";
  $("#cabEmoji").textContent = v.emoji || "🧭";

  /* Relojes: la ciudad donde estás + España + una zona por cada ciudad en la
     que vas a dormir cuya zona sea distinta a las anteriores. Máximo 4. */
  const usadas = new Set();
  const relojes = [];
  const push = (etiqueta, tz, sub) => {
    if (usadas.has(tz)) return;
    usadas.add(tz);
    relojes.push({ etiqueta, tz, sub });
  };
  push(loc.ciudad, loc.tz, `${diaSem(ahora, loc.tz)} ${diaMes(ahora, loc.tz)}`);
  const difH = (tzOffset(ahora, tzCasa) - tzOffset(ahora, loc.tz)) / 3600e3;
  push("España", tzCasa,
    tzOffset(ahora, tzCasa) === tzOffset(ahora, loc.tz)
      ? `${diaSem(ahora, tzCasa)} ${diaMes(ahora, tzCasa)}`
      : (difH > 0 ? `${diaSem(ahora, tzCasa)} · +${difH}h` : `${diaSem(ahora, tzCasa)} · ${difH}h`));
  (v._camas || []).forEach(a => push(a.ciudad, a.tz, `${diaSem(ahora, a.tz)} ${diaMes(ahora, a.tz)}`));

  pintarProgreso(v, ahora);
  /* Al bajar, los relojes se van con la página y la hora pasa al subtítulo */
  $("#cabHora").textContent = relojes.slice(0, 2).map(x => `${x.etiqueta} ${hora(ahora, x.tz)}`).join(" · ");

  $("#relojes").innerHTML = relojes.slice(0, 4).map(r => `
    <div class="reloj">
      <div class="et">${esc(r.etiqueta)}</div>
      <div class="hr num">${hora(ahora, r.tz)}</div>
      <div class="df">${esc(r.sub)}</div>
    </div>`).join("");
}

/** Línea fina con las ciudades del viaje y un punto en el día de hoy. */
function pintarProgreso(v, ahora) {
  const el = $("#progreso");
  if (!el) return;
  const dias = v.dias || [];
  if (v._vacio || dias.length < 2) { el.innerHTML = ""; return; }
  const tramos = [];
  dias.forEach(d => {
    const ult = tramos[tramos.length - 1];
    if (ult && ult.ciudad === d.ciudad) ult.n++;
    else tramos.push({ ciudad: d.ciudad || "", n: 1 });
  });
  const hoy = hoyDe(v, ahora);
  const i = dias.findIndex(d => d.fecha === hoy);
  let pos, texto;
  if (hoy < dias[0].fecha) {
    const faltan = Math.round((aUTC(dias[0].fecha + "T12:00", v.casa.tz) - aUTC(hoy + "T12:00", v.casa.tz)) / 864e5);
    pos = 0; texto = faltan === 1 ? "Mañana empieza" : `Faltan ${faltan} días`;
  } else if (i < 0) { pos = 100; texto = "Viaje terminado"; }
  else { pos = (i + .5) / dias.length * 100; texto = `Día ${i + 1} de ${dias.length}`; }
  el.innerHTML = `<div class="prog-barra">${tramos.map((t, k) => {
      const ancho = t.n / dias.length * 100;
      return `<span class="prog-tramo${k % 2 ? " b" : ""}" style="width:${ancho}%">${ancho >= 12 ? `<i>${esc(t.ciudad)}</i>` : ""}</span>`;
    }).join("")}<b class="prog-punto" style="left:${Math.min(98, Math.max(2, pos))}%"></b></div>
    <div class="prog-txt num">${esc(texto)}</div>`;
}

/** Icono de la nube de la cabecera + textos de estado. */
function pintarSync() {
  const b = $("#cabSync");
  if (b) {
    const pend = estado.cola.length + NUBE.pendientes;       // cambios + documentos sin subir
    let icono = "nubeOk", clase = "";
    if (!estado.conexion) { icono = "nubeNo"; }
    else if (SYNC.estado === "cargando" || SYNC.enviando || NUBE.subiendo.size || NUBE.bajando.size) { icono = "refrescar"; clase = "gira"; }
    else if (SYNC.estado === "error" || SYNC.estado === "offline") { icono = "nubeNo"; }
    else if (pend) { icono = "nube"; }
    b.innerHTML = ico(icono, 20, clase ? `class="${clase}"` : "") + (pend ? `<span class="punto num">${pend}</span>` : "");
    b.dataset.estado = SYNC.estado;
    b.setAttribute("aria-label", textoSync());
  }
  const l = $("#syncLinea"); if (l) l.innerHTML = lineaSync();
  const a = $("#syncAjuste"); if (a) a.textContent = textoSync();
}

function pintarNav() {
  const hay = !!viaje();
  $("nav.tabs").style.display = hay ? "" : "none";
  $("#tabs").innerHTML = TABS.map(t => `
    <button data-tab="${t.id}" ${estado.pestana === t.id ? 'aria-current="page"' : ""}>
      ${ico(t.ico, 21)}<span class="lb">${t.lb}</span></button>`).join("");
}

function pintar(mantenerScroll, mensaje) {
  liberarMinis();
  const v = viaje();
  document.documentElement.dataset.paleta = (v && v.paleta) || "atlantico";
  document.documentElement.dataset.tema = estado.tema;
  pintarCabecera();
  pintarNav();
  pintarSync();
  const y = window.scrollY;

  if (!estado.conexion || mensaje) {
    $("#vista").innerHTML = vistaConectar(mensaje);
  } else if (!v) {
    $("#vista").innerHTML = SYNC.estado === "error" || SYNC.estado === "offline"
      ? vistaConectar("No se pudieron traer los viajes: " + (SYNC.error || "sin conexión"))
      : (DATOS.recibido && !VIAJES.length
        ? `<div class="conectar"><div class="conectar-logo">🗺️</div><h2>No hay viajes</h2><p>El script funciona, pero no tiene ninguna hoja registrada o todas están ocultas. Ejecuta <b>instalar()</b> en el script o añade una hoja.</p><button class="btn" data-anadir-viaje>${ico("mas", 18)} Añadir un viaje</button></div>`
        : vistaCargando());
  } else {
    const t = TABS.find(x => x.id === estado.pestana) || TABS[0];
    $("#vista").innerHTML = t.v();
  }
  if (mantenerScroll) window.scrollTo(0, y);
  else {
    window.scrollTo(0, 0);
    if (v && estado.conexion && !mensaje && estado.pestana === "viaje") irADia(hoyDe(v, Date.now()));
  }
  _diaPintado = v ? hoyDe(v, Date.now()) : null;
  marcarTira();
}

/* --- Tira de días: ir a un día y marcar el que se está viendo --- */
let _diaPintado = null, _tiraPide = false;
function irADia(fecha, suave) {
  const el = document.getElementById("dia-" + fecha);
  if (el) el.scrollIntoView({ block: "start", behavior: suave && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto" });
}
function marcarTira() {
  _tiraPide = false;
  const tira = $("#tira");
  if (!tira) return;
  const limite = tira.getBoundingClientRect().bottom + 40;
  const dias = $$(".tarjeta.dia");
  let visto = dias[0];
  dias.forEach(d => { if (d.getBoundingClientRect().top <= limite) visto = d; });
  if (window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) visto = dias[dias.length - 1];
  if (!visto) return;
  const b = tira.querySelector(`[data-dia="${visto.id.slice(4)}"]`);
  if (!b || b.getAttribute("aria-current")) return;
  $$("[aria-current]", tira).forEach(x => x.removeAttribute("aria-current"));
  b.setAttribute("aria-current", "date");
  tira.scrollTo({ left: b.offsetLeft - (tira.clientWidth - b.offsetWidth) / 2 });
}
window.addEventListener("scroll", () => {
  document.documentElement.classList.toggle("bajado", window.scrollY > 90);
  if (!_tiraPide) { _tiraPide = true; requestAnimationFrame(marcarTira); }
}, { passive: true });

function cambiarViaje(id) {
  const v = VIAJES.find(x => x.id === id) || VIAJES[0];
  VIAJE_ACTIVO = v;
  estado.viajeActivo = v ? v.id : null;
  FILTRO_CIUDAD = "Todas"; FILTRO_MODO = "todos"; ABIERTO_CAT = null;
  guardarEstado();
  recargarDocs().then(() => { pintar(); docsNube(); traerTiempo(); });
}

/* --- Delegación de eventos --- */
document.addEventListener("click", async ev => {
  const t = ev.target.closest("[data-tab],[data-dia],[data-ver],[data-ciudad],[data-modo],[data-cat],[data-check],[data-modo-noche],[data-cambiar-viaje],[data-elegir-viaje],[data-nuevo-gasto],[data-editar-gasto],[data-tipo],[data-cerrar-hoja],[data-cerrar-visor],[data-borrar-doc],[data-renombrar],[data-renombrar-visor],[data-bajar],[data-sincronizar],[data-invitar],[data-anadir-viaje],[data-conectar],[data-conexion]");
  if (!t) return;
  const d = t.dataset;

  if (d.tab)     { estado.pestana = d.tab; guardarEstado(); cerrarHoja(); pintar(); }
  else if (d.dia) irADia(d.dia, true);
  else if (d.ver) { abrirVisor(d.ver); }
  else if (d.ciudad) { FILTRO_CIUDAD = d.ciudad; pintar(true); }
  else if (d.modo) { FILTRO_MODO = d.modo; pintar(true); }
  else if (d.cat) {
    ABIERTO_CAT = ABIERTO_CAT === d.cat ? null : d.cat;
    $$(".acor").forEach(a => {
      const b = a.querySelector("[data-cat]");
      a.dataset.abierto = (b && b.dataset.cat === ABIERTO_CAT) ? "1" : "0";
    });
  }
  else if (d.check !== undefined) {
    estado.check[d.check] = !estado.check[d.check];
    if (!estado.check[d.check]) delete estado.check[d.check];
    guardarEstado(); pintar(true);
  }
  else if (d.modoNoche !== undefined) { estado.tema = estado.tema === "noche" ? "dia" : "noche"; guardarEstado(); pintar(true); }
  else if (d.cambiarViaje !== undefined) { if (VIAJES.length) hojaViajes(); }
  else if (d.elegirViaje) { cerrarHoja(); cambiarViaje(d.elegirViaje); }
  else if (d.nuevoGasto !== undefined) hojaGasto();
  else if (d.editarGasto) hojaGasto(d.editarGasto);
  else if (d.tipo) hojaTipo(d.tipo);
  else if (d.cerrarHoja !== undefined) cerrarHoja();
  else if (d.cerrarVisor !== undefined) { cerrarVisor(); repintarDocs(); }
  else if (d.borrarDoc !== undefined) {
    const id = $("#visorBorrar").dataset.doc;
    if (!confirmarBorrado(id)) return;
    await borrarDoc(id); cerrarVisor(); pintar(true); pintarSync();
  }
  else if (d.renombrar) hojaRenombrar(d.renombrar);
  else if (d.renombrarVisor !== undefined) hojaRenombrar($("#visorBorrar").dataset.doc);
  else if (d.bajar) {
    if (NUBE.bajando.has(d.bajar)) toast("Bajándolo…");
    else if (navigator.onLine === false) toast("Hace falta conexión para bajarlo");
    else { toast("Bajando el documento…"); docsNube(); }
  }
  else if (d.sincronizar !== undefined) { buscarVersion(); sincronizar().then(() => { if (SYNC.estado === "ok") toast("Actualizado"); }); pintarSync(); }
  else if (d.invitar !== undefined) invitar();
  else if (d.anadirViaje !== undefined) hojaAnadirViaje();
  else if (d.conectar !== undefined) conectar($("#cUrl").value, $("#cClave").value);
  else if (d.conexion !== undefined) hojaConexion();
});

/* Botón de borrar del visor: doble pulsación para no borrar sin querer */
let _borrarArmado = 0;
function confirmarBorrado(id) {
  const b = $("#visorBorrar");
  if (Date.now() - _borrarArmado < 3000) { _borrarArmado = 0; b.classList.remove("armado"); return true; }
  const doc = DOCS.find(x => x.id === id);
  const deLosDos = doc && doc.subido && nubeActiva(viaje());
  _borrarArmado = Date.now(); b.classList.add("armado");
  toast(deLosDos ? "Pulsa otra vez para borrarlo de los dos móviles" : "Pulsa otra vez para borrar");
  setTimeout(() => b.classList.remove("armado"), 3000);
  return false;
}

/* Pasos del día abiertos (el evento toggle no burbujea: se escucha al bajar) */
document.addEventListener("toggle", ev => {
  const k = ev.target.dataset && ev.target.dataset.paso;
  if (k) ABIERTOS[ev.target.open ? "add" : "delete"](k);
}, true);

/* Subida de archivos */
document.addEventListener("change", async ev => {
  const inp = ev.target;
  if (!inp.dataset || inp.dataset.subir === undefined) return;
  const file = inp.files && inp.files[0];
  inp.value = "";
  if (!file) return;
  const etq = inp.closest("label");
  const original = etq ? etq.innerHTML : "";
  if (etq) etq.innerHTML = "Procesando…";
  try {
    await importarArchivo(file, inp.dataset.subir, file.name);
    pintar(true); pintarSync();
    docsNube();                                    // se sube ya si hay red
  } catch (e) {
    if (etq) etq.innerHTML = original;
    toast("No se pudo guardar: " + e.message);
  }
});

/* Conversor en vivo */
document.addEventListener("input", ev => {
  const el = ev.target;
  if (el.id === "convEur") {
    CONV.eur = el.value;
    const n = parseFloat(el.value);
    $$("[data-conv]").forEach(i => {
      i.value = isFinite(n) ? (n * tipoDe(i.dataset.conv)).toFixed(2) : "";
    });
  } else if (el.dataset && el.dataset.conv) {
    const n = parseFloat(el.value), t = tipoDe(el.dataset.conv);
    const e = isFinite(n) ? n / t : NaN;
    CONV.eur = isFinite(e) ? e.toFixed(2) : "";
    const ce = $("#convEur"); if (ce) ce.value = CONV.eur;
    $$("[data-conv]").forEach(i => {
      if (i !== el) i.value = isFinite(e) ? (e * tipoDe(i.dataset.conv)).toFixed(2) : "";
    });
  }
});

/* Reloj vivo */
setInterval(() => { if ($("#visor").dataset.abierto !== "1") pintarCabecera(); }, 20000);

/* Al volver a la app o recuperar la conexión: actualizar */
let _ultimaVuelta = 0, _swReg = null;
/** ¿Hay una versión nueva de la app? Si la hay, se instala y recarga sola. */
function buscarVersion() { if (_swReg) _swReg.update().catch(() => {}); }
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && Date.now() - _ultimaVuelta > 60000) {
    _ultimaVuelta = Date.now(); sincronizar(); buscarVersion(); traerTiempo();
    /* La hora ha pasado: «Ahora» se vuelve a pintar, y si ya es otro día, también «Viaje» */
    const v = viaje(), libre = $("#hoja").dataset.abierto !== "1" && $("#visor").dataset.abierto !== "1";
    if (v && libre) {
      if (_diaPintado !== hoyDe(v, Date.now()) && ["ahora", "viaje"].includes(estado.pestana)) pintar();
      else if (estado.pestana === "ahora") pintar(true);
    }
  }
});
window.addEventListener("online", () => { sincronizar(); traerTiempo(); });
window.addEventListener("offline", () => { SYNC.estado = "offline"; pintarSync(); });

/* ============================ 18. ARRANQUE ========================== */

(async function arrancar() {
  /* Service worker, lo primero de todo: cuando hay versión nueva la app se
     recarga sola una vez. Si se escucha tarde, el aviso ya ha pasado y se
     sigue viendo la versión anterior hasta la próxima vez. */
  if ("serviceWorker" in navigator) {
    const habia = !!navigator.serviceWorker.controller;
    let recargando = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (habia && !recargando && $("#hoja").dataset.abierto !== "1") { recargando = true; location.reload(); }
    });
    navigator.serviceWorker.register("sw.js", { updateViaCache: "none" })
      .then(r => { _swReg = r; }).catch(e => console.warn("SW:", e));
  }

  cargarEstado();
  cargarDatos();

  /* Enlace de invitación: #conectar=… */
  const m = /#conectar=([A-Za-z0-9_-]+)/.exec(location.hash);
  if (m) {
    try {
      const c = JSON.parse(deb64(m[1]));
      if (c.u && c.k) { estado.conexion = { url: c.u, clave: c.k }; guardarEstado(); }
    } catch (e) { console.warn("Enlace de conexión no válido", e); }
    history.replaceState(null, "", location.pathname + location.search);
  }

  montarViajes();
  await recargarDocs();
  pintar();
  _ultimaVuelta = Date.now();
  if (estado.conexion) {
    traerTiempo();                                 // con lo guardado, sin esperar a las hojas
    sincronizar().then(traerTiempo);
  }

  /* Que el navegador no borre los datos guardados si le falta espacio */
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch (e) {}
})();
