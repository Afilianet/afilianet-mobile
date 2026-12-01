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

## Qué incluye el candidato

**Sobre vc26:**
- **Aislamiento de servidor:** la sesión y los pendientes de staging nunca llegan a producción. Si el servidor no puede comprobarse, no se restaura nada y se ofrece «Reintentar».
  - Una vc26 sin marcador con la limpieza a medias se termina de limpiar antes de confirmar producción.
- **Aviso de pendientes de otro entorno:** solo con números.
- **Textos aprobados** por Andrés (2026-12-01):
  - «No pudimos comprobar la sesión guardada» / «Por seguridad, no abrimos la sesión anterior. Tus registros pendientes siguen guardados en este teléfono.» / «Reintentar».
  - «Hay registros pendientes de la versión de pruebas» y su texto.

**Alcance:** el perfil `production` hoy deja fuera encuestas y audio, WhatsApp y comercio. **Las exclusiones funcionales no están aprobadas.** Cambiar cualquiera de ellas modifica la barrera o el código y requiere repetir las comprobaciones.
