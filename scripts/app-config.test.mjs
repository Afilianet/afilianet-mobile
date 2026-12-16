import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const appConfig = require("../app.config.js");
const eas = JSON.parse(readFileSync(new URL("../eas.json", import.meta.url), "utf8"));
const storeBetaEnv = eas.build["store-beta"].env;
const AUDIO = ["android.permission.RECORD_AUDIO", "android.permission.MODIFY_AUDIO_SETTINGS"];

function resolve(env) {
  const saved = process.env;
  process.env = { ...env };
  try {
    return appConfig({ config: { android: { package: "com.afilianet.mobile" } } });
  } finally {
    process.env = saved;
  }
}

test("store builds drop permissions no enabled feature uses: overlay, storage reads and (without surveys) audio", () => {
  for (const profile of ["store-beta", "store-beta-apk"]) {
    const blocked = resolve({ EAS_BUILD_PROFILE: profile, ...storeBetaEnv }).android.blockedPermissions;
    assert.deepEqual([...blocked].sort(), ["android.permission.SYSTEM_ALERT_WINDOW", "android.permission.READ_EXTERNAL_STORAGE", "android.permission.ACCESS_FINE_LOCATION", ...AUDIO].sort(), profile);
  }
});

test("store builds keep the camera, its Android 7–9 storage write, location, notifications and vibration", () => {
  const blocked = resolve({ EAS_BUILD_PROFILE: "store-beta", ...storeBetaEnv }).android.blockedPermissions;
  for (const kept of ["CAMERA", "WRITE_EXTERNAL_STORAGE", "ACCESS_COARSE_LOCATION", "POST_NOTIFICATIONS", "VIBRATE", "INTERNET"]) {
    assert.ok(!blocked.includes(`android.permission.${kept}`), kept);
  }
});

test("audio stays whenever surveys may be on, even in a store build", () => {
  for (const preview of ["1", undefined]) {
    const blocked = resolve({ EAS_BUILD_PROFILE: "store-beta", ...storeBetaEnv, EXPO_PUBLIC_SURVEYS_PREVIEW: preview }).android.blockedPermissions;
    for (const permission of AUDIO) assert.ok(!blocked.includes(permission), `${permission} with preview=${preview}`);
  }
});

test("the publishable production build keeps the microphone for surveys and drops precise location", () => {
  const blocked = resolve({ EAS_BUILD_PROFILE: "production", ...eas.build.production.env }).android.blockedPermissions;
  assert.deepEqual([...blocked].sort(), ["android.permission.SYSTEM_ALERT_WINDOW", "android.permission.READ_EXTERNAL_STORAGE", "android.permission.ACCESS_FINE_LOCATION"].sort());
  for (const permission of AUDIO) assert.ok(!blocked.includes(permission), permission);
});

test("development, staging and local builds keep their manifest unchanged", () => {
  for (const profile of ["development", "development-staging", "staging", "internal", undefined]) {
    assert.equal(resolve({ EAS_BUILD_PROFILE: profile, EXPO_PUBLIC_SURVEYS_PREVIEW: "0" }).android.blockedPermissions, undefined, String(profile));
  }
});

test("privacy-test-apk is a separate app: own package, name and scheme, no Firebase file, store permissions", () => {
  const profile = eas.build["privacy-test-apk"];
  // Exactly what eas-cli resolves locally: the profile's env, WITHOUT EAS_BUILD_PROFILE.
  const resolved = resolve({ ...profile.env, GOOGLE_SERVICES_JSON: "/tmp/google-services.json" });
  assert.equal(resolved.android.package, "com.afilianet.mobile.privacytest");
  assert.equal(resolved.scheme, "afilianetprivacytest");
  assert.equal(resolved.name, "Afilianet PRUEBA avisos");
  assert.equal(resolved.android.googleServicesFile, undefined);
  assert.deepEqual([...resolved.android.blockedPermissions].sort(), ["android.permission.SYSTEM_ALERT_WINDOW", "android.permission.READ_EXTERNAL_STORAGE", "android.permission.ACCESS_FINE_LOCATION", ...AUDIO].sort());
});

test("every other profile keeps the beta's identity and its Firebase file", () => {
  for (const profile of ["store-beta", "store-beta-apk", "store-beta-surveys", "staging", "production"]) {
    const resolved = resolve({ EAS_BUILD_PROFILE: profile, ...storeBetaEnv, ...eas.build[profile].env, GOOGLE_SERVICES_JSON: "/tmp/google-services.json" });
    assert.equal(resolved.android.package, "com.afilianet.mobile", profile);
    assert.equal(resolved.scheme, undefined, profile);
    assert.equal(resolved.android.googleServicesFile, "/tmp/google-services.json", profile);
  }
});

// What eas-cli builds for demo-apk: the extends chain's env merged child-over-parent (@expo/eas-json resolver).
const demoEnv = { ...storeBetaEnv, ...eas.build["demo-apk"].env };

test("demo-apk is the beta app itself: same package, no own name or scheme, Firebase file kept", () => {
  for (const env of [{ EAS_BUILD_PROFILE: "demo-apk", ...demoEnv }, { ...demoEnv }]) {
    // With and without EAS_BUILD_PROFILE: eas-cli also resolves the config locally without it (credentials, versionCode).
    const resolved = resolve({ ...env, GOOGLE_SERVICES_JSON: "/tmp/google-services.json" });
    assert.equal(resolved.android.package, "com.afilianet.mobile");
    assert.equal(resolved.name, undefined);
    assert.equal(resolved.scheme, undefined);
    assert.equal(resolved.android.googleServicesFile, "/tmp/google-services.json");
  }
});

test("WhatsApp code channel: only demo-apk allows it (and then only if the server offers it); the Play AAB and production forbid it", () => {
  const resolvedEnv = (profile) => {
    const own = eas.build[profile];
    return own.extends ? { ...resolvedEnv(own.extends), ...own.env } : { ...own.env };
  };
  assert.equal(resolvedEnv("demo-apk").EXPO_PUBLIC_PHONE_WHATSAPP, "1");
  assert.equal(resolvedEnv("production").EXPO_PUBLIC_PHONE_WHATSAPP, "0");
  // store-beta is the Play AAB (internal and closed testing): explicitly off, inherited by store-beta-apk.
  assert.equal(resolvedEnv("store-beta").EXPO_PUBLIC_PHONE_WHATSAPP, "0");
  assert.equal(resolvedEnv("store-beta-apk").EXPO_PUBLIC_PHONE_WHATSAPP, "0");
  // store-beta-surveys is a Play AAB too (vc25): it inherits the explicit "0" and must never override it.
  assert.equal(resolvedEnv("store-beta-surveys").EXPO_PUBLIC_PHONE_WHATSAPP, "0");
  assert.equal(eas.build["store-beta-surveys"].env.EXPO_PUBLIC_PHONE_WHATSAPP, undefined);
  // staging-apk (its own app, adopted 2026-12-01): explicitly off too.
  assert.equal(resolvedEnv("staging-apk").EXPO_PUBLIC_PHONE_WHATSAPP, "0");
  for (const profile of Object.keys(eas.build).filter((name) => !["demo-apk", "production", "store-beta", "store-beta-apk", "store-beta-surveys", "staging-apk"].includes(name))) {
    assert.equal(resolvedEnv(profile).EXPO_PUBLIC_PHONE_WHATSAPP, undefined, profile);
  }
});

test("demo-apk: store permissions, but the microphone stays in the manifest because surveys are on", () => {
  const blocked = resolve({ EAS_BUILD_PROFILE: "demo-apk", ...demoEnv }).android.blockedPermissions;
  assert.deepEqual([...blocked].sort(), ["android.permission.SYSTEM_ALERT_WINDOW", "android.permission.READ_EXTERNAL_STORAGE", "android.permission.ACCESS_FINE_LOCATION"].sort());
});

test("store-beta-surveys (vc25): store permissions, the microphone kept because surveys are on, same app", () => {
  const env = { ...storeBetaEnv, ...eas.build["store-beta-surveys"].env };
  for (const withProfile of [{ EAS_BUILD_PROFILE: "store-beta-surveys", ...env }, { ...env }]) {
    const resolved = resolve({ ...withProfile, GOOGLE_SERVICES_JSON: "/tmp/google-services.json" });
    assert.equal(resolved.android.package, "com.afilianet.mobile");
    assert.equal(resolved.name, undefined);
    assert.equal(resolved.scheme, undefined);
  }
  const blocked = resolve({ EAS_BUILD_PROFILE: "store-beta-surveys", ...env }).android.blockedPermissions;
  assert.deepEqual([...blocked].sort(), ["android.permission.SYSTEM_ALERT_WINDOW", "android.permission.READ_EXTERNAL_STORAGE", "android.permission.ACCESS_FINE_LOCATION"].sort());
});

test("App Links: only the production build of com.afilianet.mobile declares https://{landing}/join/ with autoVerify", () => {
  const production = { EAS_BUILD_PROFILE: "production", ...eas.build.production.env, EXPO_PUBLIC_REFERRAL_LANDING_URL: "https://admin.afilianet.mx/join" };
  const filters = resolve(production).android.intentFilters;
  assert.deepEqual(filters, [
    {
      action: "VIEW",
      autoVerify: true,
      data: [{ scheme: "https", host: "admin.afilianet.mx", pathPrefix: "/join/" }],
      category: ["BROWSABLE", "DEFAULT"],
    },
  ]);
  // No other build may claim production links: staging, store-beta*, the test app, a production build without its landing.
  const others = [
    { EAS_BUILD_PROFILE: "store-beta-surveys", ...eas.build["store-beta"].env, ...eas.build["store-beta-surveys"].env },
    { EAS_BUILD_PROFILE: "staging", ...eas.build.staging.env },
    { ...production, APP_VARIANT: "staging" },
    { EAS_BUILD_PROFILE: "production", ...eas.build.production.env },
  ];
  for (const env of others) assert.equal(resolve(env).android.intentFilters, undefined, JSON.stringify(env).slice(0, 80));
});

test("location: every store build and production keep approximate location and drop precise location", () => {
  const builds = [
    { EAS_BUILD_PROFILE: "production", ...eas.build.production.env },
    { EAS_BUILD_PROFILE: "store-beta", ...storeBetaEnv },
    { EAS_BUILD_PROFILE: "store-beta-surveys", ...storeBetaEnv, ...eas.build["store-beta-surveys"].env },
  ];
  for (const env of builds) {
    const blocked = resolve(env).android.blockedPermissions;
    assert.ok(blocked.includes("android.permission.ACCESS_FINE_LOCATION"), env.EAS_BUILD_PROFILE);
    assert.ok(!blocked.includes("android.permission.ACCESS_COARSE_LOCATION"), env.EAS_BUILD_PROFILE);
  }
  // Development and plain staging builds keep their manifest as it was.
  assert.equal(resolve({ EAS_BUILD_PROFILE: "development", EXPO_PUBLIC_APP_ENV: "development" }).android.blockedPermissions, undefined);
});

test("staging-apk: its own app (package, scheme, name, amber icon), never the Play package", () => {
  const env = { EAS_BUILD_PROFILE: "staging-apk", ...eas.build["staging-apk"].env };
  const resolved = appConfig({ config: { name: "Afilianet", scheme: "afilianetmobile", android: { package: "com.afilianet.mobile", adaptiveIcon: { foregroundImage: "fg.png", backgroundImage: "bg.png" } } } });
  assert.equal(resolved.android.package, "com.afilianet.mobile", "without the variant nothing changes");
  const saved = process.env;
  process.env = { ...env };
  try {
    const staging = appConfig({ config: { name: "Afilianet", scheme: "afilianetmobile", android: { package: "com.afilianet.mobile", adaptiveIcon: { foregroundImage: "fg.png", backgroundImage: "bg.png" } } } });
    assert.equal(staging.android.package, "com.afilianet.mobile.staging");
    assert.equal(staging.scheme, "afilianetpruebas");
    assert.equal(staging.name, "Afilianet Pruebas");
    assert.deepEqual(staging.android.adaptiveIcon, { foregroundImage: "fg.png", backgroundColor: "#F2B94B" });
    assert.ok(staging.android.blockedPermissions.includes("android.permission.SYSTEM_ALERT_WINDOW"));
  } finally {
    process.env = saved;
  }
});

test("production never resolves to the staging package", () => {
  const saved = process.env;
  process.env = { EAS_BUILD_PROFILE: "production", ...eas.build.production.env };
  try {
    assert.equal(appConfig({ config: { android: { package: "com.afilianet.mobile" } } }).android.package, "com.afilianet.mobile");
  } finally {
    process.env = saved;
  }
});
