# BLUEnet TV — contexto para Claude Code

App de TV para clientes de BLUEnet (ISP en Cuenca, Ecuador) sobre un panel **Xtream Codes clásico**
(`player_api.php`). Usuario final = público general: **nunca mostrar el servidor ni detalles técnicos**
en la UI normal. Todo el texto de la app está en español.

## Estructura
- `app/` — **Android TV / teléfonos** (Java, sin Kotlin, UI construida en código, sin XML de layouts).
  - Reproductor: ExoPlayer (Media3 1.11.1) + `org.jellyfin.media3:media3-ffmpeg-decoder` (audio AC3/MP2/DTS).
  - Servidor fijo en `Config.SERVER`. Versión actual 2.3 (versionCode 6).
  - Firma: `app/bluenet.keystore`, alias `bluenet`, clave `bluenet2026`. Usar SIEMPRE esta llave.
- `vega/` — **Vega OS / Fire TV** (React Native 0.83, SDK Vega 2.0.x, `manifest.toml` con min/target OS 2.0).
  - Reproductor W3C (`@amazon-devices/react-native-w3cmedia`), en vivo como MPEG-TS directo (`.ts`).
  - Red: `@amazon-devices/keplerscript-netmgr-lib`; almacenamiento: async-storage de amazon-devices.
  - Navegación propia por pila en `src/App.tsx` (pantallas en `src/screens`, lógica en `src/lib`).
- `tools/` — `mock_xtream.py` (servidor Xtream simulado) y pruebas JVM del cliente Java.

## Funciones (ambas plataformas)
Login (usuario/contraseña, "Mostrar contraseña", mensajes amigables: un 403/5xx del panel = "Contraseña
incorrecta o error del servicio"), TV en vivo / Películas (ficha antes de reproducir en Android) / Series
(temporadas y episodios), búsqueda, control parental para categorías de adultos (PIN SHA-256 con sal, se
bloquea al salir de la app, recuperación con la clave de la cuenta), OK en vivo abre la lista de canales,
↑↓ cambia canal, reanuda el último canal al abrir, red visible (Wi-Fi/cable/ninguna) en login, pie del
menú y errores para soporte, modo técnico oculto (7 toques al logo).

## Compilar
- Android: `./gradlew assembleRelease`. CI `.github/workflows/build.yml` publica APK + log en la rama `builds`.
- Vega: `cd vega && npm install && npm run build:app` → `.vpkg` en `vega/build/<arch>-release/`
  (x86_64 = emulador, armv7 = Fire TV Stick). CI `vega-build.yml` publica en la rama `builds-vega`.
- Vega CLI útil:
  - `vega virtual-device start --timeout 180` / `vega virtual-device stop`
  - `vega device install-app -p <archivo.vpkg>` ; `vega device launch-app -a ec.net.blue.tv.main`
  - Registros: `vega device start-log-stream` (mucho ruido del emulador: stem-init, servicergrd,
    acr_core_dump no son de la app) o `vega exec vda shell "loggingctl log -f"`.
  - Para iterar rápido en el emulador: `npm run build:debug` y Metro (`npm start`).

## Estado actual (diciembre 2026) — TAREA PENDIENTE
- Android: funcionando bien en equipos reales (canales, películas, series).
- Vega: el `.vpkg` compila sin errores e instala (Live App Testing en Fire TV Stick 4K Select y en el
  emulador del SDK 2.0), pero **la app no arranca**: `launch-app` devuelve "Sending: pkg://ec.net.blue.tv.main"
  con código 0 y no aparece nada en pantalla. Todavía no se ha capturado el log del fallo.
  - Ojo: el SDK 0.24 no sirve (su emulador no tiene `/com.amazon.vega.os@IVega_2_0`); usar el 2.0.x.
  - Siguiente paso: capturar el log filtrado al lanzar la app, encontrar el error de arranque
    (sospechas: registro del componente `ec.net.blue.tv.main` en `index.js`/`app.json`, permisos del
    módulo de red, imports de `react-native-kepler`) y corregir; luego subir versión a Live App Testing
    (subir `build-number` en `manifest.toml` en cada envío).
- El servidor real (catv.blue.net.ec) solo es accesible desde la red del usuario; probar con cuenta de prueba
  que él proporcione (no guardar credenciales en el repo).
