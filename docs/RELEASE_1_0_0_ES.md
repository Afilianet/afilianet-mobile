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
- **Textos de la pantalla de otro entorno:** propuestos; los aprueba Andrés.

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

## Qué incluye el candidato

**Sobre vc26:**
- **Aislamiento de servidor:** la sesión y los pendientes de staging nunca llegan a producción. Si el servidor no puede comprobarse, no se restaura nada y se ofrece «Reintentar».
  - Una vc26 sin marcador con la limpieza a medias se termina de limpiar antes de confirmar producción.
- **Aviso de pendientes de otro entorno:** solo con números.
- **Textos aprobados** por Andrés (2026-12-01):
  - «No pudimos comprobar la sesión guardada» / «Por seguridad, no abrimos la sesión anterior. Tus registros pendientes siguen guardados en este teléfono.» / «Reintentar».
  - «Hay registros pendientes de la versión de pruebas» y su texto.

**Alcance:** el perfil `production` hoy deja fuera encuestas y audio, WhatsApp y comercio. **Las exclusiones funcionales no están aprobadas.** Cambiar cualquiera de ellas modifica la barrera o el código y requiere repetir las comprobaciones.
