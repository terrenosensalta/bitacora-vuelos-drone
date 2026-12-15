<#
  Bitácora de Vuelo - Importación automática desde el DJI RC 2
  1) Copia los registros nuevos del RC 2 (conectado por USB) a Documentos\Bitacora Vuelos\registros
  2) Los convierte a CSV con dji-log-parser (Documentos\Bitacora Vuelos\csv)
  3) Abre la carpeta de CSV y la página "Importar" de la app
  Parámetros opcionales:
    -Carpeta "D:\mis registros"   procesa .txt copiados a mano desde otra carpeta
    -CambiarClave                  vuelve a pedir la clave de DJI
#>
param(
  [string]$Carpeta = '',
  [switch]$CambiarClave,
  [string]$Destino = '',     # carpeta de trabajo (por defecto Documentos\Bitacora Vuelos)
  [switch]$SinClave,         # no pedir clave (solo pruebas)
  [switch]$SinAbrir          # no abrir carpeta ni navegador (solo pruebas)
)
$ErrorActionPreference = 'Stop'
$AppUrl   = 'https://terrenosensalta.github.io/bitacora-vuelos-drone/#/importar'
$Aqui     = Split-Path -Parent $MyInvocation.MyCommand.Path
$Base     = if ($Destino) { $Destino } else { Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Bitacora Vuelos' }
$Logs     = Join-Path $Base 'registros'
$Csv      = Join-Path $Base 'csv'
$ConfDir  = Join-Path $env:USERPROFILE '.bitacora-vuelos'
$ClaveArc = Join-Path $ConfDir 'clave-dji.txt'

function Titulo($t) { Write-Host ''; Write-Host "== $t ==" -ForegroundColor Cyan }

New-Item -ItemType Directory -Force -Path $Logs, $Csv, $ConfDir | Out-Null

# ---------- 1. Requisitos ----------
Titulo 'Revisando requisitos'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host 'Falta Node.js. Instalalo desde https://nodejs.org (version LTS) y volvé a ejecutar.' -ForegroundColor Red
  exit 1
}
if (-not (Test-Path (Join-Path $Aqui 'node_modules\dji-log-parser-js'))) {
  Write-Host 'Instalando dji-log-parser (solo la primera vez)...'
  Push-Location $Aqui
  try { npm install --omit=dev --no-fund --no-audit | Out-Host } finally { Pop-Location }
}
Write-Host 'OK'

# ---------- 2. Clave de DJI (guardada cifrada para tu usuario de Windows) ----------
if (-not $SinClave -and ($CambiarClave -or -not (Test-Path $ClaveArc))) {
  Titulo 'Clave de DJI'
  Write-Host 'Los registros del Air 3S vienen cifrados. Para abrirlos hace falta tu clave gratuita de DJI'
  Write-Host '(developer.dji.com -> CREATE APP -> Open API -> copiar el "App Key").'
  $seg = Read-Host 'Pegá la clave y apretá Enter' -AsSecureString
  if ($seg.Length -eq 0) { Write-Host 'No ingresaste clave: solo se van a poder convertir vuelos ya procesados.' -ForegroundColor Yellow }
  else { $seg | ConvertFrom-SecureString | Set-Content -Path $ClaveArc -Encoding ASCII; Write-Host 'Clave guardada.' }
}
$Clave = ''
if (-not $SinClave -and (Test-Path $ClaveArc)) {
  $s = Get-Content $ClaveArc | ConvertTo-SecureString
  $Clave = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))
}

# ---------- 3. Copiar registros ----------
function Buscar-CarpetaRC {
  $shell = New-Object -ComObject Shell.Application
  foreach ($disp in $shell.Namespace(17).Items()) {
    if ($disp.IsFileSystem) { continue }            # solo dispositivos USB (MTP), no discos
    $raiz = $disp.GetFolder; if (-not $raiz) { continue }
    foreach ($almac in $raiz.Items()) {
      $f = $almac.GetFolder
      foreach ($paso in 'Android', 'data', 'dji.go.v5', 'files', 'FlightRecord') {
        if (-not $f) { break }
        $it = $f.Items() | Where-Object { $_.Name -eq $paso } | Select-Object -First 1
        $f = if ($it) { $it.GetFolder } else { $null }
      }
      if ($f) { return @{ Carpeta = $f; Nombre = $disp.Name; Shell = $shell } }
    }
  }
  return $null
}

Titulo 'Copiando registros'
$copiados = 0
if ($Carpeta) {
  Get-ChildItem -LiteralPath $Carpeta -Filter 'DJIFlightRecord_*.txt' | ForEach-Object {
    $dest = Join-Path $Logs $_.Name
    if (-not (Test-Path -LiteralPath $dest)) { Copy-Item -LiteralPath $_.FullName -Destination $dest; $copiados++ }
  }
  Write-Host "Desde $Carpeta : $copiados registro(s) nuevo(s)."
} else {
  $rc = Buscar-CarpetaRC
  if (-not $rc) {
    Write-Host 'No encontré el RC 2. Revisá que esté encendido, conectado por USB y en modo "Transferencia de archivos".' -ForegroundColor Yellow
    Write-Host 'Sigo con los registros que ya estén en la carpeta.'
  } else {
    Write-Host "Control encontrado: $($rc.Nombre)"
    $destino = $rc.Shell.Namespace($Logs)
    $items = @($rc.Carpeta.Items() | Where-Object { $_.Name -like 'DJIFlightRecord_*' })
    foreach ($it in $items) {
      $nombre = if ($it.Name -like '*.txt') { $it.Name } else { "$($it.Name).txt" }
      $local = Join-Path $Logs $nombre
      if (Test-Path -LiteralPath $local) { continue }
      Write-Host "  copiando $nombre"
      $destino.CopyHere($it, 4 + 16 + 1024)   # sin ventanas ni preguntas
      $limite = (Get-Date).AddMinutes(3); $tam = [int64]$it.Size
      do { Start-Sleep -Milliseconds 400 } while ((Get-Date) -lt $limite -and -not ((Test-Path -LiteralPath $local) -and ((Get-Item -LiteralPath $local).Length -ge $tam)))
      if (Test-Path -LiteralPath $local) { $copiados++ } else { Write-Host "  no se pudo copiar $nombre" -ForegroundColor Yellow }
    }
    Write-Host "$copiados registro(s) nuevo(s) de $($items.Count) en el control."
  }
}

# ---------- 4. Convertir a CSV ----------
Titulo 'Convirtiendo a CSV'
$env:DJI_API_KEY = $Clave
try { node (Join-Path $Aqui 'convertir.mjs') $Logs $Csv } finally { Remove-Item Env:\DJI_API_KEY -ErrorAction SilentlyContinue }

# ---------- 5. Abrir ----------
Titulo 'Listo'
Write-Host "Los CSV están en: $Csv"
Write-Host 'En la app tocá "Elegir archivos", entrá a esa carpeta y seleccioná todos (Ctrl+A). Los ya cargados se saltean solos.'
if (-not $SinAbrir) { Start-Process explorer.exe $Csv; Start-Process $AppUrl }
