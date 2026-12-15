@echo off
title Bitacora de Vuelo - Importar vuelos del RC 2
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Importar-vuelos-RC2.ps1" %*
echo.
pause
