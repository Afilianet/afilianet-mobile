import AsyncStorage from "@react-native-async-storage/async-storage";
import { apiRequest } from "../../api/client";
import { config } from "../../config/env";

/**
 * What a person is told BEFORE any action that makes the server send a
 * verification SMS (API #215, GET /api/v1/auth/sms-notice, public).
 *
 * The app ships the agreed text and version (API SmsRequestNotice @ 706bcbb),
 * so the notice never depends on the endpoint: a valid answer from the server
 * replaces it and is cached per server and version. The notice is only
 * informative: nothing is ever sent back as an acceptance.
 */
export interface SmsNotice {
  version: string;
  text: string;
}

/**
 * API #215 (706bcbb), SmsRequestNotice::VERSION and ::TEXT, verbatim. A wording change bumps the version. Status: technical integration
 * authorized by Andrés (2026-12-07); legal validation of the text PENDING --
 * not legally approved. A revised text arrives as a new version from the
 * endpoint, which always takes precedence over this copy.
 */
export const BUNDLED_SMS_NOTICE: SmsNotice = {
  version: "2026-12-07.1",
  text:
    "Para confirmar tu número te enviaremos por SMS un código de verificación de un solo uso, que vence en 10 minutos. " +
    "El mensaje lo envía Amazon Web Services (AWS), proveedor que actúa por cuenta de LUNI LABS; para ello solo se usan tu número de celular y el código. " +
    "No usaremos tu número para enviarte publicidad por SMS. Consulta el Aviso de privacidad.",
};

const CACHE_PREFIX = "afn.smsNotice:";
const VERSION_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;

/** Only a well-formed notice is ever shown or cached. */
export function validSmsNotice(value: unknown): SmsNotice | null {
  if (!value || typeof value !== "object") return null;
  const { version, text } = value as Record<string, unknown>;
  if (typeof version !== "string" || !VERSION_PATTERN.test(version)) return null;
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  if (trimmed.length < 20 || trimmed.length > 2000) return null;
  return { version, text: trimmed };
}

/** Cached per server: a staging notice is never shown by a production build, nor the reverse. */
const cacheKey = () => `${CACHE_PREFIX}${config.apiBaseUrl}`;

export async function readCachedSmsNotice(): Promise<SmsNotice | null> {
  try {
    const raw = await AsyncStorage.getItem(cacheKey());
    return raw ? validSmsNotice(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

/**
 * Asks the server for its current notice. A valid answer is cached (only when
 * its version differs from what is stored) and returned; anything else
 * (offline, an error, a malformed body) returns null and leaves the cache as is.
 */
export async function refreshSmsNotice(): Promise<SmsNotice | null> {
  try {
    const body = await apiRequest<{ data?: unknown } | null>("/api/v1/auth/sms-notice", {
      skipAuth: true,
      skipOrganization: true,
      skipUnauthorizedHandling: true,
    });
    const notice = validSmsNotice(body?.data);
    if (!notice) return null;
    const cached = await readCachedSmsNotice();
    if (!cached || cached.version !== notice.version || cached.text !== notice.text) {
      await AsyncStorage.setItem(cacheKey(), JSON.stringify(notice)).catch(() => undefined);
    }
    return notice;
  } catch {
    return null;
  }
}

/** The notice to show: the server's (fresh or cached), else the one shipped in the app. */
export function chooseSmsNotice(fresh: SmsNotice | null, cached: SmsNotice | null, bundled: SmsNotice | null = BUNDLED_SMS_NOTICE): SmsNotice | null {
  return fresh ?? cached ?? validSmsNotice(bundled);
}
