/* Bitácora de Vuelo – DJI Air 3S / RC 2
   Todo se guarda en el propio dispositivo (IndexedDB). Sin servidor. */
'use strict';

// ---------- Constantes ----------
const TIPOS_VUELO = ['Lineal', 'Orbital', 'Waypoints', 'Manual / libre', 'Panorámica', 'Hyperlapse', 'MasterShots / QuickShots', 'Inspección', 'Otro'];
const TIPOS_NOVEDAD = ['Técnica / falla', 'Batería', 'Pérdida de señal', 'Interferencia', 'GPS / satélites', 'Clima / viento', 'Obstáculo', 'Fauna / aves', 'Personas / terceros', 'Espacio aéreo', 'Hallazgo en terreno', 'Otra'];
const GRAVEDADES = ['Baja', 'Media', 'Alta'];

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const num = v => (v === '' || v == null || isNaN(+v)) ? null : +v;
const hoy = () => new Date().toISOString().slice(0, 10);
const ahoraHM = () => new Date().toTimeString().slice(0, 5);

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2600);
}

// ---------- Base de datos (IndexedDB) ----------
const DB = {
  _db: null,
  open() {
    if (this._db) return Promise.resolve(this._db);
    return new Promise((res, rej) => {
      const r = indexedDB.open('bitacora-vuelos', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('vuelos', { keyPath: 'id' });
      r.onsuccess = () => { this._db = r.result; res(this._db); };
      r.onerror = () => rej(r.error);
    });
  },
  async tx(mode, fn) {
    const db = await this.open();
    return new Promise((res, rej) => {
      const t = db.transaction('vuelos', mode); const st = t.objectStore('vuelos');
      const out = fn(st);
      t.oncomplete = () => res(out && 'result' in out ? out.result : out);
      t.onerror = () => rej(t.error);
    });
  },
  all() { return this.tx('readonly', s => s.getAll()).then(l => l.sort((a, b) => (b.fecha + b.horaInicio).localeCompare(a.fecha + a.horaInicio))); },
  get(id) { return this.tx('readonly', s => s.get(id)); },
  put(v) { return this.tx('readwrite', s => s.put(v)); },
  del(id) { return this.tx('readwrite', s => s.delete(id)); },
};

// ---------- Ajustes ----------
const Ajustes = {
  get() { return Object.assign({ piloto: '', operador: '', drone: 'DJI Air 3S', control: 'DJI RC 2', matricula: '', whatsapp: '', email: '' }, JSON.parse(localStorage.getItem('ajustes') || '{}')); },
  set(a) { localStorage.setItem('ajustes', JSON.stringify(a)); },
};

// ---------- Cálculos ----------
function minutosVuelo(v) {
  if (!v.horaInicio || !v.horaFin) return null;
  const [h1, m1] = v.horaInicio.split(':').map(Number), [h2, m2] = v.horaFin.split(':').map(Number);
  let d = (h2 * 60 + m2) - (h1 * 60 + m1); if (d < 0) d += 1440; return d;
}
const fmtMin = m => m == null ? '—' : (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`);
const consumo = v => (num(v.batIni) != null && num(v.batFin) != null) ? v.batIni - v.batFin : null;
const fmtFecha = f => f ? f.split('-').reverse().join('/') : '—';
const u = (v, s) => (v === null || v === undefined || v === '') ? '—' : `${v} ${s}`;
function kpInfo(kp) {
  if (kp === null || kp === undefined || kp === '') return { txt: '—', cls: '' };
  kp = +kp;
  if (kp <= 3) return { txt: `KP ${kp} · Seguro`, cls: 'ok' };
  if (kp <= 4) return { txt: `KP ${kp} · Precaución`, cls: 'warn' };
  return { txt: `KP ${kp} · Tormenta – no volar`, cls: 'mal' };
}
function satInfo(s) {
  if (s === null || s === undefined || s === '') return { txt: '—', cls: '' };
  if (s >= 12) return { txt: `${s} · Bueno`, cls: 'ok' };
  if (s >= 8) return { txt: `${s} · Regular`, cls: 'warn' };
  return { txt: `${s} · Débil`, cls: 'mal' };
}
const novAbiertas = v => (v.novedades || []).filter(n => !n.notificado).length;

// ---------- Imágenes ----------
async function comprimir(file, max = 1600, q = 0.82) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { bmp = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); }); }
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', q);
}
async function leerExif(file) {
  try {
    const e = await exifr.parse(file, { gps: true, xmp: true, tiff: true, exif: true });
    if (!e) return {};
    const rel = e.RelativeAltitude ?? e['drone-dji:RelativeAltitude'];
    return {
      lat: e.latitude ?? null, lon: e.longitude ?? null,
      fecha: e.DateTimeOriginal ? new Date(e.DateTimeOriginal).toISOString() : null,
      alt: rel != null ? Math.round(parseFloat(rel) * 10) / 10 : null,
    };
  } catch { return {}; }
}
async function procesarArchivos(files) {
  const out = [];
  for (const f of files) {
    if (!f.type.startsWith('image/')) continue;
    const meta = await leerExif(f);
    out.push({ id: uid(), nombre: f.name, data: await comprimir(f), ...meta });
  }
  return out;
}
function dataURLaFile(d, nombre) {
  const [h, b] = d.split(','); const bin = atob(b); const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new File([arr], nombre.replace(/\.[^.]+$/, '') + '.jpg', { type: h.match(/:(.*?);/)[1] });
}
function verFoto(src) {
  const d = document.createElement('div'); d.className = 'visor'; d.innerHTML = `<img src="${src}">`;
  d.onclick = () => d.remove(); document.body.appendChild(d);
}
function htmlFotos(fotos, editable, grupo) {
  return (fotos || []).map(f => `
    <div class="foto">
      <img src="${f.data}" data-ver alt="${esc(f.nombre)}">
      ${editable ? `<button type="button" class="x no-print" data-quitar="${f.id}" data-grupo="${grupo}" title="Quitar">✕</button>` : ''}
      ${(f.lat != null || f.alt != null) ? `<div class="cap">${f.lat != null ? `📍${f.lat.toFixed(5)}, ${f.lon.toFixed(5)}` : ''}${f.alt != null ? ` · ↑${f.alt} m` : ''}</div>` : ''}
    </div>`).join('');
}
document.addEventListener('click', e => { const i = e.target.closest('[data-ver]'); if (i) verFoto(i.src); });

// ---------- Índice KP (NOAA SWPC) ----------
async function obtenerKP() {
  const urls = [
    'https://services.swpc.noaa.gov/json/planetary_k_index_1m.json',
    'https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json',
  ];
  for (const url of urls) {
    try {
      const r = await fetch(url, { cache: 'no-store' }); if (!r.ok) continue;
      const d = await r.json(); const ult = d[d.length - 1];
      let kp = Array.isArray(ult) ? parseFloat(ult[1]) : parseFloat(ult.estimated_kp ?? ult.kp_index ?? ult.Kp ?? ult.kp);
      if (!isNaN(kp)) return Math.max(0, Math.min(9, Math.round(kp)));
    } catch { /* probar el siguiente */ }
  }
  throw new Error('sin datos');
}

// ---------- Mapas ----------
function crearMapa(el, lat, lon, zoom = 15) {
  const centro = (lat != null && lon != null) ? [lat, lon] : [-24.7829, -65.4232]; // Salta por defecto
  const m = L.map(el).setView(centro, lat != null ? zoom : 11);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(m);
  return m;
}

// ---------- Router ----------
const rutas = {
  '': vistaLista, 'nuevo': () => vistaForm(), 'editar': id => vistaForm(id),
  'vuelo': vistaInforme, 'informe': vistaInformeGeneral, 'ajustes': vistaAjustes, 'importar': vistaImportar,
};
function dibujarRecorrido(mapa, v) {
  if (!v.recorrido || v.recorrido.length < 2) return null;
  const linea = L.polyline(v.recorrido, { color: '#c5221f', weight: 3 }).addTo(mapa);
  L.circleMarker(v.recorrido[v.recorrido.length - 1], { radius: 5, color: '#1e8e3e' }).addTo(mapa).bindPopup('Aterrizaje');
  mapa.fitBounds(linea.getBounds(), { padding: [25, 25], maxZoom: 18 });
  return linea;
}
let salirForm = null;
function router() {
  const [, r = '', id] = location.hash.split('/');
  window.scrollTo(0, 0);
  (rutas[r] || vistaLista)(id ? decodeURIComponent(id) : undefined);
}
window.addEventListener('hashchange', router);

// ---------- Vista: lista ----------
async function vistaLista() {
  const vuelos = await DB.all();
  const totMin = vuelos.reduce((a, v) => a + (minutosVuelo(v) || 0), 0);
  const totDist = vuelos.reduce((a, v) => a + (num(v.distRecorrida) || 0), 0);
  const abiertas = vuelos.reduce((a, v) => a + novAbiertas(v), 0);
  $('#app').innerHTML = `
    <div class="stats">
      <div class="stat"><div class="v">${vuelos.length}</div><div class="l">Vuelos registrados</div></div>
      <div class="stat"><div class="v">${fmtMin(totMin)}</div><div class="l">Tiempo total de vuelo</div></div>
      <div class="stat"><div class="v">${totDist.toFixed(1)} km</div><div class="l">Distancia recorrida</div></div>
      <div class="stat"><div class="v" style="color:${abiertas ? 'var(--mal)' : 'var(--ok)'}">${abiertas}</div><div class="l">Novedades sin notificar</div></div>
    </div>
    ${vuelos.length ? `
    <div class="card"><input id="buscar" placeholder="🔎 Buscar por lugar, tipo, piloto o fecha…"></div>
    <div class="tabla-wrap card" style="padding:0">
      <table>
        <thead><tr><th>N°</th><th>Fecha</th><th>Lugar</th><th>Tipo</th><th>Inicio–Fin</th><th>Duración</th><th>Alt. máx</th><th>Batería</th><th>KP</th><th>Novedades</th></tr></thead>
        <tbody id="filas">${vuelos.map(v => {
          const kp = kpInfo(v.kp); const nab = novAbiertas(v); const nn = (v.novedades || []).length;
          return `<tr class="click" data-id="${v.id}" data-txt="${esc([v.lugar, v.tipo, v.piloto, fmtFecha(v.fecha)].join(' ').toLowerCase())}">
            <td>${v.numero ?? ''}</td><td>${fmtFecha(v.fecha)}</td><td>${esc(v.lugar || '—')}</td><td>${esc(v.tipo || '—')}</td>
            <td>${v.horaInicio || '—'} – ${v.horaFin || '—'}</td><td>${fmtMin(minutosVuelo(v))}</td><td>${u(v.altMax, 'm')}</td>
            <td>${v.batIni ?? '—'}% → ${v.batFin ?? '—'}%</td><td><span class="badge ${kp.cls}">${v.kp ?? '—'}</span></td>
            <td>${nn ? `<span class="badge ${nab ? 'mal' : 'ok'}">${nn}${nab ? ` (${nab} pend.)` : ' ✓'}</span>` : '—'}</td></tr>`;
        }).join('')}</tbody>
      </table>
    </div>` : `<div class="card vacio"><h1>Todavía no hay vuelos</h1><p>Cargá tu primer vuelo con el botón de abajo.</p><div class="acciones" style="justify-content:center"><a class="btn" href="#/importar">⬆️ Importar del RC 2</a><a class="btn sec" href="#/nuevo">+ Cargar a mano</a></div></div>`}`;
  $$('#filas tr').forEach(tr => tr.onclick = () => location.hash = '#/vuelo/' + tr.dataset.id);
  const b = $('#buscar'); if (b) b.oninput = () => { const q = b.value.toLowerCase(); $$('#filas tr').forEach(tr => tr.style.display = tr.dataset.txt.includes(q) ? '' : 'none'); };
}

// ---------- Vista: formulario ----------
async function vistaForm(id) {
  const aj = Ajustes.get();
  let v = id ? await DB.get(id) : null;
  if (id && !v) { location.hash = '#/'; return; }
  if (!v) {
    const todos = await DB.all();
    v = { id: uid(), numero: todos.reduce((m, x) => Math.max(m, x.numero || 0), 0) + 1, fecha: hoy(), horaInicio: ahoraHM(), horaFin: '',
      piloto: aj.piloto, drone: aj.drone, control: aj.control, tipo: 'Lineal', fotos: [], novedades: [], creado: new Date().toISOString() };
  }
  v.fotos ||= []; v.novedades ||= [];

  const campo = (n, l, t = 'number', extra = '') => `<label>${l}<input name="${n}" type="${t}" value="${esc(v[n] ?? '')}" ${extra}></label>`;
  $('#app').innerHTML = `
  <form id="f" autocomplete="off">
    <h1>${id ? 'Editar' : 'Nuevo'} vuelo N° ${v.numero}</h1>

    <div class="card"><h2>📋 Datos generales</h2><div class="grid">
      ${campo('fecha', 'Fecha', 'date', 'required')}
      ${campo('lugar', 'Lugar / nombre de la zona', 'text', 'placeholder="Ej.: Lote 12 – San Lorenzo"')}
      ${campo('piloto', 'Piloto', 'text')}
      ${campo('drone', 'Aeronave', 'text')}
      ${campo('control', 'Control remoto', 'text')}
      <label>Tipo de vuelo<select name="tipo">${TIPOS_VUELO.map(t => `<option ${t === v.tipo ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      ${campo('proposito', 'Propósito', 'text', 'placeholder="Ej.: fotos para publicación"')}
    </div></div>

    <div class="card"><h2>⏱️ Tiempo y batería</h2><div class="grid">
      <label>Hora de inicio<div class="fila"><input name="horaInicio" type="time" value="${esc(v.horaInicio || '')}"><button type="button" class="btn sec sm" data-ahora="horaInicio">Ahora</button></div></label>
      <label>Hora de finalización<div class="fila"><input name="horaFin" type="time" value="${esc(v.horaFin || '')}"><button type="button" class="btn sec sm" data-ahora="horaFin">Ahora</button></div></label>
      <label>Tiempo de vuelo<input id="dur" readonly></label>
      ${campo('batIni', 'Batería al iniciar (%)', 'number', 'min="0" max="100"')}
      ${campo('batFin', 'Batería al terminar (%)', 'number', 'min="0" max="100"')}
      <label>Consumo<input id="cons" readonly></label>
      ${campo('bateriaId', 'N° / ID de batería', 'text', 'placeholder="Ej.: B1"')}
    </div></div>

    <div class="card"><h2>📈 Telemetría</h2><div class="grid">
      ${campo('altMax', 'Altura máxima (m)', 'number', 'step="0.1"')}
      ${campo('distMax', 'Distancia máx. al piloto (m)', 'number', 'step="1"')}
      ${campo('distRecorrida', 'Distancia recorrida (km)', 'number', 'step="0.01"')}
      ${campo('velMax', 'Velocidad máxima (km/h)', 'number', 'step="0.1"')}
      ${campo('velProm', 'Velocidad promedio (km/h)', 'number', 'step="0.1"')}
      ${campo('satelites', 'Cantidad de satélites', 'number', 'min="0" max="60"')}
      <label>Índice KP (0 a 9)<div class="fila"><select name="kp"><option value="">—</option>${[...Array(10).keys()].map(k => `<option ${String(v.kp) === String(k) ? 'selected' : ''}>${k}</option>`).join('')}</select><button type="button" class="btn sec sm" id="btnKP">Consultar</button></div></label>
      <label>Estado KP<input id="kpEstado" readonly></label>
      ${campo('viento', 'Viento (km/h)', 'number', 'step="0.1"')}
      ${campo('temp', 'Temperatura (°C)', 'number', 'step="0.1"')}
      ${campo('clima', 'Clima', 'text', 'placeholder="Despejado, nublado…"')}
    </div>
    <p class="ayuda">Los datos de altura, distancia y velocidad los ves en DJI Fly → Perfil → Registros de vuelo. El botón "Consultar" trae el KP actual de NOAA.</p></div>

    <div class="card"><h2>📍 Coordenadas del vuelo (punto de despegue)</h2><div class="grid">
      ${campo('lat', 'Latitud', 'number', 'step="any" placeholder="-24.78290"')}
      ${campo('lon', 'Longitud', 'number', 'step="any" placeholder="-65.42320"')}
      <label>&nbsp;<button type="button" class="btn sec" id="btnGPS">📡 Usar mi ubicación</button></label>
    </div>
    <div id="mapa" class="mapa"></div>
    <p class="ayuda">Tocá el mapa para marcar el punto. Si subís fotos del drone con GPS, se completan solas.</p></div>

    <div class="card"><h2>📷 Imágenes aéreas del vuelo</h2>
      <input type="file" id="inFotos" accept="image/*" multiple>
      <p class="ayuda">Se guardan reducidas (1600 px) para no llenar la memoria. Se lee la ubicación y altura de las fotos del drone.</p>
      <div class="fotos" id="fotosVuelo"></div></div>

    <div class="card"><h2>⚠️ Novedades detectadas</h2>
      <div id="novedades"></div>
      <button type="button" class="btn sec" id="btnNov">+ Agregar novedad</button></div>

    <div class="card"><h2>📝 Observaciones</h2>
      <textarea name="observaciones" placeholder="Comentarios generales del vuelo">${esc(v.observaciones || '')}</textarea></div>

    <div class="acciones">
      <button class="btn" type="submit">💾 Guardar vuelo</button>
      <a class="btn sec" href="${id ? '#/vuelo/' + id : '#/'}">Cancelar</a>
      ${id ? '<button type="button" class="btn peligro" id="btnBorrar">🗑️ Borrar vuelo</button>' : ''}
    </div>
  </form>`;

  const f = $('#f');
  const val = n => f.elements[n].value;
  const recalc = () => {
    const tmp = { horaInicio: val('horaInicio'), horaFin: val('horaFin'), batIni: num(val('batIni')), batFin: num(val('batFin')) };
    $('#dur').value = fmtMin(minutosVuelo(tmp));
    const c = consumo(tmp); $('#cons').value = c == null ? '—' : c + ' %';
    $('#kpEstado').value = kpInfo(val('kp')).txt;
  };
  f.addEventListener('input', recalc); recalc();
  $$('[data-ahora]').forEach(b => b.onclick = () => { f.elements[b.dataset.ahora].value = ahoraHM(); recalc(); });

  // KP
  $('#btnKP').onclick = async e => {
    e.target.disabled = true; e.target.textContent = '…';
    try { const kp = await obtenerKP(); f.elements.kp.value = kp; recalc(); toast(`KP actual: ${kp}`); }
    catch { toast('No se pudo consultar el KP. Cargalo a mano.'); }
    e.target.disabled = false; e.target.textContent = 'Consultar';
  };

  // Mapa
  const mapa = crearMapa($('#mapa'), num(v.lat), num(v.lon));
  let marcador = null;
  const ponerPunto = (lat, lon, mover = true) => {
    lat = +(+lat).toFixed(6); lon = +(+lon).toFixed(6);
    f.elements.lat.value = lat; f.elements.lon.value = lon;
    if (marcador) marcador.setLatLng([lat, lon]); else marcador = L.marker([lat, lon], { draggable: true }).addTo(mapa).on('dragend', e => { const p = e.target.getLatLng(); ponerPunto(p.lat, p.lng, false); });
    if (mover) mapa.setView([lat, lon], 16);
  };
  if (num(v.lat) != null && num(v.lon) != null) ponerPunto(v.lat, v.lon);
  dibujarRecorrido(mapa, v);
  mapa.on('click', e => ponerPunto(e.latlng.lat, e.latlng.lng, false));
  ['lat', 'lon'].forEach(n => f.elements[n].addEventListener('change', () => { if (num(val('lat')) != null && num(val('lon')) != null) ponerPunto(val('lat'), val('lon')); }));
  $('#btnGPS').onclick = () => {
    if (!navigator.geolocation) return toast('Este dispositivo no tiene GPS disponible');
    toast('Buscando ubicación…');
    navigator.geolocation.getCurrentPosition(p => { ponerPunto(p.coords.latitude, p.coords.longitude); toast('Ubicación cargada'); },
      () => toast('No se pudo obtener la ubicación'), { enableHighAccuracy: true, timeout: 15000 });
  };
  setTimeout(() => mapa.invalidateSize(), 200);

  // Fotos del vuelo
  const pintarFotos = () => { $('#fotosVuelo').innerHTML = htmlFotos(v.fotos, true, 'vuelo'); };
  pintarFotos();
  $('#inFotos').onchange = async e => {
    toast('Procesando fotos…');
    const nuevas = await procesarArchivos(e.target.files); e.target.value = '';
    v.fotos.push(...nuevas); pintarFotos();
    const conGPS = nuevas.find(x => x.lat != null);
    if (conGPS && !val('lat')) { ponerPunto(conGPS.lat, conGPS.lon); toast('Coordenadas tomadas de la foto'); }
    const altFotos = nuevas.map(x => x.alt).filter(x => x != null);
    if (altFotos.length && !val('altMax')) f.elements.altMax.value = Math.max(...altFotos);
    toast(`${nuevas.length} foto(s) agregada(s)`);
  };

  // Novedades
  const pintarNov = () => {
    $('#novedades').innerHTML = v.novedades.map((n, i) => `
      <div class="novedad ${n.gravedad}" data-nov="${n.id}">
        <div class="grid">
          <label>Tipo<select data-k="tipo">${TIPOS_NOVEDAD.map(t => `<option ${t === n.tipo ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
          <label>Gravedad<select data-k="gravedad">${GRAVEDADES.map(t => `<option ${t === n.gravedad ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
          <label>Hora<input type="time" data-k="hora" value="${esc(n.hora || '')}"></label>
          <label>Notificar a<input data-k="notificadoA" value="${esc(n.notificadoA || '')}" placeholder="Nombre / área"></label>
          <label class="full">Descripción<textarea data-k="descripcion" placeholder="¿Qué pasó? ¿Dónde? ¿Qué se hizo?">${esc(n.descripcion || '')}</textarea></label>
        </div>
        <p class="ayuda">${n.notificado ? `✅ Notificada el ${new Date(n.fechaNotif).toLocaleString('es-AR')}` : '⏳ Pendiente de notificar (podés notificarla desde el informe del vuelo)'}</p>
        <label style="margin-top:.5rem">Fotos de la novedad<input type="file" accept="image/*" multiple data-fotosnov></label>
        <div class="fotos">${htmlFotos(n.fotos, true, n.id)}</div>
        <div class="acciones"><button type="button" class="btn peligro sm" data-quitarnov="${i}">Quitar novedad</button></div>
      </div>`).join('') || '<p class="ayuda">Sin novedades. Si detectaste algo (falla, obstáculo, hallazgo en el terreno, etc.), agregalo acá.</p>';
  };
  pintarNov();
  $('#btnNov').onclick = () => { v.novedades.push({ id: uid(), tipo: TIPOS_NOVEDAD[0], gravedad: 'Media', hora: ahoraHM(), descripcion: '', notificadoA: '', notificado: false, fotos: [] }); pintarNov(); };
  $('#novedades').addEventListener('input', e => {
    const box = e.target.closest('[data-nov]'); const k = e.target.dataset.k; if (!box || !k) return;
    const n = v.novedades.find(x => x.id === box.dataset.nov); n[k] = e.target.value;
    if (k === 'gravedad') box.className = 'novedad ' + n.gravedad;
  });
  $('#novedades').addEventListener('change', async e => {
    if (!e.target.matches('[data-fotosnov]')) return;
    const n = v.novedades.find(x => x.id === e.target.closest('[data-nov]').dataset.nov);
    toast('Procesando fotos…'); n.fotos = (n.fotos || []).concat(await procesarArchivos(e.target.files)); pintarNov();
  });
  f.addEventListener('click', e => {
    const q = e.target.closest('[data-quitar]');
    if (q) {
      const g = q.dataset.grupo;
      if (g === 'vuelo') { v.fotos = v.fotos.filter(x => x.id !== q.dataset.quitar); pintarFotos(); }
      else { const n = v.novedades.find(x => x.id === g); n.fotos = n.fotos.filter(x => x.id !== q.dataset.quitar); pintarNov(); }
    }
    const qn = e.target.closest('[data-quitarnov]');
    if (qn && confirm('¿Quitar esta novedad?')) { v.novedades.splice(+qn.dataset.quitarnov, 1); pintarNov(); }
  });

  // Guardar
  f.onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(f);
    const numeros = ['batIni', 'batFin', 'altMax', 'distMax', 'distRecorrida', 'velMax', 'velProm', 'satelites', 'kp', 'viento', 'temp', 'lat', 'lon'];
    for (const [k, val] of fd.entries()) if (typeof val === 'string') v[k] = numeros.includes(k) ? num(val) : val.trim();
    v.actualizado = new Date().toISOString();
    try { await DB.put(v); toast('Vuelo guardado ✔'); location.hash = '#/vuelo/' + v.id; }
    catch (err) { alert('No se pudo guardar (¿memoria llena?): ' + err); }
  };
  const bb = $('#btnBorrar');
  if (bb) bb.onclick = async () => { if (confirm('¿Borrar este vuelo definitivamente? No se puede deshacer.')) { await DB.del(v.id); toast('Vuelo borrado'); location.hash = '#/'; } };
}

// ---------- Notificar novedad ----------
function textoNovedad(v, n) {
  return `⚠️ *NOVEDAD DE VUELO*\n` +
    `Vuelo N° ${v.numero} · ${fmtFecha(v.fecha)} ${n.hora || ''}\n` +
    `Lugar: ${v.lugar || '—'}\n` +
    `Tipo: ${n.tipo} · Gravedad: *${n.gravedad}*\n` +
    `Detalle: ${n.descripcion || '—'}\n` +
    (v.lat != null ? `Ubicación: https://maps.google.com/?q=${v.lat},${v.lon}\n` : '') +
    `Piloto: ${v.piloto || '—'} · ${v.drone || ''}`;
}
async function marcarNotificada(v, n) { n.notificado = true; n.fechaNotif = new Date().toISOString(); await DB.put(v); }

// ---------- Vista: informe de un vuelo ----------
async function vistaInforme(id) {
  const v = await DB.get(id); if (!v) { location.hash = '#/'; return; }
  const aj = Ajustes.get(); const kp = kpInfo(v.kp); const sat = satInfo(v.satelites); const c = consumo(v);
  const kv = (l, val) => `<div><b>${l}</b>${val}</div>`;
  $('#app').innerHTML = `
  <div class="acciones no-print" style="margin:0 0 1rem">
    <a class="btn sec" href="#/">← Volver</a>
    <a class="btn sec" href="#/editar/${v.id}">✏️ Editar</a>
    <button class="btn" onclick="window.print()">🖨️ Imprimir / Guardar PDF</button>
  </div>
  <div class="card">
    <div class="informe-head">
      <div><h1>Informe de vuelo N° ${v.numero}</h1><div>${fmtFecha(v.fecha)} · ${esc(v.lugar || 'Sin lugar')}</div>
      ${aj.operador ? `<div class="ayuda">Operador: ${esc(aj.operador)}${aj.matricula ? ' · Registro: ' + esc(aj.matricula) : ''}</div>` : ''}</div>
      <div style="text-align:right"><span class="badge">${esc(v.tipo || '')}</span><div class="ayuda">${esc(v.drone || '')} · ${esc(v.control || '')}</div></div>
    </div>

    <h2>Datos del vuelo</h2>
    <div class="kv">
      ${kv('Piloto', esc(v.piloto || '—'))}${kv('Propósito', esc(v.proposito || '—'))}
      ${kv('Hora de inicio', v.horaInicio || '—')}${kv('Hora de finalización', v.horaFin || '—')}
      ${kv('Tiempo de vuelo', fmtMin(minutosVuelo(v)))}${kv('Batería (ID)', esc(v.bateriaId || '—'))}
      ${kv('Batería al iniciar', u(v.batIni, '%'))}${kv('Batería al terminar', u(v.batFin, '%'))}
      ${kv('Consumo de batería', u(c, '%'))}${kv('Altura máxima', u(v.altMax, 'm'))}
      ${kv('Distancia máx. al piloto', u(v.distMax, 'm'))}${kv('Distancia recorrida', u(v.distRecorrida, 'km'))}
      ${kv('Velocidad máxima', u(v.velMax, 'km/h'))}${kv('Velocidad promedio', u(v.velProm, 'km/h'))}
      ${kv('Índice KP', `<span class="badge ${kp.cls}">${kp.txt}</span>`)}${kv('Satélites', `<span class="badge ${sat.cls}">${sat.txt}</span>`)}
      ${kv('Viento', u(v.viento, 'km/h'))}${kv('Temperatura', u(v.temp, '°C'))}
      ${kv('Clima', esc(v.clima || '—'))}${kv('Coordenadas', v.lat != null ? `${v.lat}, ${v.lon}` : '—')}
    </div>

    ${v.lat != null ? `<h2>Ubicación${v.recorrido ? ' y recorrido' : ''}</h2><div id="mapaInf" class="mapa"></div>` : ''}
    ${v.importado ? `<p class="ayuda">Datos de telemetría importados del registro del RC 2 (${esc(v.importado.archivo)}, formato ${esc(v.importado.formato)}).</p>` : ''}

    <h2>Novedades detectadas (${(v.novedades || []).length})</h2>
    ${(v.novedades || []).map((n, i) => `
      <div class="novedad ${n.gravedad}">
        <div style="display:flex;justify-content:space-between;gap:.5rem;flex-wrap:wrap">
          <b>${i + 1}. ${esc(n.tipo)} · Gravedad ${esc(n.gravedad)}${n.hora ? ' · ' + n.hora + ' h' : ''}</b>
          <span class="badge ${n.notificado ? 'ok' : 'mal'}">${n.notificado ? 'Notificada ' + new Date(n.fechaNotif).toLocaleString('es-AR') : 'Pendiente de notificar'}</span>
        </div>
        <p style="white-space:pre-wrap;margin:.4rem 0">${esc(n.descripcion || '—')}</p>
        ${n.notificadoA ? `<div class="ayuda">Notificar a: ${esc(n.notificadoA)}</div>` : ''}
        <div class="fotos">${htmlFotos(n.fotos, false)}</div>
        <div class="acciones no-print">
          <button class="btn wa sm" data-wa="${n.id}">💬 Notificar por WhatsApp</button>
          <button class="btn sec sm" data-share="${n.id}">📤 Compartir con fotos</button>
          <button class="btn sec sm" data-mail="${n.id}">✉️ Email</button>
          ${!n.notificado ? `<button class="btn sec sm" data-marcar="${n.id}">✔ Marcar notificada</button>` : ''}
        </div>
      </div>`).join('') || '<p>Sin novedades.</p>'}

    <h2>Imágenes aéreas (${(v.fotos || []).length})</h2>
    ${(v.fotos || []).length ? `<div class="fotos">${htmlFotos(v.fotos, false)}</div>` : '<p>Sin imágenes.</p>'}

    ${v.observaciones ? `<h2>Observaciones</h2><p style="white-space:pre-wrap">${esc(v.observaciones)}</p>` : ''}

    <div class="firma"><div>Firma del piloto</div><div>Aclaración</div></div>
    <p class="ayuda" style="margin-top:1rem">Informe generado el ${new Date().toLocaleString('es-AR')}</p>
  </div>`;

  if (v.lat != null) {
    const m = crearMapa($('#mapaInf'), v.lat, v.lon, 16);
    L.marker([v.lat, v.lon]).addTo(m).bindPopup('Despegue');
    const pts = [[v.lat, v.lon], ...(v.recorrido || [])];
    dibujarRecorrido(m, v);
    [...(v.fotos || []), ...(v.novedades || []).flatMap(n => n.fotos || [])].filter(x => x.lat != null).forEach(x => {
      L.circleMarker([x.lat, x.lon], { radius: 6, color: '#d98e04' }).addTo(m).bindPopup(esc(x.nombre)); pts.push([x.lat, x.lon]);
    });
    if (pts.length > 1) m.fitBounds(pts, { padding: [30, 30], maxZoom: 17 });
    setTimeout(() => m.invalidateSize(), 200);
  }

  const nov = id => v.novedades.find(n => n.id === id);
  $$('[data-wa]').forEach(b => b.onclick = async () => {
    const n = nov(b.dataset.wa); const tel = (aj.whatsapp || '').replace(/\D/g, '');
    window.open(`https://wa.me/${tel}?text=${encodeURIComponent(textoNovedad(v, n))}`, '_blank');
    await marcarNotificada(v, n); vistaInforme(v.id);
  });
  $$('[data-share]').forEach(b => b.onclick = async () => {
    const n = nov(b.dataset.share);
    const files = [...(n.fotos || []), ...(v.fotos || []).slice(0, 3)].map(x => dataURLaFile(x.data, x.nombre));
    const data = { title: 'Novedad de vuelo', text: textoNovedad(v, n).replace(/\*/g, ''), files };
    try {
      if (navigator.canShare && navigator.canShare(data)) await navigator.share(data);
      else if (navigator.share) await navigator.share({ title: data.title, text: data.text });
      else return toast('Compartir no está disponible acá. Usá WhatsApp o Email.');
      await marcarNotificada(v, n); vistaInforme(v.id);
    } catch { /* cancelado */ }
  });
  $$('[data-mail]').forEach(b => b.onclick = async () => {
    const n = nov(b.dataset.mail);
    location.href = `mailto:${encodeURIComponent(aj.email || '')}?subject=${encodeURIComponent(`Novedad vuelo N° ${v.numero} – ${n.tipo} (${n.gravedad})`)}&body=${encodeURIComponent(textoNovedad(v, n).replace(/\*/g, ''))}`;
    await marcarNotificada(v, n); setTimeout(() => vistaInforme(v.id), 500);
  });
  $$('[data-marcar]').forEach(b => b.onclick = async () => { await marcarNotificada(v, nov(b.dataset.marcar)); toast('Marcada como notificada'); vistaInforme(v.id); });
}

// ---------- Vista: informe general ----------
async function vistaInformeGeneral() {
  const todos = await DB.all();
  const p = new URLSearchParams(sessionStorage.getItem('filtros') || '');
  const desde = p.get('desde') || (todos.length ? todos[todos.length - 1].fecha : hoy());
  const hasta = p.get('hasta') || hoy(); const tipo = p.get('tipo') || '';
  const vs = todos.filter(v => v.fecha >= desde && v.fecha <= hasta && (!tipo || v.tipo === tipo)).reverse();
  const sum = f => vs.reduce((a, v) => a + (num(f(v)) || 0), 0);
  const min = sum(minutosVuelo);
  const novs = vs.flatMap(v => (v.novedades || []).map(n => ({ v, n })));
  const porTipo = TIPOS_VUELO.map(t => [t, vs.filter(v => v.tipo === t).length]).filter(x => x[1]);
  const altMax = vs.reduce((m, v) => Math.max(m, num(v.altMax) || 0), 0);
  const kpAlto = vs.filter(v => num(v.kp) >= 5).length;

  $('#app').innerHTML = `
  <div class="card no-print"><div class="grid">
    <label>Desde<input type="date" id="fDesde" value="${desde}"></label>
    <label>Hasta<input type="date" id="fHasta" value="${hasta}"></label>
    <label>Tipo de vuelo<select id="fTipo"><option value="">Todos</option>${TIPOS_VUELO.map(t => `<option ${t === tipo ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
  </div>
  <div class="acciones"><button class="btn" onclick="window.print()">🖨️ Imprimir / Guardar PDF</button><button class="btn sec" id="btnCSV">📊 Exportar a Excel (CSV)</button></div></div>

  <div class="card">
    <div class="informe-head"><div><h1>Informe general de vuelos</h1><div>Período: ${fmtFecha(desde)} al ${fmtFecha(hasta)}${tipo ? ' · ' + tipo : ''}</div></div>
    <div class="ayuda" style="text-align:right">${esc(Ajustes.get().operador || '')}<br>Generado ${new Date().toLocaleString('es-AR')}</div></div>
    <div class="stats">
      <div class="stat"><div class="v">${vs.length}</div><div class="l">Vuelos</div></div>
      <div class="stat"><div class="v">${fmtMin(min)}</div><div class="l">Tiempo total</div></div>
      <div class="stat"><div class="v">${vs.length ? fmtMin(Math.round(min / vs.length)) : '—'}</div><div class="l">Promedio por vuelo</div></div>
      <div class="stat"><div class="v">${sum(v => v.distRecorrida).toFixed(1)} km</div><div class="l">Distancia recorrida</div></div>
      <div class="stat"><div class="v">${altMax} m</div><div class="l">Altura máxima alcanzada</div></div>
      <div class="stat"><div class="v">${vs.length ? Math.round(sum(consumo) / vs.filter(v => consumo(v) != null).length || 0) : 0} %</div><div class="l">Consumo prom. batería</div></div>
      <div class="stat"><div class="v">${novs.length}</div><div class="l">Novedades (${novs.filter(x => !x.n.notificado).length} pendientes)</div></div>
      <div class="stat"><div class="v">${kpAlto}</div><div class="l">Vuelos con KP ≥ 5</div></div>
    </div>
    ${porTipo.length ? `<h2>Vuelos por tipo</h2><p>${porTipo.map(([t, n]) => `<span class="badge">${t}: ${n}</span>`).join(' ')}</p>` : ''}

    <h2>Detalle de vuelos</h2>
    <div class="tabla-wrap"><table>
      <thead><tr><th>N°</th><th>Fecha</th><th>Lugar</th><th>Tipo</th><th>Inicio</th><th>Fin</th><th>Duración</th><th>Alt. máx</th><th>Dist.</th><th>Vel. máx</th><th>Bat. ini/fin</th><th>KP</th><th>Sat.</th><th>Nov.</th></tr></thead>
      <tbody>${vs.map(v => `<tr><td>${v.numero}</td><td>${fmtFecha(v.fecha)}</td><td>${esc(v.lugar || '—')}</td><td>${esc(v.tipo || '')}</td><td>${v.horaInicio || '—'}</td><td>${v.horaFin || '—'}</td>
        <td>${fmtMin(minutosVuelo(v))}</td><td>${u(v.altMax, 'm')}</td><td>${u(v.distRecorrida, 'km')}</td><td>${u(v.velMax, 'km/h')}</td><td>${v.batIni ?? '—'}/${v.batFin ?? '—'}%</td>
        <td>${v.kp ?? '—'}</td><td>${v.satelites ?? '—'}</td><td>${(v.novedades || []).length}</td></tr>`).join('') || '<tr><td colspan="14">No hay vuelos en este período.</td></tr>'}</tbody>
    </table></div>

    ${novs.length ? `<h2>Novedades del período</h2>${novs.map(({ v, n }) => `
      <div class="novedad ${n.gravedad}"><b>Vuelo N° ${v.numero} · ${fmtFecha(v.fecha)} · ${esc(n.tipo)} · ${esc(n.gravedad)}</b>
      <span class="badge ${n.notificado ? 'ok' : 'mal'}" style="float:right">${n.notificado ? 'Notificada' : 'Pendiente'}</span>
      <p style="margin:.3rem 0;white-space:pre-wrap">${esc(n.descripcion || '—')}</p><div class="fotos">${htmlFotos(n.fotos, false)}</div></div>`).join('')}` : ''}
  </div>`;

  const aplicar = () => { sessionStorage.setItem('filtros', new URLSearchParams({ desde: $('#fDesde').value, hasta: $('#fHasta').value, tipo: $('#fTipo').value })); vistaInformeGeneral(); };
  ['#fDesde', '#fHasta', '#fTipo'].forEach(s => $(s).onchange = aplicar);
  $('#btnCSV').onclick = () => exportarCSV(vs);
}

function exportarCSV(vs) {
  const cols = [['N°', v => v.numero], ['Fecha', v => fmtFecha(v.fecha)], ['Lugar', v => v.lugar], ['Piloto', v => v.piloto], ['Aeronave', v => v.drone], ['Control', v => v.control],
    ['Tipo', v => v.tipo], ['Propósito', v => v.proposito], ['Hora inicio', v => v.horaInicio], ['Hora fin', v => v.horaFin], ['Duración (min)', minutosVuelo],
    ['Batería inicio %', v => v.batIni], ['Batería fin %', v => v.batFin], ['Consumo %', consumo], ['ID batería', v => v.bateriaId],
    ['Altura máx (m)', v => v.altMax], ['Dist. máx piloto (m)', v => v.distMax], ['Dist. recorrida (km)', v => v.distRecorrida],
    ['Vel. máx (km/h)', v => v.velMax], ['Vel. prom (km/h)', v => v.velProm], ['Satélites', v => v.satelites], ['KP', v => v.kp],
    ['Viento (km/h)', v => v.viento], ['Temp (°C)', v => v.temp], ['Clima', v => v.clima], ['Latitud', v => v.lat], ['Longitud', v => v.lon],
    ['Cant. fotos', v => (v.fotos || []).length], ['Novedades', v => (v.novedades || []).map(n => `[${n.gravedad}] ${n.tipo}: ${n.descripcion}${n.notificado ? ' (notificada)' : ' (pendiente)'}`).join(' | ')],
    ['Observaciones', v => v.observaciones]];
  const cel = x => { x = x ?? ''; x = String(x).replace(/"/g, '""'); return /[;"\n]/.test(x) ? `"${x}"` : x; };
  const csv = '﻿' + [cols.map(c => c[0]).join(';'), ...vs.map(v => cols.map(c => cel(c[1](v))).join(';'))].join('\r\n');
  descargar(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `vuelos_${hoy()}.csv`);
}
function descargar(blob, nombre) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nombre; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------- Vista: importar desde el RC 2 ----------
function vistaImportar() {
  let lista = [];
  $('#app').innerHTML = `
  <div class="card"><h1>⬆️ Importar vuelos del RC 2</h1>
    <ol>
      <li>Conectá el <b>RC 2 encendido</b> a la PC con el cable USB-C. Si pregunta, elegí <b>"Transferencia de archivos"</b>.</li>
      <li>En la PC abrí: <b>DJI RC 2 → Almacenamiento interno → Android → data → dji.go.v5 → files → FlightRecord</b>.
        Copiá los archivos <code>DJIFlightRecord_….txt</code> de los vuelos que quieras.</li>
      <li>Entrá a <a href="https://www.phantomhelp.com/LogViewer/Upload/" target="_blank" rel="noopener">PhantomHelp Log Viewer</a>
        (o a <a href="https://app.airdata.com" target="_blank" rel="noopener">Airdata</a>), subí el .txt y tocá <b>"Download CSV"</b>.</li>
      <li>Elegí acá los CSV descargados (podés elegir varios a la vez).</li>
    </ol>
    <p class="ayuda">⚡ <b>Opción automática en la PC:</b> ejecutá <i>"Importar vuelos RC2"</i> (carpeta <code>herramientas-pc</code> del
      <a href="https://github.com/terrenosensalta/bitacora-vuelos-drone" target="_blank" rel="noopener">repositorio</a>): copia los vuelos del control,
      los convierte y te deja los CSV en <b>Documentos\Bitacora Vuelos\csv</b>. Después elegilos acá todos juntos.
      Los archivos se leen en tu dispositivo, no se suben a ningún lado.</p>
    <input type="file" id="inCSV" accept=".csv,text/csv" multiple>
  </div>
  <div id="resultado"></div>`;

  const pintar = () => {
    const ok = lista.filter(x => x.datos);
    $('#resultado').innerHTML = !lista.length ? '' : `
    <div class="card"><h2>Vuelos encontrados (${ok.length})</h2>
      <div class="tabla-wrap"><table>
        <thead><tr><th></th><th>Archivo</th><th>Fecha</th><th>Inicio–Fin</th><th>Duración</th><th>Alt. máx</th><th>Dist. máx</th><th>Recorrido</th><th>Vel. máx</th><th>Batería</th><th>Sat.</th><th>KP</th><th>Tipo (revisar)</th></tr></thead>
        <tbody>${lista.map((x, i) => x.error ? `<tr><td>❌</td><td>${esc(x.nombre)}</td><td colspan="11" style="color:var(--mal)">${esc(x.error)}</td></tr>` : (() => { const d = x.datos; return `
          <tr><td>${x.duplicado ? '⚠️' : '✅'}</td><td>${esc(x.nombre)}${x.duplicado ? '<div class="ayuda">Ya estaba cargado</div>' : ''}</td><td>${fmtFecha(d.fecha)}</td><td>${d.horaInicio || '—'}–${d.horaFin || '—'}</td>
          <td>${d.segVuelo ? fmtMin(Math.round(d.segVuelo / 60)) : '—'}</td><td>${u(d.altMax, 'm')}</td><td>${u(d.distMax, 'm')}</td><td>${u(d.distRecorrida, 'km')}</td>
          <td>${u(d.velMax, 'km/h')}</td><td>${d.batIni ?? '—'}→${d.batFin ?? '—'}%</td><td>${d.satelites ?? '—'}</td><td>${d.kp ?? '…'}</td>
          <td><select data-tipo="${i}">${TIPOS_VUELO.map(t => `<option ${t === d.tipo ? 'selected' : ''}>${t}</option>`).join('')}</select></td></tr>`; })()).join('')}</tbody>
      </table></div>
      <label style="max-width:400px;margin-top:.8rem">Lugar (para todos, opcional)<input id="impLugar" placeholder="Ej.: Lote 12 – San Lorenzo"></label>
      <div class="acciones"><button class="btn" id="btnGuardarImp" ${ok.filter(x => !x.duplicado).length ? '' : 'disabled'}>💾 Guardar ${ok.filter(x => !x.duplicado).length} vuelo(s)</button></div>
      <p class="ayuda">El tipo de vuelo se estima por el recorrido: revisalo. Después podés abrir cada vuelo para agregar novedades y fotos.</p>
    </div>`;
    $$('[data-tipo]').forEach(s => s.onchange = () => { lista[+s.dataset.tipo].datos.tipo = s.value; });
    const b = $('#btnGuardarImp'); if (b) b.onclick = guardar;
  };

  $('#inCSV').onchange = async e => {
    const existentes = await DB.all();
    lista = [];
    for (const f of e.target.files) {
      try {
        const datos = Importador.procesar(await f.text(), f.name);
        const duplicado = existentes.some(v => (v.importado && v.importado.archivo === f.name) || (v.fecha === datos.fecha && v.horaInicio && v.horaInicio === datos.horaInicio));
        lista.push({ nombre: f.name, datos, duplicado });
      } catch (err) { lista.push({ nombre: f.name, error: err.message }); }
    }
    lista.sort((a, b) => ((a.datos?.inicioISO) || '').localeCompare((b.datos?.inicioISO) || ''));
    pintar();
    for (const x of lista.filter(x => x.datos)) { x.datos.kp = await Importador.kpEnFecha(x.datos.inicioISO); pintar(); }
  };

  async function guardar() {
    const aj = Ajustes.get(); const lugar = $('#impLugar').value.trim();
    let n = (await DB.all()).reduce((m, x) => Math.max(m, x.numero || 0), 0);
    let ultimo = null, cant = 0;
    for (const x of lista.filter(x => x.datos && !x.duplicado)) {
      const { segVuelo, inicioISO, ...d } = x.datos;
      const v = { id: uid(), numero: ++n, piloto: aj.piloto, drone: aj.drone, control: aj.control, lugar, ...d,
        fotos: [], novedades: [], creado: new Date().toISOString(), actualizado: new Date().toISOString() };
      await DB.put(v); ultimo = v; cant++;
    }
    toast(`${cant} vuelo(s) importado(s) ✔`);
    location.hash = cant === 1 ? '#/editar/' + ultimo.id : '#/';
  }
}

// ---------- Vista: ajustes ----------
async function vistaAjustes() {
  const a = Ajustes.get(); const vs = await DB.all();
  let uso = '';
  if (navigator.storage?.estimate) { const e = await navigator.storage.estimate(); uso = `${(e.usage / 1048576).toFixed(1)} MB usados de ${(e.quota / 1048576).toFixed(0)} MB disponibles`; }
  const c = (n, l, ph = '') => `<label>${l}<input name="${n}" value="${esc(a[n])}" placeholder="${ph}"></label>`;
  $('#app').innerHTML = `
  <form id="fa" class="card"><h1>Ajustes</h1><p class="ayuda">Estos datos se cargan solos en cada vuelo nuevo y en los informes.</p>
    <div class="grid">${c('piloto', 'Piloto por defecto')}${c('operador', 'Operador / empresa', 'Ej.: Terrenos en Salta')}${c('matricula', 'N° de registro ANAC (opcional)')}
    ${c('drone', 'Aeronave')}${c('control', 'Control remoto')}${c('whatsapp', 'WhatsApp para novedades', '549387…')}${c('email', 'Email para novedades')}</div>
    <div class="acciones"><button class="btn">💾 Guardar ajustes</button></div></form>

  <div class="card"><h2>💾 Copia de seguridad</h2>
    <p>Los vuelos se guardan <b>solo en este dispositivo/navegador</b>. Hacé una copia seguido y guardala en Google Drive. Con ese archivo también podés pasar los datos del celular a la PC.</p>
    <p class="ayuda">${vs.length} vuelos · ${uso}</p>
    <div class="acciones"><button class="btn" id="btnBackup">⬇️ Descargar copia</button>
    <label class="btn sec">⬆️ Restaurar copia<input type="file" id="inBackup" accept=".json,application/json" hidden></label></div></div>`;

  $('#fa').onsubmit = e => { e.preventDefault(); Ajustes.set(Object.fromEntries(new FormData(e.target))); toast('Ajustes guardados ✔'); };
  $('#btnBackup').onclick = async () => {
    const data = { app: 'bitacora-vuelos', version: 1, fecha: new Date().toISOString(), ajustes: Ajustes.get(), vuelos: await DB.all() };
    descargar(new Blob([JSON.stringify(data)], { type: 'application/json' }), `bitacora-vuelos_${hoy()}.json`);
  };
  $('#inBackup').onchange = async e => {
    try {
      const d = JSON.parse(await e.target.files[0].text());
      if (d.app !== 'bitacora-vuelos' || !Array.isArray(d.vuelos)) throw new Error('Archivo no válido');
      if (!confirm(`Se van a importar ${d.vuelos.length} vuelos (los que ya existan se actualizan). ¿Seguir?`)) return;
      for (const v of d.vuelos) await DB.put(v);
      if (d.ajustes && confirm('¿Restaurar también los ajustes?')) Ajustes.set(d.ajustes);
      toast(`${d.vuelos.length} vuelos importados ✔`); vistaAjustes();
    } catch (err) { alert('No se pudo restaurar: ' + err.message); }
  };
}

// ---------- Inicio ----------
if (navigator.storage?.persist) navigator.storage.persist();
router();
