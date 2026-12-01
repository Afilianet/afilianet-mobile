// Store builds (EAS sets EAS_BUILD_PROFILE while it resolves this config) drop
// Android permissions that no feature enabled in that build uses. Development
// and staging builds keep their manifest as it was.
// demo-apk is the store beta APK with real staging surveys (demo 2026-11-09): same app, package and signature.
const STORE_PROFILES = new Set(["store-beta", "store-beta-apk", "store-beta-surveys", "demo-apk", "privacy-test-apk", "staging-apk", "production"]);

// The physical privacy test (Mobile #75) runs against a disposable API, never
// staging. It is selected by APP_VARIANT from the profile's env, NOT by
// EAS_BUILD_PROFILE: eas-cli resolves this config locally (package for
// credentials and the remote versionCode) without EAS_BUILD_PROFILE, and both
// sides must see the same app. Its APK is a separate app: its own package (own sandbox: token,
// SecureStore, AsyncStorage and files are not shared with the installed beta)
// and its own scheme (it never opens the beta's links). No Firebase file: the
// EAS project's file is registered for com.afilianet.mobile only.
const PRIVACY_TEST_VARIANT = "privacy-test";
const PRIVACY_TEST_IDENTITY = {
  name: "Afilianet PRUEBA avisos",
  scheme: "afilianetprivacytest",
  package: "com.afilianet.mobile.privacytest",
};

// Android App Links (decided by Andrés, 2026-12-01): https://admin.afilianet.mx/join/
// opens the app, EXCLUSIVELY for com.afilianet.mobile built for production. The
// host comes from the production referral landing (EXPO_PUBLIC_REFERRAL_LANDING_URL,
// held to PRODUCTION_DECISIONS by scripts/check-build-env.mjs). No other build
// (staging, store-beta*, the .staging or .privacytest variants) declares it, so a
// production link never opens a test app. Verification also needs Admin's
// /.well-known/assetlinks.json with the Play App Signing SHA-256 (pending).
function productionAppLinks(env) {
  if (env.EXPO_PUBLIC_APP_ENV !== "production" || env.APP_VARIANT) return [];
  let landing;
  try {
    landing = new URL(env.EXPO_PUBLIC_REFERRAL_LANDING_URL);
  } catch {
    return [];
  }
  if (landing.protocol !== "https:") return [];
  return [
    {
      action: "VIEW",
      autoVerify: true,
      data: [{ scheme: "https", host: landing.hostname, pathPrefix: `${landing.pathname.replace(/\/+$/, "")}/` }],
      category: ["BROWSABLE", "DEFAULT"],
    },
  ];
}

// PROPOSAL (2026-12-01, not authorized): staging as its own app, so Google
// Play's com.afilianet.mobile only ever talks to production. Its own package
// (own data, own versionCode sequence on EAS, own FCM V1 key: EAS keeps one per
// application identifier), its own scheme, a launcher name and icon background
// that say "pruebas". Its google-services.json must contain a client for this
// package (Firebase app registered by Andrés); the Gradle plugin fails otherwise.
const STAGING_VARIANT = "staging";
const STAGING_IDENTITY = {
  name: "Afilianet Pruebas",
  scheme: "afilianetpruebas",
  package: "com.afilianet.mobile.staging",
};
// The warning amber behind the same foreground: recognizable on the launcher at a glance.
const STAGING_ICON_BACKGROUND = "#F2B94B"; // semantic.warning.base (design tokens)

function storeBlockedPermissions(env) {
  if (!STORE_PROFILES.has(env.EAS_BUILD_PROFILE) && env.APP_VARIANT !== PRIVACY_TEST_VARIANT && env.APP_VARIANT !== STAGING_VARIANT) return [];
  const blocked = [
    // Expo template "optional" permission: only the development overlay uses it.
    "android.permission.SYSTEM_ALERT_WINDOW",
    // No gallery access; camera photos stay in the app's own cache (FileProvider).
    // WRITE_EXTERNAL_STORAGE stays: expo-image-picker requires it for the camera on Android 7–9.
    "android.permission.READ_EXTERNAL_STORAGE",
    // Approximate location only (2026-12-01): the optional, one-time location of
    // identity verification is evidence a reviewer sees; neither the API nor Admin
    // decides anything with its precision (no threshold, geofence or section).
    // ACCESS_COARSE_LOCATION stays, so the feature stays: expo-location asks for
    // both, Android shows the "approximate" choice and the capture reports its
    // accuracy in metres. Precise location would need Play's ACCESS_FINE_LOCATION
    // declaration and, targeting API 37+, the location button.
    "android.permission.ACCESS_FINE_LOCATION",
  ];
  if (env.EXPO_PUBLIC_SURVEYS_PREVIEW === "0") {
    // The survey interview recorder is the only feature that records or routes audio.
    blocked.push("android.permission.RECORD_AUDIO", "android.permission.MODIFY_AUDIO_SETTINGS");
  }
  return blocked;
}

module.exports = ({ config }) => {
  const blocked = storeBlockedPermissions(process.env);
  const appLinks = productionAppLinks(process.env);
  const privacyTest = process.env.APP_VARIANT === PRIVACY_TEST_VARIANT;
  const staging = process.env.APP_VARIANT === STAGING_VARIANT;
  const identity = privacyTest ? PRIVACY_TEST_IDENTITY : staging ? STAGING_IDENTITY : null;
  return {
    ...config,
    ...(identity ? { name: identity.name, scheme: identity.scheme } : {}),
    android: {
      ...config.android,
      ...(identity ? { package: identity.package } : {}),
      ...(staging && config.android?.adaptiveIcon
        ? { adaptiveIcon: { foregroundImage: config.android.adaptiveIcon.foregroundImage, backgroundColor: STAGING_ICON_BACKGROUND } }
        : {}),
      ...(process.env.GOOGLE_SERVICES_JSON && !privacyTest ? { googleServicesFile: process.env.GOOGLE_SERVICES_JSON } : {}),
      ...(blocked.length ? { blockedPermissions: [...(config.android?.blockedPermissions ?? []), ...blocked] } : {}),
      ...(appLinks.length ? { intentFilters: [...(config.android?.intentFilters ?? []), ...appLinks] } : {}),
    },
  };
};

module.exports.storeBlockedPermissions = storeBlockedPermissions;
module.exports.productionAppLinks = productionAppLinks;
module.exports.PRIVACY_TEST_IDENTITY = PRIVACY_TEST_IDENTITY;
module.exports.STAGING_IDENTITY = STAGING_IDENTITY;
