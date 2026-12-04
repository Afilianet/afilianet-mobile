# Staging como app propia: `com.afilianet.mobile.staging`

**Decisión de Andrés (2026-12-01):**
- `com.afilianet.mobile` queda **solo para producción**: la app de Google Play.
- `com.afilianet.mobile.staging` es la app de **pruebas**.

Este documento describe la configuración del repositorio y lo que falta fuera de él. **No autoriza** builds de EAS, cambios en Firebase o Play, ni la sustitución de credenciales push.

## Identidad de cada app

| | Producción | Pruebas |
|---|---|---|
| Paquete | `com.afilianet.mobile` | `com.afilianet.mobile.staging` |
| Nombre en el lanzador | Afilianet | **Afilianet Pruebas** |
| Esquema de enlaces | `afilianetmobile` | `afilianetpruebas` |
| Icono | Fondo de marca | Mismo frente, fondo **ámbar** `#F2B94B` (`warning.base`) |
| Etiqueta en pantalla | Ninguna | «**PRUEBAS**» en la esquina superior de cada pantalla (`EnvironmentRibbon`) |
| API | `https://api.afilianet.mx` (bloqueada hasta que Infra la confirme) | `https://staging-api.afilianet.mx` |
| Página de referidos | `https://admin.afilianet.mx/join` (idem) | `https://staging-admin.afilianet.mx/join` (valor por defecto de staging) |
| Perfil EAS | `production` (AAB, entorno EAS `production`) | `staging-apk` (APK interno, entorno EAS `preview`, `APP_VARIANT=staging`) |
| Distribución | Google Play | APK interno, **sin ficha en Play** |
| Firebase | Proyecto de producción (por crear) | `afilianet-mx` (el actual) |
| versionCode de EAS | Secuencia de `com.afilianet.mobile` (va por 26) | Secuencia propia; empieza en 1 |
| Almacén de claves | El actual (subida `5d3974b9…`, Play App Signing) | Nuevo, lo genera EAS en el primer build |

**Cómo se elige:** `APP_VARIANT=staging`, desde el `env` del perfil, nunca por el nombre del perfil. Así eas-cli resuelve el mismo paquete al consultar credenciales y versionCode (`app.config.js`).

**Barrera (`scripts/check-build-env.mjs`):**
- `APP_VARIANT=staging` solo y siempre con `staging-apk`;
- ningún otro perfil, incluido `production`, puede llevarlo;
- `staging-apk` exige la API de staging, WhatsApp apagado, Sentry apagado y DSN `disabled`, y no admite `SENTRY_AUTH_TOKEN`.

## Por qué hacen falta dos paquetes

Comprobado el 2026-12-01 en solo lectura:
- eas-cli guarda **una** clave FCM V1 por identificador de aplicación (`androidAppCredentials(filter: { applicationIdentifier })` → `googleServiceAccountKeyForFcmV1`). No hay una por perfil ni por entorno.
- Expo exige que la clave y el `google-services.json` del build sean del mismo proyecto Firebase (mismo sender ID).
- Hoy `com.afilianet.mobile` tiene la clave de `afilianet-mx`, el mismo proyecto que lleva el AAB de vc26.
- **Conclusión:** con un solo paquete no pueden coexistir un Firebase de producción y uno de pruebas.
- **Ventaja adicional:** un paquete distinto tiene almacenamiento privado propio, así que staging y producción no comparten sesión, tokens ni pendientes.

## Dependencias externas (ninguna está hecha; se autorizan aparte)

Por orden:

| # | Dónde | Qué | Quién |
|---|---|---|---|
| 1 | **Firebase** `afilianet-mx` | Registrar la app Android `com.afilianet.mobile.staging` y descargar el `google-services.json`, que ya incluye los dos paquetes | Andrés |
| 2 | **EAS, entorno `preview`** | Sustituir `GOOGLE_SERVICES_JSON` (variable de archivo, secreta) por el de 1. Los perfiles `store-beta*` siguen compilando, porque el archivo trae los dos paquetes | Andrés |
| 3 | **EAS, credenciales de `com.afilianet.mobile.staging`** | Asignar la clave FCM V1 de `afilianet-mx` (`eas credentials` → Android → Google Service Account → FCM V1). Puede ser la misma cuenta de servicio que ya usa `com.afilianet.mobile` | Andrés |
| 4 | **EAS, almacén de claves de `.staging`** | Lo genera EAS en el primer build de `staging-apk`. Conviene descargar un respaldo cifrado | Andrés |
| 5 | **Expo push** | Nada nuevo: la API de staging envía por Expo con su `EXPO_ACCESS_TOKEN`, y Expo elige la clave por el paquete del token | — |
| 6 | **API de staging** | Al cortar Alpha, dar de baja los tokens push de `com.afilianet.mobile` que tenga registrados | API |
| 7 | **Producción** (aparte, ver #104) | Firebase de producción para `com.afilianet.mobile`, su `GOOGLE_SERVICES_JSON` en el entorno EAS `production`, y **sustituir la clave FCM V1 de `com.afilianet.mobile` solo en el corte** | Andrés |

**Efecto de 7:** cuando se sustituya la clave de `com.afilianet.mobile`, los avisos push a la vc26 de Alpha dejan de llegar. Por eso se hace en el corte, no antes.

## Qué no cambia

- **Los perfiles `store-beta`, `store-beta-apk`, `store-beta-surveys` y `demo-apk`:** siguen como están y generan `com.afilianet.mobile` contra staging. Tras el corte **no deben volver a usarse para Alpha** ni para nada que vaya a Play.
- **El aislamiento de #104:** sigue siendo necesario para los teléfonos que ya tienen la vc26 de staging en `com.afilianet.mobile`.

## Qué implica para los testers

- **Es otra app:** «Afilianet Pruebas» se instala junto a la de Play, no encima.
- **Los datos no pasan de una a otra:** sesión, pendientes y preferencias. Android aísla el almacenamiento de cada paquete.
- Los pendientes de staging que queden en `com.afilianet.mobile` se tratan según #104: no se envían a producción, se conservan y se avisa con el número de cada tipo.

## Comprobación antes de repartir un APK de staging (cuando se autorice el build)

- `npx expo config --type public` con el perfil `staging-apk` debe dar:
  - `name`: «Afilianet Pruebas»;
  - `android.package`: `com.afilianet.mobile.staging`;
  - `adaptiveIcon.backgroundColor`: `#F2B94B`.
- En el APK:
  - paquete `.staging`;
  - Firebase `afilianet-mx`;
  - API `staging-api.afilianet.mx`;
  - ningún origen de producción.
- **En el teléfono:**
  - el nombre y el icono ámbar en el lanzador;
  - la etiqueta «PRUEBAS» en cada pantalla;
  - un aviso push de prueba enviado desde la API de staging.
