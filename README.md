# TDT Play

Reproductor gratuito, local y limpio para ver la **TDT y radio de España en directo** desde tu ordenador, sin anuncios añadidos y con soporte para sesiones guardadas en canales privados.

**Developed by Pablo.L**

---

## Características

- **Señal directa en abierto (sin anuncios web ni registros)**: reproduce los canales públicos de TDT de España (La 1, La 2, 24h, Teledeporte, Clan, TPA Asturias, autonómicas, informativos, infantiles y radios) usando listas públicas oficiales de [TDTChannels](https://www.tdtchannels.com/) mediante `hls.js` y un proxy local anti-CORS.
- **Modo ventana dedicada con sesión guardada**: los canales privados que requieren inicio de sesión o DRM oficial (Atresplayer, Mediaset Infinity, etc.) se abren en una ventana limpia de aplicación sin pestañas ni barra de direcciones (Microsoft Edge `--app` con perfil persistente propio), recordando tu inicio de sesión para siempre.
- **Experiencia tipo Smart TV**:
  - Categorías, buscador instantáneo y **Favoritos ⭐** persistentes.
  - Cambio rápido de señal (`Señal 1`, `Señal 2` con salto automático si una falla) y selector de calidad.
  - **Ventana flotante (Picture-in-Picture)** y zapping con teclado (`↑` / `↓`, `M` silenciar, `Esc` cerrar).
- **Doble formato**:
  - **Versión web casera** (`web/iniciar.bat`): Node.js puro sin dependencias externas.
  - **App de escritorio Windows** (`desktop/`): instalador `.exe` profesional con icono propio `TV` y servidor oculto en segundo plano.

---

## Privacidad y Licencia

- 100% local (`127.0.0.1`), sin telemetría ni servidores externos propios.
- No incluye ni facilita contenido de pago ni elusión de DRM: solo reproduce señales públicas en abierto y enlaces oficiales de emisión.
- Licencia [MIT](LICENSE).
