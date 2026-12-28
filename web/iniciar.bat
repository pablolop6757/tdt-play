@echo off
title TDT Play
cd /d "%~dp0"

echo ========================================================
echo   TDT Play - Television en directo (Developed by Pablo.L)
echo ========================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
    echo [ERROR] No se encontro Node.js en el sistema.
    echo Instala Node.js desde https://nodejs.org/
    pause
    exit /b 1
)

echo [INFO] Iniciando TDT Play en http://localhost:3050 ...
echo [INFO] Pulsa Ctrl+C en esta ventana para cerrar.
echo.

start "" cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:3050"

node server.js

if errorlevel 1 (
    echo.
    echo [ERROR] El servidor finalizo con un error.
    pause
    exit /b 1
)
