# Candidato de producción 1.0.0 (27)

**Estado:** preparado, sin build. Este documento **no autoriza** ejecutar EAS, publicar ni cambiar EAS, Firebase o Play.

## Identidad del candidato

| Dato | Valor |
|---|---|
| Paquete | `com.afilianet.mobile` |
| versionName | `1.0.0` (`app.json`) |
| versionCode | **27** |
| Rama | `release/1.0.0-production` (PR #104, en borrador), base `694af8b` (vc26) |
| Perfil EAS | `production` (AAB, entorno EAS `production`) |

**Por qué 27:**
- Andrés confirmó el 2026-12-01 en Play Console que el versionCode más alto subido es **26**.
- El contador remoto de EAS da **26** (`eas build:version:get`, comprobado el 2026-12-01).
- El último build registrado en EAS es la vc26 (`3c3469cb`).
- El perfil usa `appVersionSource: remote` con `autoIncrement`, así que el build recibe contador + 1 = 27.
- No se fija el número a mano.

## Riesgo del contador compartido

El contador remoto es **uno por paquete**, no por perfil. Cualquier build de `com.afilianet.mobile` hecho antes del de producción **gasta el 27**: `store-beta*`, `demo-apk`, `staging`, `development*` e `internal`.
- **Hasta el build de producción, no se compila nada de `com.afilianet.mobile`.**
- Las pruebas de staging van por `com.afilianet.mobile.staging` (PR #105), que tiene su propio contador.

## Antes del build (cuando se autorice), en este orden

1. **Infra confirma por escrito** que `https://api.afilianet.mx` y `https://admin.afilianet.mx/join` responden con HTTPS. Entonces se hace el commit de `PRODUCTION_DECISIONS` en `scripts/check-build-env.mjs`.
2. **Entorno EAS `production` completo:**
   - `EXPO_PUBLIC_API_BASE_URL`;
   - `EXPO_PUBLIC_REFERRAL_LANDING_URL`;
   - `GOOGLE_SERVICES_JSON` del Firebase de producción;
   - sin Sentry ni PostHog.
3. **Comprobaciones locales:**
   - `npm run test:build-env`;
   - `npx tsc --noEmit`;
   - `npx eslint .`;
   - `npx jest`;
   - CI del PR.
4. **Contador, justo antes:** `npm run check:remote-version -- --expect-next 27`. Solo lectura; se detiene si el próximo número no es 27.
5. Build `production`, **solo con autorización explícita.**
6. **AAB:** `aabcheck_production.py <aab> <aab vc26> --version-code 27 --firebase-project <id>`. Ninguna FALLA.
7. Pista **interna** de Play y pruebas físicas F1–F10, antes de producción.

## App Links (`https://admin.afilianet.mx/join/`)

Decisión de Andrés (2026-12-01). **Asociados exclusivamente a `com.afilianet.mobile`.** La URL de aterrizaje elegida es `https://admin.afilianet.mx/join`.

**Mobile (este candidato):**
- `app.config.js` declara el intent filter `VIEW` con `autoVerify: true` para `https://{host de EXPO_PUBLIC_REFERRAL_LANDING_URL}/join/`, **solo** en el build de producción sin variante.
  - Staging, `store-beta*`, `.staging` y `.privacytest` no lo declaran.
  - La barrera exige que la página de aterrizaje termine exactamente en `/join`.
- `src/app/+native-intent.tsx` (`utils/referralLinks.ts`) recibe la URL completa, con la app cerrada o abierta:
  - `https://admin.afilianet.mx/join/{organización}/{código}` abre la pantalla de invitación de siempre. **No acepta nada:** la persona toca «Unirme con mi cuenta» o se registra.
  - Una liga de `staging-admin.afilianet.mx` (otro entorno) lleva a `join/otro-entorno`. No consulta, guarda ni acepta nada.
  - Cualquier otra HTTPS se ignora; con la app cerrada, arranca en el inicio.
- **Pegar una liga en «Tengo un código»:** una de otro entorno se rechaza con su propio mensaje.
- **Textos de la pantalla de otro entorno,** aprobados por Andrés (2026-12-01): «Esta liga no corresponde a esta app» / «Pide a quien te invitó la liga correcta para esta app.» / «Ir al inicio».

**Admin** (PR #156): sirve `/.well-known/assetlinks.json` solo en `admin.afilianet.mx`, sin sesión; staging-admin responde 404.
- Por decisión de Andrés lleva **una sola huella**: `AE:BC:78:CA:…:B8:9F`, la **clave de firma de la app** de Play App Signing. Andrés la confirmó en Play Console (registrado en Admin #156 `44a97e4` y en #279).
- La huella de la **clave de subida** de EAS (`5D:39:74:B9:…:20:CA`, verificada contra el certificado que firma el AAB de vc26) **no** está en el archivo.
- **Consecuencia:** un APK firmado solo con la clave de subida (instalado a mano o un build de EAS fuera de Play) no verifica App Links. La prueba en el dispositivo se hace **siempre con una instalación desde Play** (pista interna o cerrada).

**Comprobación del AAB:** `aabcheck_production.py` exige el App Link de `admin.afilianet.mx/join/` con `autoVerify` y que no aparezca `staging-admin`.

**Pruebas físicas** (cuando haya AAB en la pista interna y producción esté operativa):

| # | Caso | Esperado |
|---|---|---|
| L1 | `adb shell pm get-app-links com.afilianet.mobile` tras instalar **desde Play** (nunca un APK local: la huella de subida no está en `assetlinks.json`) | `admin.afilianet.mx: verified` |
| L2 | App cerrada, sin sesión: tocar la liga en Mensajes o WhatsApp | Abre la app (no el navegador) en la invitación; queda pendiente para «Ya tengo cuenta» o el registro |
| L3 | App cerrada, con sesión | La invitación con «Unirme con mi cuenta»; nada se acepta sin tocarlo |
| L4 | App abierta en otra pantalla | Navega a la invitación |
| L5 | Liga de `staging-admin` | Si se toca, abre el navegador, porque la app no la reclama. Si se pega en «Tengo un código», sale el mensaje de otro entorno |
| L6 | App de pruebas (`.staging`) instalada | Una liga de producción nunca abre la app de pruebas |

## Arranque con /me en 503 temporal

Autorizado por Andrés (2026-12-01); decisión D-P26 de #279.

**Cuándo aplica:** solo al restaurar la sesión y al recuperarla, y solo después de superar la comprobación de origen. Si `/me` responde **503**:
- **La sesión se conserva**, pero no se envía nada con ella. El cliente de la API no lleva token, y no corren ni la sincronización ni push.
- **El perfil guardado solo se muestra si es de este mismo token** (por su hash) y de este servidor. Si no lo hay, el estado sigue siendo recuperable y no se inventan datos.
- **La pantalla dice** «El servicio no está disponible temporalmente», con «Reintentar». Todos los textos están aprobados por Andrés (2026-12-01):
  - con perfil válido: «La sesión de {nombre} está guardada en este teléfono.»; sin perfil válido: «Tu sesión está guardada en este teléfono.»;
  - pendientes: «1 registro guardado espera sincronización.» o «{N} registros guardados esperan sincronización.».
- **El conteo solo incluye registros de esa cuenta y ese servidor que de verdad esperan sincronización:** registros asistidos no bloqueados, y respuestas cuyas respuestas o audio siguen por enviar.
  - No cuenta bloqueados, audio rechazado, otra cuenta, otro servidor ni origen sin confirmar.
  - Si el conteo es cero, o no hay perfil válido, la línea se omite.
- Nunca se presenta como falta de internet.
- **«Reintentar»** vuelve a consultar `/me`:
  - si responde bien, la app sigue sin reiniciarse;
  - si responde 401, cierra la sesión como siempre;
  - si sigue en 503, no cambia nada.
  - Un doble toque es una sola consulta. **Nada reintenta solo.**

**No cambia:**
- el 401 y el 403;
- otros 5xx;
- un 503 de SMS, KYC o cualquier otra llamada con la sesión ya abierta.

**Pruebas** (`AuthProvider.serviceUnavailable.test.tsx`):
- perfil válido, sin perfil, perfil de otro token y sesión de otro entorno;
- 503 persistente, con 10 minutos sin reintentos;
- recuperación sin reiniciar y 401 al reintentar;
- doble toque: una sola consulta y una sola recuperación;
- 403, 502 y 503 de SMS sin cambio.

## Ubicación: solo aproximada (Play pide justificar ACCESS_FINE_LOCATION)

**Hechos verificados (2026-12-01):**
- **vc26** (AAB `e9c901ac…`): targetSdk 36. Declara `ACCESS_COARSE_LOCATION` **y** `ACCESS_FINE_LOCATION`, las dos del plugin `expo-location`.
- **Candidato 27:** el mismo React Native (`targetSdk = "36"` en `node_modules/react-native/gradle/libs.versions.toml`). Con este cambio declara solo `ACCESS_COARSE_LOCATION`. El targetSdk real se confirma con `aabcheck_production.py` en el AAB.
- **Uso en la app** (`src/utils/geolocation.ts`):
  - una sola posición, en primer plano, durante la verificación de identidad (propia o asistida);
  - opcional, con «Continuar sin ubicación»;
  - `Accuracy.Balanced`; sin `watchPosition`, sin segundo plano y sin geocodificación.
- **API** (API-70, solo lectura, main `97efbda`):
  - un único `POST …/steps/{step}/geolocation` del paso `identity_document`, solo de inserción, que no cambia el estado del caso;
  - **ninguna** regla usa la precisión: sin umbral, geocerca, sección ni cruce con el domicilio;
  - acepta `accuracy_meters` de 0 a 100 000 m.
- **Admin:** la muestra al revisor (coordenadas, «Precisión aproximada» en m, mapa y colonia/CP aproximados). Ninguna regla de aprobación la usa.

**Conclusión:** la función se conserva con ubicación aproximada y la verificación de identidad no pierde ninguna regla.
- Con la aproximada (unos 1–3 km), el municipio y el estado siguen siendo útiles, pero la colonia y el CP dejan de ser fiables.
- Admin debería indicarlo o dibujar el radio de precisión, porque ya recibe los metros. Lo decide Andrés con Admin.

**Cambio:** `app.config.js` bloquea `ACCESS_FINE_LOCATION` en los builds de tienda y en producción, y conserva `ACCESS_COARSE_LOCATION`.
- `expo-location` pide las dos. Android, sin la precisa declarada, solo ofrece la aproximada, y `granted` refleja la aproximada (`getForegroundPermissionsAsync` en `LocationModule.kt`).
- La captura informa su precisión real en metros.
- Sin cambios: el código de captura, los textos y el carácter opcional.
- **Pruebas:**
  - `app-config`: tienda y producción bloquean la precisa y conservan la aproximada;
  - `geolocation.test.ts`: un permiso aproximado captura una posición con su precisión, y la negativa sigue siendo opcional.
- **Prueba física pendiente:** en Android 12+ el diálogo solo ofrece «Aproximada», la captura llega y Admin muestra la precisión en metros.

**Play:**
- La declaración de `ACCESS_FINE_LOCATION` es obligatoria desde el 27-01-2027 para toda app que la pida, sin importar el targetSdk.
- El botón de ubicación es obligatorio para las apps con targetSdk 37+ que pidan la precisa para acciones puntuales.
- **Con este cambio, la 27 no pide `ACCESS_FINE_LOCATION`:** no necesita esa declaración ni el botón.
- Mientras la vc26 siga activa en Alpha, Play mantiene la petición. La respuesta está en la nota `ubicacion-play-2026-12-01.md`.
- **Seguridad de los datos:** cuando no quede ninguna versión activa con la ubicación precisa, la ubicación pasa a declararse como **aproximada**.

## Qué incluye el candidato

**Sobre vc26:**
- **Aislamiento de servidor:** la sesión y los pendientes de staging nunca llegan a producción. Si el servidor no puede comprobarse, no se restaura nada y se ofrece «Reintentar».
  - Una vc26 sin marcador con la limpieza a medias se termina de limpiar antes de confirmar producción.
- **Aviso de pendientes de otro entorno:** solo con números.
- **Textos aprobados** por Andrés (2026-12-01):
  - «No pudimos comprobar la sesión guardada» / «Por seguridad, no abrimos la sesión anterior. Tus registros pendientes siguen guardados en este teléfono.» / «Reintentar».
  - «Hay registros pendientes de la versión de pruebas» y su texto.

**Alcance del primer lanzamiento (decidido por Andrés, 2026-12-04):**
- **Entran:** SMS, encuestas con audio, módulo electoral, escenarios simulados, afiliación y KYC.
- **Quedan fuera:** comercio y finanzas (`releaseFeatures.commerce=false`, sin cambios).
- **En Mobile:**
  - el perfil `production` enciende las encuestas con datos reales del servidor (`EXPO_PUBLIC_SURVEYS_PREVIEW=1`, `EXPO_PUBLIC_SURVEYS_SOURCE=api`) y la barrera exige exactamente eso;
  - el AAB conserva `RECORD_AUDIO` y `MODIFY_AUDIO_SETTINGS`, y sigue bloqueando `ACCESS_FINE_LOCATION`;
  - WhatsApp sigue apagado; el código se pide por SMS.
- **El módulo electoral y los escenarios simulados** viven en la API, el Admin y un consumidor en el servidor. Mobile no tiene nada que mostrar ni consumir.
- **Audio en el teléfono:** cifrado, como máximo 300 MB por cuenta y organización, y se borra cuando el servidor confirma que lo recibió. La retención en el servidor (`SURVEY_AUDIO_RETENTION_DAYS`) la fija la API en #279.
- **Play:** «Audio» se mantiene en Seguridad de los datos. Ya no se quita tras el corte.
- **Grabación cortada por el sistema:** si la app se cierra mientras graba, el archivo sin cifrar que deja expo-audio en la caché (`Audio/` en Android, `ExpoAudio/` en iOS) se borra al siguiente arranque, antes de que pueda empezar otra grabación (`src/features/surveys/orphanRecordings.ts`). Las respuestas del borrador no se tocan; ese audio no se recupera.
- **Subida de audio sin duplicados ni reintentos sin fin** (contrato de API-70, 2026-12-04):
  - si los bytes llegaron pero se perdió la confirmación, el siguiente intento solo confirma ese mismo id de audio; no abre otra sesión ni vuelve a subir;
  - si una sesión responde `status: "uploaded"` (API #206, en borrador), no se sube nada: ya está en el servidor;
  - `verification_failed` u `object_not_found`: un solo reintento con sesión nueva; si vuelve a fallar, el audio queda rechazado y se conserva en el teléfono; las respuestas ya llegaron;
  - `audio_already_uploaded`: rechazado al momento, sin bucle.
- **SMS apagado al pedir otro código para el número pendiente:** se muestra «Por ahora no podemos enviar mensajes SMS. Inténtalo más tarde.», no «no se guardó el número», porque ese número sí sigue guardado como pendiente.
- **Aviso de SMS (API #215):**
  - **estado:**
    - **integración técnica autorizada por Andrés** (2026-12-07);
    - **validación jurídica del texto pendiente.** No está aprobado jurídicamente; si la revisión cambia el texto, API publica una versión nueva y la app la muestra desde el endpoint;
    - mensaje de «no se pudo mostrar el aviso» conservado por Andrés (2026-12-07);
  - se muestra en la misma pantalla y antes del botón de toda acción que envía un SMS:
    - registro con celular (directo y con invitación);
    - verificación del celular (envío y reenvío);
    - recuperación por celular (envío y reenvío);
    - alta o cambio de celular (envío y reenvío al número pendiente);
  - texto y versión acordados con API (`2026-12-07.1`) incluidos en la app (`src/features/sms/smsNotice.ts`);
  - al abrir la pantalla se consulta `GET /api/v1/auth/sms-notice`, que es público. Si responde un aviso válido, se muestra en lugar del incluido y se guarda en caché por servidor y versión.
    - Si falla, se usa el de la caché y, si no hay, el incluido. El registro nunca espera esa respuesta.
  - es informativo: no hay nada que aceptar y la app no envía ninguna aceptación, versión ni marca a la API;
  - el enlace «Aviso de privacidad» abre `https://afilianet.mx/privacidad`;
  - si no se puede mostrar ningún aviso, solo se bloquea el envío del SMS, con «No pudimos mostrar el aviso sobre el SMS, así que no enviamos ningún código. Inténtalo de nuevo.» y «Reintentar». El correo sigue funcionando.
    - Como el texto incluido es válido, en la práctica este caso no ocurre;
  - con WhatsApp apagado en producción, el aviso se muestra solo para el canal SMS.
