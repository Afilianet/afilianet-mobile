import { config, type AppEnvironment } from "../config/env";
import { classifyIncomingLink } from "./referralLinks";

// The build's own HTTPS landing (EXPO_PUBLIC_REFERRAL_LANDING_URL) when it has
// one; staging's known landing otherwise; the installed-app link elsewhere.
export function buildReferralUrl(
  organizationId: string,
  affiliateCode: string,
  environment: AppEnvironment = config.appEnv,
  landingUrl: string = config.referralLandingUrl,
): string {
  const base = landingUrl || (environment === "staging" ? "https://staging-admin.afilianet.mx/join" : "afilianetmobile://join");
  return `${base}/${encodeURIComponent(organizationId)}/${encodeURIComponent(affiliateCode)}`;
}

/**
 * WhatsApp share link (https://wa.me/?text=...): opens WhatsApp - or its web
 * fallback - with the message prefilled; the user still picks the chat and
 * presses send. Nothing is sent by Afilianet and no provider is involved.
 */
export function buildWhatsappShareUrl(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

/**
 * Email draft (mailto:): opens the person's mail app with subject and message
 * ready; they pick the recipient and press send. Nothing is sent by Afilianet.
 */
export function buildEmailShareUrl(subject: string, body: string): string {
  return `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/**
 * Only an HTTPS link is tappable inside a WhatsApp chat; the installed-app
 * scheme used outside staging (afilianetmobile://) is not, so offering
 * "share by WhatsApp" there would hand the invitee a dead link.
 */
export function isLinkTappableInChats(url: string): boolean {
  return url.startsWith("https://");
}

const SHAREABLE_STATUSES = new Set(["active", "pending"]);

export function canShareReferral(affiliateStatus: string): boolean {
  return SHAREABLE_STATUSES.has(affiliateStatus);
}


/**
 * Copying a chat message copies all of it ("Únete a Afilianet: {link}", see
 * strings.referral.shareMessage), not just the link. When the pasted text has
 * spaces and exactly one link, that link is what gets read (without trailing
 * punctuation); any other text is returned unchanged and judged as before.
 */
function linkInsideMessage(text: string): string {
  if (!/\s/.test(text)) return text;
  const links = text
    .split(/\s+/)
    .filter((word) => /^(https|afilianetmobile):\/\//i.test(word))
    .map((word) => word.replace(/[.,;:!?)\]}»"'”’]+$/u, ""));
  return links.length === 1 ? links[0] : text;
}

/**
 * Read a typed code or a pasted link locally; navigation still uses our scoped
 * registration route. An HTTPS link must be this build's own landing: a link of
 * another Afilianet environment is refused (`otherEnvironment`), never followed.
 */
export function parseRegistrationReferral(
  input: string,
): { code: string; organizationId?: string } | { otherEnvironment: true } | null {
  const text = linkInsideMessage(input.trim());
  if (/^[A-Za-z0-9_-]{1,64}$/.test(text)) return { code: text };
  const link = classifyIncomingLink(text);
  if (link.kind === "join") return { organizationId: link.organizationId, code: link.code };
  if (link.kind === "otherEnvironment") return { otherEnvironment: true };
  if (link.kind === "invalid") return null;
  // The app's own scheme (afilianetmobile://join/{organization}/{code}).
  try {
    const url = new URL(text);
    const parts = [url.hostname, ...url.pathname.split("/")].filter(Boolean);
    const joinIndex = parts.lastIndexOf("join");
    if (joinIndex < 0 || parts.length !== joinIndex + 3) return null;
    const organizationId = decodeURIComponent(parts[joinIndex + 1]);
    const code = decodeURIComponent(parts[joinIndex + 2]);
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(code) || !/^[A-Za-z0-9_-]{1,64}$/.test(organizationId)) return null;
    return { organizationId, code };
  } catch {
    return null;
  }
}
