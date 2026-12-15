/* Importador de registros de vuelo DJI en CSV.
   Formatos: PhantomHelp Log Viewer, Airdata UAV y dji-log-parser.
   Detecta columnas y unidades (pies/metros, mph/m/s/km/h) por el encabezado. */
'use strict';

const Importador = (() => {
  // ---- CSV ----
  function parseCSV(texto) {
    texto = texto.replace(/^﻿/, '');
    let lineas = texto.split(/\r?\n/);
    if (/^sep=/i.test(lineas[0])) lineas = lineas.slice(1);
    const cab = lineas[0] || '';
    const sep = [',', ';', '\t'].map(s => [s, cab.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
    const filas = []; let fila = [], campo = '', comillas = false;
    const t = lineas.join('\n');
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (comillas) {
        if (c === '"') { if (t[i + 1] === '"') { campo += '"'; i++; } else comillas = false; }
        else campo += c;
      } else if (c === '"') comillas = true;
      else if (c === sep) { fila.push(campo); campo = ''; }
      else if (c === '\n') { fila.push(campo); filas.push(fila); fila = []; campo = ''; }
      else campo += c;
    }
    if (campo || fila.length) { fila.push(campo); filas.push(fila); }
    return filas.filter(f => f.length > 1 || (f[0] || '').trim());
  }

  // ---- Encabezados y unidades ----
  function analizarCab(h) {
    const raw = h.trim().toLowerCase();
    const m = raw.match(/\[(.*?)\]|\((.*?)\)/);
    const unidad = m ? (m[1] || m[2] || '').trim() : '';
    const base = raw.replace(/\[.*?\]|\(.*?\)/g, '').trim();
    return { base, unidad };
  }
  const aMetros = u => /^(ft|feet|foot)$/.test(u) ? 0.3048 : /^km$/.test(u) ? 1000 : 1;
  const aKmh = u => /mph/.test(u) ? 1.609344 : /km\/?h|kph/.test(u) ? 1 : 3.6; // por defecto m/s
  const aNum = v => { if (v == null) return null; v = String(v).trim().replace(',', '.'); if (v === '' || v === 'N/A') return null; const n = parseFloat(v); return isNaN(n) ? null : n; };

  function columnas(cab) {
    const cs = cab.map(analizarCab);
    const buscar = (fn) => { const i = cs.findIndex(c => fn(c.base, c.unidad)); return i < 0 ? null : { i, u: cs[i].unidad }; };
    const noHome = b => !/home|rth|app\.|takeoff|rc\.|camera|gimbal/.test(b);
    return {
      lat: buscar((b) => /(^|[._])latitude$/.test(b) && noHome(b)),
      lon: buscar((b) => /(^|[._])longitude$/.test(b) && noHome(b)),
      homeLat: buscar(b => /home.*latitude$/.test(b)),
      homeLon: buscar(b => /home.*longitude$/.test(b)),
      altura: buscar(b => /^(osd\.height|height_above_takeoff|height)$/.test(b)),
      vel: buscar(b => /^(speed|osd\.hspeed|osd\.speed)$/.test(b)),
      vx: buscar(b => /^osd\.xspeed$/.test(b)),
      vy: buscar(b => /^osd\.yspeed$/.test(b)),
      sats: buscar(b => /gpsnum|^satellites$/.test(b)),
      bat: buscar(b => /battery_percent|chargelevel|battery\.percent|batterylevel/.test(b)),
      fechaHora: buscar(b => /(^|[._])datetime$/.test(b)),
      fecha: buscar(b => /(^|\.)date$/.test(b)),
      hora: buscar(b => /updatetime|^time$|(^|\.)time$/.test(b) && !/fly/.test(b)),
      tVuelo: buscar(b => /flytime/.test(b)),
      tMs: buscar((b, u) => b === 'time' && /milli/.test(u)),
      viento: buscar(b => /windspeed/.test(b)),
    };
  }

  // ---- Fechas ----
  function parseFechaHora(valor, unidad) {
    if (!valor) return null;
    let s = valor.trim();
    if (/utc/.test(unidad) && !/[zZ]|[+-]\d\d:?\d\d$/.test(s)) s = s.replace(' ', 'T') + 'Z';
    const d = new Date(s.includes('T') || s.endsWith('Z') ? s : s.replace(' ', 'T'));
    return isNaN(d) ? null : d;
  }
  function parseFechaYHora(f, h) {
    if (!f || !h) return null;
    let a, mes, dia;
    const iso = f.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
    const us = f.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (iso) [, a, mes, dia] = iso; else if (us) [, mes, dia, a] = us; else return null;
    const hm = h.match(/(\d{1,2}):(\d{2}):(\d{2})(?:[.,](\d+))?\s*(am|pm)?/i); if (!hm) return null;
    let hh = +hm[1]; const ap = (hm[5] || '').toLowerCase();
    if (ap === 'pm' && hh < 12) hh += 12; if (ap === 'am' && hh === 12) hh = 0;
    return new Date(+a, +mes - 1, +dia, hh, +hm[2], +hm[3]);
  }
  function fechaDeNombre(nombre) {
    const m = nombre.match(/(\d{4})-(\d{2})-(\d{2})_\[?(\d{2})-(\d{2})-(\d{2})/);
    return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null;
  }

  // ---- Geo ----
  function distM(a, b) {
    const R = 6371000, r = Math.PI / 180;
    const dLat = (b[0] - a[0]) * r, dLon = (b[1] - a[1]) * r;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  }
  function simplificar(pts, max = 400) {
    if (pts.length <= max) return pts;
    const paso = pts.length / max; const out = [];
    for (let i = 0; i < max; i++) out.push(pts[Math.floor(i * paso)]);
    out.push(pts[pts.length - 1]); return out;
  }
  // Orbital si da (casi) una vuelta completa alrededor de un centro con radio parecido
  function adivinarTipo(pts) {
    if (pts.length < 20) return 'Manual / libre';
    const c = [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];
    const radios = pts.map(p => distM(c, p));
    const rProm = radios.reduce((a, b) => a + b, 0) / radios.length;
    const ang = p => Math.atan2(p[0] - c[0], (p[1] - c[1]) * Math.cos(c[0] * Math.PI / 180));
    let giro = 0;
    for (let i = 1; i < pts.length; i++) {
      if (radios[i] < rProm * 0.4) continue;
      let d = ang(pts[i]) - ang(pts[i - 1]);
      if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI;
      giro += d;
    }
    const cerca = radios.filter(r => Math.abs(r - rProm) < rProm * 0.35).length / radios.length;
    if (Math.abs(giro) >= 5.5 && cerca > 0.6 && rProm > 5) return 'Orbital';
    // Lineal: el recorrido se aparta poco de una recta (o ida y vuelta)
    const lejos = pts.reduce((m, p) => distM(pts[0], p) > distM(pts[0], m) ? p : m, pts[0]);
    const L = distM(pts[0], lejos);
    if (L > 30) {
      const desv = pts.map(p => {
        const a = distM(pts[0], p), b = distM(lejos, p);
        const s = (a + b + L) / 2; const area = Math.sqrt(Math.max(0, s * (s - a) * (s - b) * (s - L)));
        return 2 * area / L;
      });
      if (desv.filter(d => d < L * 0.15).length / desv.length > 0.8) return 'Lineal';
    }
    return 'Manual / libre';
  }

  // ---- Procesar un archivo ----
  function procesar(texto, nombre) {
    const filas = parseCSV(texto);
    if (filas.length < 3) throw new Error('El archivo está vacío o no es un CSV de vuelo');
    const cab = filas[0]; const C = columnas(cab); const datos = filas.slice(1);
    if (!C.lat || !C.lon) throw new Error('No encontré columnas de latitud/longitud. ¿Es un CSV de registro de vuelo?');
    const g = (f, col) => col ? aNum(f[col.i]) : null;
    const formato = /osd\./i.test(cab.join(',')) ? (/custom\.date(\s*\[|,|$)/i.test(cab.join(',')) ? 'PhantomHelp' : 'dji-log-parser') : (/height_above_takeoff/i.test(cab.join(',')) ? 'Airdata' : 'CSV');

    // Tiempos
    const tiempoFila = f => {
      if (C.fechaHora) return parseFechaHora(f[C.fechaHora.i], C.fechaHora.u);
      if (C.fecha && C.hora) return parseFechaYHora(f[C.fecha.i], f[C.hora.i]);
      return null;
    };
    let ini = null, fin = null;
    for (const f of datos) { const t = tiempoFila(f); if (t) { ini = t; break; } }
    for (let i = datos.length - 1; i >= 0; i--) { const t = tiempoFila(datos[i]); if (t) { fin = t; break; } }
    let segVuelo = null;
    if (C.tVuelo) segVuelo = Math.max(...datos.map(f => g(f, C.tVuelo) || 0));
    else if (C.tMs) segVuelo = Math.max(...datos.map(f => g(f, C.tMs) || 0)) / 1000;
    if (!ini) { ini = fechaDeNombre(nombre); if (ini && segVuelo) fin = new Date(ini.getTime() + segVuelo * 1000); }
    if (ini && fin && !segVuelo) segVuelo = (fin - ini) / 1000;

    // Puntos y valores
    const pts = []; let altMax = null, velMax = null; const sats = []; const bats = []; let vientoMax = null;
    const fAlt = C.altura ? aMetros(C.altura.u) : 1;
    const fVel = C.vel ? aKmh(C.vel.u) : (C.vx ? aKmh(C.vx.u) : 3.6);
    for (const f of datos) {
      const la = g(f, C.lat), lo = g(f, C.lon);
      if (la && lo && Math.abs(la) <= 90 && Math.abs(lo) <= 180) pts.push([la, lo]);
      const h = g(f, C.altura); if (h != null) altMax = Math.max(altMax ?? -1e9, h * fAlt);
      let v = null;
      if (C.vel) v = g(f, C.vel); else if (C.vx && C.vy) { const x = g(f, C.vx), y = g(f, C.vy); if (x != null && y != null) v = Math.hypot(x, y); }
      if (v != null) velMax = Math.max(velMax ?? 0, Math.abs(v) * fVel);
      const s = g(f, C.sats); if (s != null && s > 0) sats.push(s);
      const b = g(f, C.bat); if (b != null && b > 0 && b <= 100) bats.push(b);
      const w = g(f, C.viento); if (w != null) vientoMax = Math.max(vientoMax ?? 0, w * aKmh(C.viento.u));
    }
    if (!pts.length) throw new Error('El vuelo no tiene posiciones GPS válidas');

    let home = null;
    if (C.homeLat && C.homeLon) for (const f of datos) { const a = g(f, C.homeLat), b = g(f, C.homeLon); if (a && b) { home = [a, b]; break; } }
    home ||= pts[0];
    let recorrido = 0, distMax = 0;
    for (let i = 0; i < pts.length; i++) {
      distMax = Math.max(distMax, distM(home, pts[i]));
      if (i) { const d = distM(pts[i - 1], pts[i]); if (d < 300) recorrido += d; }
    }
    sats.sort((a, b) => a - b);
    const r1 = x => x == null ? null : Math.round(x * 10) / 10;
    const hm = d => d ? d.toTimeString().slice(0, 5) : '';
    const fechaLocal = d => d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : '';

    return {
      fecha: fechaLocal(ini), horaInicio: hm(ini), horaFin: hm(fin), inicioISO: ini ? ini.toISOString() : null,
      segVuelo: segVuelo ? Math.round(segVuelo) : null,
      altMax: altMax != null ? r1(Math.max(0, altMax)) : null,
      distMax: Math.round(distMax),
      distRecorrida: Math.round(recorrido / 10) / 100,
      velMax: r1(velMax),
      velProm: (segVuelo && recorrido) ? r1((recorrido / 1000) / (segVuelo / 3600)) : null,
      batIni: bats.length ? Math.round(bats[0]) : null,
      batFin: bats.length ? Math.round(bats[bats.length - 1]) : null,
      satelites: sats.length ? sats[Math.floor(sats.length / 2)] : null,
      viento: vientoMax != null ? r1(vientoMax) : null,
      lat: +home[0].toFixed(6), lon: +home[1].toFixed(6),
      tipo: adivinarTipo(pts),
      recorrido: simplificar(pts).map(p => [+p[0].toFixed(6), +p[1].toFixed(6)]),
      importado: { archivo: nombre, formato, filas: datos.length, fecha: new Date().toISOString() },
    };
  }

  // ---- KP histórico ----
  async function kpEnFecha(iso) {
    if (!iso) return null;
    const t = new Date(iso);
    try { // NOAA: últimos ~7 días, cada 3 h
      const r = await fetch('https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json', { cache: 'no-store' });
      if (r.ok) {
        const d = await r.json();
        for (const row of d) {
          const tag = Array.isArray(row) ? row[0] : row.time_tag; const kp = parseFloat(Array.isArray(row) ? row[1] : (row.Kp ?? row.kp));
          if (!tag || isNaN(kp)) continue;
          const t0 = new Date(tag.replace(' ', 'T') + (/[zZ]$/.test(tag) ? '' : 'Z'));
          if (t >= t0 && t < new Date(t0.getTime() + 3 * 3600e3)) return Math.round(kp);
        }
      }
    } catch { /* sigue */ }
    try { // GFZ Potsdam: histórico
      const dia = iso.slice(0, 10);
      const r = await fetch(`https://kp.gfz-potsdam.de/app/json/?start=${dia}T00:00:00Z&end=${dia}T23:59:59Z&index=Kp`);
      if (r.ok) {
        const d = await r.json(); let mejor = null;
        (d.datetime || []).forEach((tag, i) => { const t0 = new Date(tag); if (t >= t0 && t < new Date(t0.getTime() + 3 * 3600e3)) mejor = d.Kp[i]; });
        if (mejor != null) return Math.round(mejor);
      }
    } catch { /* sin KP */ }
    return null;
  }

  return { procesar, kpEnFecha, parseCSV };
})();
