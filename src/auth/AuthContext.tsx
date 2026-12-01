import { createContext, useContext } from "react";
import type { AccountRegistration } from "../api/access";
import type { ApiError } from "../api/errors";
import type { User } from "../types/api";
import type { ReferralRegistration } from "../api/endpoints";

/**
 * "originUnverified": the stored session could not be checked against this
 * build's API server, or its cleanup could not finish (serverOrigin.ts). No
 * session is restored, no offline profile is shown and the stored token is
 * never sent; pending records stay on the phone. Only `retrySession` leaves it.
 */
/**
 * "serviceUnavailable": the stored session passed the server-origin check, but
 * /me answered a temporary 503 at startup (or on retry). The session is kept;
 * `user` is the profile saved on this phone for this same server and token, or
 * null when there is none. Nothing is sent with the session until /me answers:
 * the app shows a recoverable screen, never as "no internet". Only
 * `retrySession` leaves it. 401/403 keep their own handling.
 */
export type AuthStatus = "loading" | "signedOut" | "signedIn" | "originUnverified" | "serviceUnavailable";

export interface AuthContextValue {
  status: AuthStatus;
  user: User | null;
  error: ApiError | null;
  /** `identifier`: a lower-case email or an E.164 phone; sent as the login contract's canonical `identifier`. */
  signIn: (identifier: string, password: string) => Promise<void>;
  /** Direct sign-up: no referral, no organization. Leads to channel verification. */
  register: (registration: AccountRegistration) => Promise<void>;
  registerFromReferral: (invitationToken: string, registration: ReferralRegistration) => Promise<void>;
  /** Re-reads the account from the server -- the only source of email/phone verification state. */
  refreshUser: () => Promise<User | null>;
  /** One-shot screen to show right after this session started (e.g. verification after sign-up). */
  onboardingRoute: string | null;
  consumeOnboardingRoute: () => void;
  signOut: () => Promise<void>;
  /**
   * From "originUnverified" or "serviceUnavailable": checks the stored session's
   * server again and asks /me again, then restores, signs out (401) or stays as
   * it was. A call while one is running joins it: never two at once.
   */
  retrySession: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return value;
}
