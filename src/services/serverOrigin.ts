import { tokenStorage } from "../auth/tokenStorage";
import { config, type AppEnvironment } from "../config/env";
import { forgetOfflineUser } from "./offlineSession";
import { secureStorage } from "./storage";

/**
 * The API server this phone's session belongs to.
 *
 * Staging and production builds share the package com.afilianet.mobile on
 * Google Play, so a tester's phone can update from a staging build to a
 * production one while keeping its data. Nothing from the staging server may
 * reach production: neither its token (a staging credential) nor its pending
 * records.
 *
 * Builds up to vc26 never recorded the origin. Every one of them that reached
 * a phone pointed at staging, so a production build treats a session without a
 * recorded origin as belonging to another server. A non-production build adopts
 * it: its earlier session came from the same server.
 */
export const SERVER_ORIGIN_KEY = "afn.server.origin";
const ACTIVE_ORG_KEY = "afilianet_active_organization_id";

export type ServerOriginCheck =
  /** Same server as the stored session, or nothing stored and nothing to protect. */
  | { kind: "same" }
  /** The stored session belonged to another server: it was closed on this phone, without any request. */
  | { kind: "changed"; previous: string | null }
  /**
   * The marker could not be read or written, or the other server's session could
   * not be cleared. The caller must NOT restore the stored session (no /me, no
   * offline profile, no token on any request) and should offer a retry.
   */
  | { kind: "unknown" };

function normalize(origin: string): string {
  return origin.replace(/\/+$/, "");
}

/**
 * Whether a record saved on this phone may be sent to the current server.
 * A record without an origin was saved by a build up to vc26: never sendable from production.
 */
export function belongsToCurrentServer(
  recordOrigin: string | undefined,
  current: string = config.apiBaseUrl,
  appEnv: AppEnvironment = config.appEnv,
): boolean {
  if (recordOrigin === undefined) return appEnv !== "production";
  return normalize(recordOrigin) === normalize(current);
}

/**
 * Runs before the stored token is read. When the stored session belongs to
 * another server, it is closed ONLY on this phone:
 * - no request is made, so the old token never leaves the phone;
 * - the token, the offline profile and the active organization are forgotten.
 *
 * Pending records (assisted registrations, survey responses) are NOT deleted:
 * each carries its own origin and is never sent to another server.
 */
export async function reconcileServerOrigin(
  current: string = config.apiBaseUrl,
  appEnv: AppEnvironment = config.appEnv,
): Promise<ServerOriginCheck> {
  try {
    const stored = await secureStorage.get(SERVER_ORIGIN_KEY);
    const target = normalize(current);
    if (stored !== null && normalize(stored) === target) return { kind: "same" };
    const hasSession = (await tokenStorage.getToken()) !== null;
    // Only a non-production build adopts an unmarked session (it came from the same
    // server). A production build never does: an unmarked phone may hold a vc26
    // staging session, possibly half cleaned by an earlier attempt (token gone,
    // offline profile and active organization still there), so the cleanup always
    // runs to the end before this server is recorded. On a fresh install it deletes
    // nothing.
    const adopt = stored === null && appEnv !== "production";
    if (!adopt) {
      // All required: the token, the offline profile and the active organization of
      // the other server. Any failure here (or below, writing the marker) is "unknown":
      // the caller restores nothing, and a retry runs the whole cleanup again.
      // Pending records are never touched.
      await tokenStorage.clearToken();
      await forgetOfflineUser();
      await secureStorage.remove(ACTIVE_ORG_KEY);
    }
    await secureStorage.set(SERVER_ORIGIN_KEY, target);
    return adopt || !hasSession ? { kind: "same" } : { kind: "changed", previous: stored };
  } catch {
    return { kind: "unknown" };
  }
}
