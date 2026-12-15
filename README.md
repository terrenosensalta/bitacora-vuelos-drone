# ✈️ Bitácora de Vuelo – DJI Air 3S · RC 2

App web para registrar vuelos de drone y generar informes. Funciona en el celular y en la PC, sin instalar nada.

## Qué registra
- Fecha, lugar, piloto, aeronave y control
- Hora de inicio y fin → **tiempo de vuelo automático**
- Batería al iniciar y al terminar → **consumo automático**
- Altura máxima, distancia máxima, distancia recorrida, velocidad máxima y promedio
- Tipo de vuelo: lineal, orbital, waypoints, manual, panorámica, hyperlapse, etc.
- Coordenadas geográficas (GPS del celular, tocando el mapa o leídas de las fotos del drone)
- Índice **KP (0 a 9)** con consulta automática a NOAA
- Cantidad de satélites
- **Novedades detectadas** con tipo, gravedad, descripción y fotos, y botón para **notificar** por WhatsApp, email o compartir con fotos
- Imágenes aéreas del vuelo

## Importar vuelos del RC 2
1. Conectá el RC 2 encendido a la PC por USB-C ("Transferencia de archivos").
2. Abrí `Android/data/dji.go.v5/files/FlightRecord` y copiá los `DJIFlightRecord_….txt`.
3. Subilos a [PhantomHelp Log Viewer](https://www.phantomhelp.com/LogViewer/Upload/) o [Airdata](https://app.airdata.com) y descargá el CSV.
4. En la app: **Importar** → elegí los CSV (varios a la vez).

Se completan solos: fecha, hora de inicio y fin, duración, altura máxima, distancias, velocidades, batería, satélites,
coordenadas, recorrido en el mapa, índice KP de esa fecha y un tipo de vuelo estimado (lineal / orbital).
También acepta los CSV del programa `dji-log-parser`.

## Informes
- **Informe por vuelo** listo para imprimir o guardar en PDF (con mapa, novedades, fotos y firma)
- **Informe general** por período y tipo de vuelo, con totales
- Exportación a **Excel (CSV)**

## Dónde se guardan los datos
Todo queda **en el dispositivo** (en el navegador). No se sube nada a internet.
Usá **Ajustes → Descargar copia** seguido y guardá el archivo en Google Drive.
Con ese mismo archivo podés pasar los vuelos del celular a la PC.

## Tip
En el celular, abrí la página y elegí **"Agregar a pantalla de inicio"** para tenerla como una app.
