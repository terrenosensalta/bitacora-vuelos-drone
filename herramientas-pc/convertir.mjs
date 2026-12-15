// Convierte registros de vuelo DJI (DJIFlightRecord_*.txt) a CSV para la Bitácora de Vuelo.
// Uso: node convertir.mjs <carpeta-registros> <carpeta-csv>
// La clave de DJI se toma de la variable de entorno DJI_API_KEY (solo para registros cifrados, v13+).
// Las llaves de cada vuelo se guardan junto al registro (*.keychains.json): se piden a DJI una sola vez.
import { DJILog } from 'dji-log-parser-js';
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import { join, basename } from 'node:path';

const [carpetaLogs, carpetaCsv] = process.argv.slice(2);
if (!carpetaLogs || !carpetaCsv) { console.error('Uso: node convertir.mjs <carpeta-registros> <carpeta-csv>'); process.exit(2); }
mkdirSync(carpetaCsv, { recursive: true });
const clave = (process.env.DJI_API_KEY || '').trim();

const SECCIONES = ['custom', 'osd', 'battery', 'home'];
const celda = v => {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
function aplanar(frame) {
  const fila = {};
  for (const sec of SECCIONES) {
    const o = frame[sec]; if (!o) continue;
    for (const [k, v] of Object.entries(o)) if (v === null || ['number', 'string', 'boolean'].includes(typeof v)) fila[`${sec}.${k}`] = v;
  }
  return fila;
}

const archivos = readdirSync(carpetaLogs).filter(f => /\.txt$/i.test(f)).sort();
let ok = 0, salteados = 0, errores = 0;
for (const archivo of archivos) {
  const base = basename(archivo, '.txt');
  const destino = join(carpetaCsv, base + '.csv');
  if (existsSync(destino)) { salteados++; continue; }
  let parser;
  try {
    parser = new DJILog(new Uint8Array(readFileSync(join(carpetaLogs, archivo))));
    let llaves = null;
    if (parser.version >= 13) {
      const rutaLlaves = join(carpetaLogs, base + '.keychains.json');
      if (existsSync(rutaLlaves)) llaves = JSON.parse(readFileSync(rutaLlaves, 'utf8'));
      else {
        if (!clave) throw new Error('registro cifrado y falta la clave de DJI');
        llaves = await parser.fetchKeychains(clave);
        writeFileSync(rutaLlaves, JSON.stringify(llaves));
      }
    }
    const frames = parser.frames(llaves);
    // Solo el tramo con motores encendidos (si el registro lo indica)
    let enVuelo = frames.filter(f => f.osd && f.osd.isMotorOn);
    if (enVuelo.length < 10) enVuelo = frames.filter(f => f.osd && f.osd.flyTime > 0);
    if (enVuelo.length < 10) enVuelo = frames;
    if (!enVuelo.length) throw new Error('el registro no tiene datos de vuelo');

    const filas = enVuelo.map(aplanar);
    const cols = [...new Set(filas.slice(0, 50).flatMap(Object.keys))];
    const csv = [cols.join(','), ...filas.map(f => cols.map(c => celda(f[c])).join(','))].join('\n');
    writeFileSync(destino, csv);
    const d = parser.details || {};
    const min = Math.round((enVuelo[enVuelo.length - 1].osd.flyTime || 0) / 60);
    console.log(`  OK  ${archivo}  (${d.aircraftName || 'drone'}, ${min} min, ${filas.length} puntos)`);
    ok++;
  } catch (e) {
    console.log(`  ERROR  ${archivo}: ${e.message || e}`);
    errores++;
  } finally {
    try { parser && parser.free && parser.free(); } catch { /* nada */ }
  }
}
console.log(`\nConvertidos: ${ok}  ·  Ya estaban: ${salteados}  ·  Con error: ${errores}`);
process.exit(errores && !ok ? 1 : 0);
