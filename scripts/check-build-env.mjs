import { pathToFileURL } from "node:url";

// The disposable API of the physical privacy test (Tailscale, tailnet only). Never staging.
export const PRIVACY_TEST_ORIGIN = "https://andres-desk.tail7be8f8.ts.net";

// Production values decided by Andrés and confirmed IN WRITING by Infra (certificate issued,
// HTTPS answering, service running): Infra, 2026-12-11. Never change them without a new
// confirmation; a production build with any other origin or landing fails.
export const PRODUCTION_DECISIONS = Object.freeze({
  apiOrigin: "https://api.afilianet.mx",
  referralLandingUrl: "https://admin.afilianet.mx/join",
});

export function validateBuildEnvironment(env, decisions = PRODUCTION_DECISIONS) {
  const errors = [];
  const appEnv = env.EXPO_PUBLIC_APP_ENV;
  const expected = { production: "production", staging: "staging", "development-staging": "staging", "store-beta": "staging", "store-beta-apk": "staging", "store-beta-surveys": "staging", "demo-apk": "staging", "staging-apk": "staging", "privacy-test-apk": "internal", internal: "internal", development: "development" };
  if (!["development", "internal", "staging", "production"].includes(appEnv)) {
    errors.push("Define EXPO_PUBLIC_APP_ENV explícitamente.");
  }
  if (expected[env.EAS_BUILD_PROFILE] && expected[env.EAS_BUILD_PROFILE] !== appEnv) {
    errors.push("El entorno no corresponde al perfil de compilación.");
  }
  // Feature switches are read as exactly "1"/"0": anything else ("true", "yes") would be silently ignored.
  for (const name of ["EXPO_PUBLIC_SURVEYS_PREVIEW", "EXPO_PUBLIC_PHONE_WHATSAPP", "EXPO_PUBLIC_SENTRY_ENABLED"]) {
    if (env[name] !== undefined && !["0", "1"].includes(env[name])) {
      errors.push(`${name} solo admite "0" o "1".`);
    }
  }
  // A store build reaches outside testers: whether they see the surveys preview must be an explicit decision.
  if (["store-beta", "store-beta-apk", "store-beta-surveys", "demo-apk"].includes(env.EAS_BUILD_PROFILE) && env.EXPO_PUBLIC_SURVEYS_PREVIEW === undefined) {
    errors.push("store-beta debe decidir EXPO_PUBLIC_SURVEYS_PREVIEW (\"0\" o \"1\") explícitamente.");
  }
  // Where surveys come from: unset = sample data that never leaves the phone; "api" = the build's API.
  if (env.EXPO_PUBLIC_SURVEYS_SOURCE !== undefined && env.EXPO_PUBLIC_SURVEYS_SOURCE !== "api") {
    errors.push("EXPO_PUBLIC_SURVEYS_SOURCE solo admite \"api\" (o no definirse: datos de ejemplo).");
  }
  if (env.EXPO_PUBLIC_SURVEYS_SOURCE === "api" && env.EXPO_PUBLIC_SURVEYS_PREVIEW === "0") {
    errors.push("EXPO_PUBLIC_SURVEYS_SOURCE=\"api\" no tiene efecto con las encuestas apagadas (EXPO_PUBLIC_SURVEYS_PREVIEW=\"0\").");
  }
  // The demo build (2026-11-09) exists to answer real staging surveys: both switches, exactly.
  if (env.EAS_BUILD_PROFILE === "demo-apk" && (env.EXPO_PUBLIC_SURVEYS_PREVIEW !== "1" || env.EXPO_PUBLIC_SURVEYS_SOURCE !== "api")) {
    errors.push("demo-apk requiere EXPO_PUBLIC_SURVEYS_PREVIEW=\"1\" y EXPO_PUBLIC_SURVEYS_SOURCE=\"api\".");
  }
  // The closed-test AAB with real staging surveys (vc25): both switches, and never the WhatsApp code channel.
  if (env.EAS_BUILD_PROFILE === "store-beta-surveys") {
    if (env.EXPO_PUBLIC_SURVEYS_PREVIEW !== "1" || env.EXPO_PUBLIC_SURVEYS_SOURCE !== "api") {
      errors.push("store-beta-surveys requiere EXPO_PUBLIC_SURVEYS_PREVIEW=\"1\" y EXPO_PUBLIC_SURVEYS_SOURCE=\"api\".");
    }
    if (env.EXPO_PUBLIC_PHONE_WHATSAPP !== "0") errors.push("store-beta-surveys es un AAB de Play: requiere EXPO_PUBLIC_PHONE_WHATSAPP=\"0\".");
    if (env.APP_VARIANT) errors.push("store-beta-surveys es la misma app que la beta: sin APP_VARIANT.");
  }
  // Adopted (Andrés, 2026-12-01): staging as its own app (com.afilianet.mobile.staging), never the Play package. See docs/STAGING_PACKAGE_ES.md.
  if ((env.EAS_BUILD_PROFILE === "staging-apk") !== (env.APP_VARIANT === "staging")) {
    errors.push("APP_VARIANT=\"staging\" solo y siempre con el perfil staging-apk.");
  }
  if (env.EAS_BUILD_PROFILE === "staging-apk") {
    if (env.EXPO_PUBLIC_SURVEYS_PREVIEW === undefined) errors.push("staging-apk debe decidir EXPO_PUBLIC_SURVEYS_PREVIEW (\"0\" o \"1\") explícitamente.");
    if (env.EXPO_PUBLIC_PHONE_WHATSAPP !== "0") errors.push("staging-apk requiere EXPO_PUBLIC_PHONE_WHATSAPP=\"0\" hasta que se decida otra cosa.");
    if (env.SENTRY_AUTH_TOKEN) errors.push("staging-apk no debe recibir SENTRY_AUTH_TOKEN.");
  }
  if (env.EAS_BUILD_PROFILE === "demo-apk" && env.APP_VARIANT) {
    errors.push("demo-apk es la misma app que la beta: sin APP_VARIANT.");
  }
  // The store beta's privacy notice describes no diagnostics or analytics. This runs on the
  // EAS worker with the merged environment, so a DSN or key inherited from an EAS environment fails the build.
  if (["store-beta", "store-beta-apk", "store-beta-surveys", "demo-apk", "privacy-test-apk", "staging-apk", "production"].includes(env.EAS_BUILD_PROFILE)) {
    if (env.EXPO_PUBLIC_SENTRY_ENABLED !== "0") errors.push(`${env.EAS_BUILD_PROFILE} requiere EXPO_PUBLIC_SENTRY_ENABLED="0".`);
    // eas.json rejects empty values: "disabled" is the only accepted override of the environment's DSN.
    if (![undefined, "", "disabled"].includes(env.EXPO_PUBLIC_SENTRY_DSN)) errors.push(`${env.EAS_BUILD_PROFILE} requiere EXPO_PUBLIC_SENTRY_DSN ausente o "disabled".`);
    if (![undefined, "", "disabled"].includes(env.EXPO_PUBLIC_POSTHOG_API_KEY)) errors.push(`${env.EAS_BUILD_PROFILE} no debe incluir EXPO_PUBLIC_POSTHOG_API_KEY.`);
  }
  // The publishable profile: everything the MVP needs must be there, explicitly, or the build stops.
  // Nothing here supplies a value; each comes from eas.json or the EAS "production" environment.
  if (env.EAS_BUILD_PROFILE === "production") {
    // Surveys with audio are in the first release (Andrés, 2026-12-04): real server data only, never fixtures.
    if (env.EXPO_PUBLIC_SURVEYS_PREVIEW !== "1" || env.EXPO_PUBLIC_SURVEYS_SOURCE !== "api") {
      errors.push("production requiere EXPO_PUBLIC_SURVEYS_PREVIEW=\"1\" y EXPO_PUBLIC_SURVEYS_SOURCE=\"api\" (encuestas con audio en el primer lanzamiento).");
    }
    // SMS is the MVP channel; WhatsApp waits for API #79.
    if (env.EXPO_PUBLIC_PHONE_WHATSAPP === "1") errors.push("production no activa WhatsApp: el MVP usa SMS (API #79 sin fusionar).");
    if (env.SENTRY_DISABLE_AUTO_UPLOAD !== "true") errors.push("production requiere SENTRY_DISABLE_AUTO_UPLOAD=\"true\".");
    if (env.SENTRY_AUTH_TOKEN) errors.push("production no debe recibir SENTRY_AUTH_TOKEN mientras la telemetría esté apagada.");
    // Push on Android needs the Firebase configuration of com.afilianet.mobile.
    if (!env.GOOGLE_SERVICES_JSON) errors.push("production requiere GOOGLE_SERVICES_JSON (Firebase de com.afilianet.mobile) en el entorno EAS \"production\".");
    let landing;
    try {
      landing = new URL(env.EXPO_PUBLIC_REFERRAL_LANDING_URL);
    } catch {
      errors.push("production requiere EXPO_PUBLIC_REFERRAL_LANDING_URL: la página HTTPS pública de los enlaces de referido.");
    }
    if (landing) {
      if (landing.protocol !== "https:" || landing.username || landing.password || landing.search || landing.hash) {
        errors.push("EXPO_PUBLIC_REFERRAL_LANDING_URL debe ser HTTPS, sin credenciales ni parámetros.");
      }
      // App Links match "{path}/" (app.config.js): the landing is exactly the /join page.
      if (landing.pathname.replace(/\/+$/, "") !== "/join") {
        errors.push("EXPO_PUBLIC_REFERRAL_LANDING_URL de producción debe terminar en /join (App Links: https://{host}/join/{organización}/{código}).");
      }
      if (/(^|\.)staging[-.]|localhost|\.test$|\.example$|\.ts\.net$/.test(landing.hostname)) {
        errors.push("EXPO_PUBLIC_REFERRAL_LANDING_URL de producción no puede ser de staging, local, de ejemplo ni de la red de pruebas.");
      }
      if (!decisions.referralLandingUrl) errors.push("Producción sin página de enlaces de referido decidida y confirmada (Admin de producción): no se compila.");
      else if (env.EXPO_PUBLIC_REFERRAL_LANDING_URL.replace(/\/+$/, "") !== decisions.referralLandingUrl) errors.push(`EXPO_PUBLIC_REFERRAL_LANDING_URL debe ser ${decisions.referralLandingUrl}.`);
    }
  }
  // A separate app against a disposable API: nothing of the beta's services may come along,
  // whichever EAS environment would supply it.
  // The variant (not the profile name) selects the separate package in app.config.js.
  if ((env.EAS_BUILD_PROFILE === "privacy-test-apk") !== (env.APP_VARIANT === "privacy-test")) {
    errors.push("APP_VARIANT=\"privacy-test\" solo y siempre con el perfil privacy-test-apk.");
  }
  if (env.EAS_BUILD_PROFILE === "privacy-test-apk") {
    if (env.EXPO_PUBLIC_SURVEYS_PREVIEW !== "0") errors.push("privacy-test-apk requiere EXPO_PUBLIC_SURVEYS_PREVIEW=\"0\".");
    if (env.GOOGLE_SERVICES_JSON) errors.push("privacy-test-apk no debe recibir GOOGLE_SERVICES_JSON (Firebase).");
    if (env.SENTRY_AUTH_TOKEN) errors.push("privacy-test-apk no debe recibir SENTRY_AUTH_TOKEN.");
    if (env.SENTRY_DISABLE_AUTO_UPLOAD !== "true") errors.push("privacy-test-apk requiere SENTRY_DISABLE_AUTO_UPLOAD=\"true\".");
  }
  let url;
  try {
    url = new URL(env.EXPO_PUBLIC_API_BASE_URL);
  } catch {
    errors.push("Define EXPO_PUBLIC_API_BASE_URL con una URL válida.");
  }
  if (url) {
    if (url.username || url.password || url.search || url.hash || !["", "/"].includes(url.pathname)) {
      errors.push("La URL de la API debe ser un origen sin credenciales, ruta ni parámetros.");
    }
    if (appEnv !== "development" && url.protocol !== "https:") {
      errors.push("Las compilaciones de prueba y producción requieren HTTPS.");
    }
    if (appEnv === "production") {
      if (!decisions.apiOrigin) errors.push("Producción sin dominio de API decidido y confirmado por Infra (D7): no se compila.");
      else if (url.origin !== decisions.apiOrigin) errors.push(`Producción requiere ${decisions.apiOrigin}; no uses staging, direcciones locales ni ejemplos.`);
    }
    if (["staging", "store-beta", "store-beta-apk", "store-beta-surveys", "demo-apk", "development-staging", "staging-apk"].includes(env.EAS_BUILD_PROFILE) && url.origin !== "https://staging-api.afilianet.mx") {
      errors.push("El perfil de pruebas requiere https://staging-api.afilianet.mx.");
    }
    if (env.EAS_BUILD_PROFILE === "privacy-test-apk" && url.origin !== PRIVACY_TEST_ORIGIN) {
      errors.push(`privacy-test-apk requiere ${PRIVACY_TEST_ORIGIN}; nunca staging ni producción.`);
    }
  }
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const errors = validateBuildEnvironment(process.env);
  if (errors.length) {
    for (const message of errors) console.error(message);
    process.exitCode = 1;
  } else {
    console.log("Configuración de compilación válida. No acredita publicación ni disponibilidad del servidor.");
  }
}
