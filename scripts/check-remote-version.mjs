import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/**
 * Read-only check to run IMMEDIATELY before `eas build --profile production`.
 *
 * The production profile uses EAS's remote counter with autoIncrement: the
 * build takes (remote versionCode + 1). The counter is shared by every profile
 * of com.afilianet.mobile, so any other build of that package (store-beta*,
 * demo-apk, staging) between now and the production build would take the
 * number reserved for production. This stops unless the next number is
 * exactly the expected one.
 *
 * Usage: node scripts/check-remote-version.mjs --expect-next 27 [--profile production]
 * It changes nothing: `eas build:version:get` only reads.
 */
export function checkNextVersion(remote, expectedNext) {
  const current = Number.parseInt(String(remote), 10);
  const expected = Number.parseInt(String(expectedNext), 10);
  if (!Number.isInteger(expected) || expected < 1) return ["Indica --expect-next con un número entero."];
  if (!Number.isInteger(current)) return [`EAS no devolvió un versionCode válido (${JSON.stringify(remote)}).`];
  if (current + 1 !== expected) {
    return [
      `El próximo build recibiría ${current + 1}, no ${expected}.`
        + (current + 1 > expected
          ? " Otro build de com.afilianet.mobile ya usó el número reservado: revisa `eas build:list` y Play Console antes de seguir."
          : " El contador está por debajo de lo esperado: no lo cambies con build:version:set sin autorización."),
    ];
  }
  return [];
}

function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const profile = argument("--profile", "production");
  const expected = argument("--expect-next");
  let remote;
  try {
    const output = execFileSync("npx", ["--no-install", "eas", "build:version:get", "-p", "android", "-e", profile, "--json"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    remote = JSON.parse(output).versionCode;
  } catch {
    console.error("No se pudo leer el contador remoto de EAS (sesión de eas-cli o red).");
    process.exit(1);
  }
  const errors = checkNextVersion(remote, expected);
  if (errors.length) {
    for (const message of errors) console.error(message);
    process.exitCode = 1;
  } else {
    console.log(`Contador remoto de EAS: ${remote}. El build de ${profile} recibirá ${expected}. Solo lectura; no autoriza el build.`);
  }
}
