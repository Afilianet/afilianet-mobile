import { config, type AppEnvironment } from "../config/env";

/** Afilianet's public referral landings, one per environment. */
export const PRODUCTION_LANDING_HOST = "admin.afilianet.mx";
export const STAGING_LANDING_HOST = "staging-admin.afilianet.mx";
const AFILIANET_LANDING_HOSTS = new Set([PRODUCTION_LANDING_HOST, STAGING_LANDING_HOST]);

/** The route shown for a referral link of another Afilianet environment. */
export const OTHER_ENVIRONMENT_ROUTE = "/join/otro-entorno";

const SEGMENT = /^[A-Za-z0-9_-]{1,64}$/;

export type IncomingLink =
  /** A referral of THIS build's landing: opens the usual join screen (never accepted automatically). */
  | { kind: "join"; organizationId: string; code: string }
  /** An Afilianet referral link of another environment (production vs staging). */
  | { kind: "otherEnvironment" }
  /** HTTPS, but not a referral this app understands. */
  | { kind: "invalid" }
  /** Not an HTTPS link (the app's own scheme, the root URL, a notification): left to Expo Router. */
  | { kind: "passThrough" };

/** The HTTPS host of this build's referral landing, or null when it has none. */
export function ownLandingHost(environment: AppEnvironment = config.appEnv, landingUrl: string = config.referralLandingUrl): string | null {
  if (landingUrl) {
    try {
      return new URL(landingUrl).hostname.toLowerCase();
    } catch {
      return null;
    }
  }
  return environment === "staging" ? STAGING_LANDING_HOST : null;
}

/**
 * Classifies a URL that opened the app (or that someone pasted). Only HTTPS
 * links are judged: `https://{landing host}/join/{organization}/{code}` of this
 * build is a referral; an Afilianet landing of another environment is refused;
 * anything else over HTTPS is invalid. Never throws.
 */
export function classifyIncomingLink(
  input: string,
  environment: AppEnvironment = config.appEnv,
  landingUrl: string = config.referralLandingUrl,
): IncomingLink {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return { kind: "passThrough" };
  }
  if (url.protocol !== "https:") return { kind: "passThrough" };
  const host = url.hostname.toLowerCase();
  const own = ownLandingHost(environment, landingUrl);
  if (host !== own) return AFILIANET_LANDING_HOSTS.has(host) ? { kind: "otherEnvironment" } : { kind: "invalid" };
  const parts = url.pathname.split("/").filter(Boolean).map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return "";
    }
  });
  if (parts.length !== 3 || parts[0] !== "join" || !SEGMENT.test(parts[1]) || !SEGMENT.test(parts[2])) return { kind: "invalid" };
  return { kind: "join", organizationId: parts[1], code: parts[2] };
}

/** The in-app route for an incoming URL, or null to drop it. */
export function routeForIncomingLink(
  input: string,
  initial: boolean,
  environment: AppEnvironment = config.appEnv,
  landingUrl: string = config.referralLandingUrl,
): string | null {
  const link = classifyIncomingLink(input, environment, landingUrl);
  switch (link.kind) {
    case "join":
      return `/join/${encodeURIComponent(link.organizationId)}/${encodeURIComponent(link.code)}`;
    case "otherEnvironment":
      return OTHER_ENVIRONMENT_ROUTE;
    case "invalid":
      // Cold start needs somewhere to land; a warm link is simply ignored.
      return initial ? "/" : null;
    case "passThrough":
      return input;
  }
}
