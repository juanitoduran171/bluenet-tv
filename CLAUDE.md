# BLUEnet TV — contexto para Claude Code

App de TV para clientes de BLUEnet (ISP en Cuenca, Ecuador) sobre un panel **Xtream Codes clásico**
(`player_api.php`). Usuario final = público general: **nunca mostrar el servidor ni detalles técnicos**
en la UI normal. Todo el texto de la app está en español.

## Estructura
- `app/` — **Android** (Java, sin Kotlin, UI construida en código, sin XML de layouts). Dos apps (flavors
  `plataforma`), instalables a la vez y con la misma firma:
  - `tv` — Android TV (`ec.net.blue.tv`, "BLUEnet TV"): actividades en `src/tv`.
  - `movil` — celulares en vertical (`ec.net.blue.tv.movil`, "BLUEnet TV Móvil"): actividades `Mobile*` en
    `src/movil` (pestañas abajo TV en vivo/Películas/Series/Cuenta, categorías en fila, reproductor con el video
    arriba y la lista debajo; al girar o con el botón, pantalla completa).
  - `src/main` es lo compartido (cliente Xtream, sesión, login, control parental, `SoftwareDecoding`).
    `Flavor.HOME` / `Flavor.MOBILE` dicen qué pantalla abrir tras el login.
  - Reproductor: ExoPlayer (Media3 1.11.1) + `org.jellyfin.media3:media3-ffmpeg-decoder` (audio AC3/MP2/DTS) +
    `io.github.anilbeesetti:nextlib-media3ext` (VIDEO por software, solo si el usuario activa "Decodificación por
    software" en Cuenta; necesario para canales MPEG-2 en celulares: Android solo habilita su MPEG-2 en TV).
  - Servidor fijo en `Config.SERVER`. Versión actual 2.16 (versionCode 19).
  - Firma: `app/bluenet.keystore`, alias `bluenet`, clave `bluenet2026`. Usar SIEMPRE esta llave.
- `vega/` — **Vega OS / Fire TV** (React Native 0.83, SDK Vega 2.0.x, `manifest.toml` con min/target OS 2.0).
  - Reproductor W3C (`@amazon-devices/react-native-w3cmedia`), en vivo como MPEG-TS directo (`.ts`).
  - Red: `@amazon-devices/keplerscript-netmgr-lib`; almacenamiento: async-storage de amazon-devices.
  - Navegación propia por pila en `src/App.tsx` (pantallas en `src/screens`, lógica en `src/lib`).
- `tizen/` — **TV Samsung (Tizen)**, app web (TypeScript sin framework, `esbuild` → `app/js/app.js`).
  - Reutiliza de Vega `xtream.ts`, `adult.ts` y `sha256.ts` (imports `../../vega/src/lib/...`); sesión y control
    parental en `localStorage` (`src/store.ts`). Video con AVPlay (`src/player.ts`), que dibuja DETRÁS de la página:
    mientras se reproduce, `body.playing` oculta las pantallas de atrás (si no, solo se oye el audio).
  - Probar en la PC: `python3 tizen/dev_server.py` y abrir `http://localhost:8765/index.html?server=local`
    (API simulada de `tools/mock_xtream.py`; el video solo funciona en TV/emulador).
  - Instalable: `tizen/build_wgt.sh` → `tizen/BLUEnet-TV.wgt` firmado con el perfil "BLUEnet". Los TV Samsung (y el
    emulador Tizen 10) exigen certificado de Samsung con el DUID de cada TV: `samsung_cert.py login` (la persona inicia
    sesión con su cuenta Samsung en el navegador) y `samsung_cert.py create --duid <DUID> [--duid ...]`.
    Se firma con la cuenta Samsung de la EMPRESA (`--cuenta bluenet`, por defecto; perfil "BLUEnet") para publicar en
    la tienda (Seller Office); la cuenta personal de las primeras pruebas quedó como `--cuenta personal`.
    Claves y contraseñas en `~/tools/tizen-studio-data/keystore/samsung/bluenet` (fuera del repo); el certificado de
    AUTOR no debe perderse ni cambiarse (si cambia, los TV no aceptan la actualización). Vence en dic 2027.
  - Herramientas: `~/tools/tizen-studio` (CLI `tools/ide/bin/tizen`, `tools/sdb`, emulador `tools/emulator/bin/em-cli
    launch -n T-samsung-10.0-x86_64`, DUID con `sdb shell 0 getduid`). TV real: Apps → 12345 → Developer mode con la IP
    de la PC, luego `sdb connect <ip-tv>`.
- `tools/` — `mock_xtream.py` (servidor Xtream simulado) y pruebas JVM del cliente Java.

## Funciones (ambas plataformas)
Login (usuario/contraseña, "Mostrar contraseña", mensajes amigables: un 403/5xx del panel = "Contraseña
incorrecta o error del servicio"), TV en vivo / Películas (ficha antes de reproducir en Android) / Series
(temporadas y episodios), búsqueda, control parental para categorías de adultos (PIN SHA-256 con sal, se
bloquea al salir de la app, recuperación con la clave de la cuenta), OK en vivo abre la lista de canales,
↑↓ cambia canal, reanuda el último canal al abrir, red visible (Wi-Fi/cable/ninguna) en login, pie del
menú y errores para soporte, modo técnico oculto (7 toques al logo).
Navegación del menú: al volver a categorías el cursor va a la categoría elegida; → siempre va al contenido;
desde el contenido ↑ no sube a la barra (se llega desde la primera categoría o con ATRÁS; otro ATRÁS sale).
Guía (EPG): `get_short_epg` por canal, en segundo plano y solo para los canales a la vista (sin pantalla de carga;
`Epg.java`, `vega/src/lib/epg.ts`, `tizen/src/epg.ts`). Listas: Android TV muestra el actual y dos siguientes
separados con `|`; móvil, Vega y Samsung solo el actual (por espacio). Barra del reproductor en vivo: "Ahora" (horario
aparte, siempre completo), descripción, avance y "Después".
TV apagada: en vivo, si el equipo pasa a segundo plano se vuelve al menú; tras 4 h sin tocar el control
aparece "¿Sigues viendo?" y a los 60 s vuelve al menú.

## Compilar
- Android: `./gradlew assembleRelease` (ambas apps; o `assembleTvRelease` / `assembleMovilRelease`). CI
  `.github/workflows/build.yml` publica `BLUEnet-TV.apk`, `BLUEnet-TV-Movil.apk` y el log en la rama `builds`.
- Compilar en esta PC: `JAVA_HOME=~/tools/jdk ANDROID_HOME=~/tools/android-sdk ./gradlew assembleMovilRelease`;
  probar en celular con `~/tools/android-sdk/platform-tools/adb install -r app/build/outputs/apk/movil/release/*.apk`.
  En Xiaomi/POCO: activar "Instalar vía USB" y, si la rechazó una vez, quitarla de su lista de bloqueadas.
- Vega: `cd vega && npm install && npm run build:app` → `.vpkg` en `vega/build/<arch>-release/`
  (x86_64 = emulador, armv7 = Fire TV Stick). CI `vega-build.yml` publica en la rama `builds-vega`.
- Vega CLI útil:
  - `vega virtual-device start --timeout 180` / `vega virtual-device stop`
  - `vega device install-app -p <archivo.vpkg>` ; `vega device launch-app -a ec.net.blue.tv.main`
  - Registros: `vega device start-log-stream` (mucho ruido del emulador: stem-init, servicergrd,
    acr_core_dump no son de la app) o `vega exec vda shell "loggingctl log -f"`.
  - Para iterar rápido en el emulador: `npm run build:debug` y Metro (`npm start`).

## Estado actual (diciembre 2026)
- Android: funcionando bien en equipos reales (canales, películas, series).
- Móvil: probado en POCO X7 Pro (Android 17). En celulares con ROM no oficial (p. ej. Redmi Note 9S con RisingOS)
  el decodificador de video Qualcomm puede fallar; el reproductor móvil pasa solo al de software del sistema.
  Con targetSdk 36 hay que registrar ATRÁS con `OnBackInvokedCallback` (`MobileUi.routeBack`).
- Vega: arranca y reproduce canales, películas y series en Fire TV Stick real (Vega OS 2.1).
  - Causa del fallo de arranque: versión de `@amazon-devices/react-native-async-storage` (usar `~2.1.9000000001`).
  - `manifest.toml` necesita los `wants.service` del reproductor (media.*, audio.*, mediabuffer, mediatransform,
    kepler.media_resource_manager), `net_manager`/`net-info` y `[network-traffic-policy.cleartext]` para el HTTP del panel.
  - En el emulador las películas pueden fallar por códecs; probar en el Stick.
  - Cortes de red: `PlayerScreen` vigila que avancen tiempo y cuadros de video (`getVideoPlaybackQuality`);
    si se congela o queda solo audio, crea un reproductor nuevo y reconecta (1, 2, 4 s y luego cada 5 s).
  - Películas MKV: el reproductor del sistema rechaza el salto (GStreamer `Seek failed`) y MSE tampoco sirve
    (descarta los cuadros B). La app no ofrece ← → en MKV y muestra un aviso. Arreglo real: convertir a MP4 en el
    servidor (`ffmpeg -i x.mkv -map 0:v -map 0:a -c copy -movflags +faststart x.mp4`).
  - DERECHA desde una categoría: Vega a veces ignora `nextFocusRight` y el cursor se queda en la categoría;
    `HomeScreen` lo detecta (200 ms después sigue fuera del contenido) y lleva el foco con `requestTVFocus`.
  - Resaltado en listas (FlatList): Vega a veces aplica un cambio de fondo a la fila equivocada al desplazarse;
    el resaltado va en una vista con `key` según el foco (se recrea en vez de recolorearse).
  - Capturas y teclas para probar sin tocar el control: `vega exec vda shell "inputd-cli button_press KEY_DOWN"`,
    `vega exec vda shell "gwsi-tool-screenshooter2 /tmp/shot.png"` y `vega device copy-from --source /tmp/shot.png --destination .`
  - El nombre de la red Wi-Fi no está disponible en Vega (permiso restringido): solo se muestra la señal.
  - Subir `build-number` en `manifest.toml` en cada envío a Live App Testing (actual: 16).
- Icono: logotipo sin el anillo blanco, sobre fondo azul `#016FA5` (Android y Vega).
- El servidor real (catv.blue.net.ec) solo es accesible desde la red del usuario; probar con cuenta de prueba
  que él proporcione (no guardar credenciales en el repo).
