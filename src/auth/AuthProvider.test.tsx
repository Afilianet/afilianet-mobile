import { act, render, waitFor } from "@testing-library/react-native";
import { useEffect } from "react";
import { ApiError } from "../api/errors";
import * as SecureStore from "expo-secure-store";
import { registerAccount, signInWith } from "../api/access";
import { acceptReferralInvitation, fetchMe, signOutRequest } from "../api/endpoints";
import { unregisterPush } from "../services/push";
import { AuthProvider } from "./AuthProvider";
import { useAuth, type AuthContextValue } from "./AuthContext";

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

jest.mock("../api/access", () => ({
  signInWith: jest.fn(),
  registerAccount: jest.fn(),
}));

// The client's real configuration, plus a handle on the 401 handler AuthProvider installs.
let mockOnUnauthorized: ((requestToken: string | null) => void) | undefined;
jest.mock("../api/client", () => {
  const actual = jest.requireActual("../api/client");
  return {
    ...actual,
    configureApiClient: (options: { onUnauthorized?: (requestToken: string | null) => void }) => {
      if (options.onUnauthorized) mockOnUnauthorized = options.onUnauthorized;
      actual.configureApiClient(options);
    },
  };
});
jest.mock("../services/push", () => ({ unregisterPush: jest.fn() }));

jest.mock("../api/endpoints", () => ({
  fetchMe: jest.fn(),
  signOutRequest: jest.fn(),
  acceptReferralInvitation: jest.fn(),
}));

const mockedGetItem = SecureStore.getItemAsync as jest.Mock;
const mockedSetItem = SecureStore.setItemAsync as jest.Mock;
const mockedDeleteItem = SecureStore.deleteItemAsync as jest.Mock;
const mockedFetchMe = fetchMe as jest.Mock;
const mockedSignIn = signInWith as jest.Mock;
const mockedRegisterAccount = registerAccount as jest.Mock;
const mockedSignOutRequest = signOutRequest as jest.Mock;
const mockedAcceptReferral = acceptReferralInvitation as jest.Mock;
const mockedUnregisterPush = unregisterPush as jest.Mock;
/** A stored session of THIS server: the origin marker is absent (a phone updated from vc26) and adopted outside production. */
function storedSession(token: string) {
  mockedGetItem.mockImplementation(async (key: string) => (key === "afn.server.origin" ? null : token));
}
/** Writes other than the server-origin marker, which every start records. */
const sessionWrites = () => mockedSetItem.mock.calls.filter(([key]) => key !== "afn.server.origin");

let authValue: AuthContextValue;

function Capture() {
  const auth = useAuth();
  useEffect(() => {
    authValue = auth;
  });
  return null;
}

async function renderAuth() {
  await act(async () => {
    await render(
      <AuthProvider>
        <Capture />
      </AuthProvider>,
    );
  });
  await waitFor(() => expect(authValue.status).not.toBe("loading"));
}

beforeEach(() => {
  jest.clearAllMocks();
  mockedGetItem.mockResolvedValue(null);
  mockedSetItem.mockResolvedValue(undefined);
  mockedDeleteItem.mockResolvedValue(undefined);
});

describe("AuthProvider: login", () => {
  it("stores the token returned by referral acceptance and signs in", async () => {
    mockedAcceptReferral.mockResolvedValue({ token: "new-token", user: { id: "user-2", first_name: "Bea" } });
    await renderAuth();
    await act(async () => {
      await authValue.registerFromReferral("invitation-token", {
        first_name: "Bea", last_name: "López", email: "bea@example.com", password: "strongpass1",
      });
    });
    expect(mockedSetItem).toHaveBeenCalledWith(expect.any(String), "new-token");
    expect(authValue.status).toBe("signedIn");
    expect(authValue.user?.first_name).toBe("Bea");
  });
  it("starts signed out when there's no stored token", async () => {
    await renderAuth();
    expect(authValue.status).toBe("signedOut");
  });

  it("on successful login: stores the token securely, then loads the user via /me", async () => {
    mockedSignIn.mockResolvedValue({ token: "tok-abc", user: { id: "user-1", first_name: "FromLogin" } });
    mockedFetchMe.mockResolvedValue({ id: "user-1", first_name: "FromMe" });

    await renderAuth();
    await act(async () => {
      await authValue.signIn("person@example.com", "hunter2");
    });

    expect(mockedSetItem).toHaveBeenCalledWith(expect.any(String), "tok-abc");
    expect(mockedFetchMe).toHaveBeenCalledTimes(1);
    expect(authValue.status).toBe("signedIn");
    // /me is authoritative, not the user embedded in the login response.
    expect(authValue.user?.first_name).toBe("FromMe");
  });

  it("surfaces invalid credentials (401) and does not sign in", async () => {
    mockedSignIn.mockRejectedValue(new ApiError("unauthorized", "These credentials do not match our records.", 401));

    await renderAuth();
    await act(async () => {
      await authValue.signIn("person@example.com", "wrong").catch(() => {});
    });

    expect(authValue.status).toBe("signedOut");
    expect(authValue.error?.kind).toBe("unauthorized");
    expect(sessionWrites()).toEqual([]);
  });

  it("surfaces a restricted account (403) and does not sign in", async () => {
    mockedSignIn.mockRejectedValue(new ApiError("forbidden", "This account has been suspended.", 403));

    await renderAuth();
    await act(async () => {
      await authValue.signIn("person@example.com", "hunter2").catch(() => {});
    });

    expect(authValue.status).toBe("signedOut");
    expect(authValue.error?.kind).toBe("forbidden");
    expect(authValue.error?.message).toBe("This account has been suspended.");
  });

  it("surfaces a rate limit (429) and does not sign in", async () => {
    mockedSignIn.mockRejectedValue(new ApiError("rate_limited", "Too Many Attempts.", 429));

    await renderAuth();
    await act(async () => {
      await authValue.signIn("person@example.com", "hunter2").catch(() => {});
    });

    expect(authValue.status).toBe("signedOut");
    expect(authValue.error?.kind).toBe("rate_limited");
  });
});

describe("AuthProvider: logout", () => {
  async function signInFirst() {
    mockedSignIn.mockResolvedValue({ token: "tok-abc", user: { id: "user-1" } });
    mockedFetchMe.mockResolvedValue({ id: "user-1", first_name: "Real" });
    await renderAuth();
    await act(async () => {
      await authValue.signIn("person@example.com", "hunter2");
    });
    expect(authValue.status).toBe("signedIn");
  }

  it("calls the API and clears local session", async () => {
    mockedSignOutRequest.mockResolvedValue(undefined);
    await signInFirst();

    await act(async () => {
      await authValue.signOut();
    });

    expect(mockedSignOutRequest).toHaveBeenCalledTimes(1);
    expect(mockedDeleteItem).toHaveBeenCalled();
    expect(authValue.status).toBe("signedOut");
    expect(authValue.user).toBeNull();
  });

  it("still clears the local session when the server call fails (offline)", async () => {
    mockedSignOutRequest.mockRejectedValue(new ApiError("offline", "Unable to reach the server."));
    await signInFirst();

    await act(async () => {
      await authValue.signOut();
    });

    expect(mockedSignOutRequest).toHaveBeenCalledTimes(1);
    expect(mockedDeleteItem).toHaveBeenCalled();
    expect(authValue.status).toBe("signedOut");
    expect(authValue.user).toBeNull();
  });
});

describe("AuthProvider: session restore", () => {
  it("stored token -> /me succeeds -> signed in", async () => {
    storedSession("stored-token");
    mockedFetchMe.mockResolvedValue({ id: "user-1", first_name: "Restored" });

    await renderAuth();

    expect(authValue.status).toBe("signedIn");
    expect(authValue.user?.first_name).toBe("Restored");
  });

  it("401 during restore clears the token and returns to signed out", async () => {
    storedSession("stale-token");
    mockedFetchMe.mockRejectedValue(new ApiError("unauthorized", "Unauthenticated.", 401));

    await renderAuth();

    expect(authValue.status).toBe("signedOut");
    expect(mockedDeleteItem).toHaveBeenCalled();
  });

  it("offline during restore keeps the token instead of destroying it", async () => {
    storedSession("stored-token");
    mockedFetchMe.mockRejectedValue(new ApiError("offline", "Unable to reach the server."));

    await renderAuth();

    expect(authValue.status).toBe("signedIn");
    expect(mockedDeleteItem).not.toHaveBeenCalled();
    expect(authValue.error?.kind).toBe("offline");
  });
});

describe("AuthProvider: access by email or mobile", () => {
  it("signs in with a phone identifier exactly as given (E.164)", async () => {
    mockedSignIn.mockResolvedValue({ token: "tok-phone", user: { id: "user-1" } });
    mockedFetchMe.mockResolvedValue({ id: "user-1", phone: "+525512345678", phone_verified_at: null });
    await renderAuth();

    await act(async () => {
      await authValue.signIn("+525512345678", "hunter22");
    });

    expect(mockedSignIn).toHaveBeenCalledWith("+525512345678", "hunter22");
    expect(authValue.status).toBe("signedIn");
  });

  it("passes an email identifier through unchanged", async () => {
    mockedSignIn.mockResolvedValue({ token: "tok-abc", user: { id: "user-1" } });
    mockedFetchMe.mockResolvedValue({ id: "user-1" });
    await renderAuth();

    await act(async () => {
      await authValue.signIn("person@example.com", "hunter2");
    });

    expect(mockedSignIn).toHaveBeenCalledWith("person@example.com", "hunter2");
  });

  it("registers directly, loads the server's user and continues to verification", async () => {
    mockedRegisterAccount.mockResolvedValue({ token: "tok-new", user: { id: "user-9" } });
    mockedFetchMe.mockResolvedValue({ id: "user-9", phone: "+525512345678", phone_verified_at: null });
    await renderAuth();

    await act(async () => {
      await authValue.register({ first_name: "Ana", last_name: "Pérez", phone: "+525512345678", password: "secret123", password_confirmation: "secret123" });
    });

    expect(mockedSetItem).toHaveBeenCalledWith(expect.any(String), "tok-new");
    expect(authValue.user?.phone_verified_at).toBeNull();
    expect(authValue.onboardingRoute).toBe("/verify-account");
    await act(async () => {
      authValue.consumeOnboardingRoute();
    });
    expect(authValue.onboardingRoute).toBeNull();
  });

  it("refreshUser adopts the server's verification state, and never revives an account after sign-out", async () => {
    mockedSignIn.mockResolvedValue({ token: "tok-abc", user: { id: "user-1" } });
    mockedFetchMe.mockResolvedValue({ id: "user-1", phone_verified_at: null });
    await renderAuth();
    await act(async () => {
      await authValue.signIn("person@example.com", "hunter2");
    });

    mockedFetchMe.mockResolvedValueOnce({ id: "user-1", phone_verified_at: "2026-10-12T10:00:00Z" });
    await act(async () => {
      await authValue.refreshUser();
    });
    expect(authValue.user?.phone_verified_at).toBe("2026-10-12T10:00:00Z");

    let resolveMe!: (value: unknown) => void;
    mockedFetchMe.mockImplementationOnce(() => new Promise((resolve) => { resolveMe = resolve; }));
    // Nothing renders until it resolves, so it is started outside act.
    const pending = authValue.refreshUser();
    await act(async () => {
      await authValue.signOut();
    });
    await act(async () => {
      resolveMe({ id: "user-1", phone_verified_at: "x" });
      await pending;
    });

    expect(authValue.status).toBe("signedOut");
    expect(authValue.user).toBeNull();
  });

  it("clears a pending referral when the session ends, so it never reaches another account", async () => {
    mockedSignIn.mockResolvedValue({ token: "tok-abc", user: { id: "user-1" } });
    mockedFetchMe.mockResolvedValue({ id: "user-1" });
    await renderAuth();
    await act(async () => {
      await authValue.signIn("person@example.com", "hunter2");
    });
    mockedDeleteItem.mockClear();

    await act(async () => {
      await authValue.signOut();
    });

    expect(mockedDeleteItem).toHaveBeenCalledWith("afilianet.pendingReferral");
  });
});

describe("AuthProvider: the offline profile write losing a race", () => {
  const OFFLINE_KEY = "afn.offline.user";

  async function signedInAs(token: string, id: string) {
    mockedSignIn.mockResolvedValueOnce({ token, user: { id } });
    mockedFetchMe.mockResolvedValueOnce({ id, first_name: id });
    await act(async () => {
      await authValue.signIn("person@example.com", "hunter2");
    });
  }

  // Holds the next write of the offline profile until released.
  function holdNextOfflineWrite() {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    mockedSetItem.mockImplementation(async (key: string) => {
      if (key === OFFLINE_KEY) await gate;
    });
    return () => release();
  }

  it("sign-out while refreshUser's offline write is pending: nothing is published, returned or left on the phone", async () => {
    await renderAuth();
    await signedInAs("tok-a", "user-a");
    const release = holdNextOfflineWrite();
    mockedFetchMe.mockResolvedValueOnce({ id: "user-a", first_name: "fresh" });

    const pending = authValue.refreshUser();
    await waitFor(() => expect(mockedSetItem.mock.calls.some(([key]) => key === OFFLINE_KEY)).toBe(true));
    mockedDeleteItem.mockClear();
    mockedSetItem.mockClear();
    // Started outside act: the promise is awaited inside the act below.
    const signedOut = authValue.signOut();
    await act(async () => {
      release();
      await pending.then((value) => expect(value).toBeNull());
      await signedOut;
    });

    expect(authValue.status).toBe("signedOut");
    expect(authValue.user).toBeNull();
    // The removal of the offline profile ran after the late write, never before it.
    expect(mockedDeleteItem).toHaveBeenCalledWith(OFFLINE_KEY);
    expect(mockedSetItem.mock.calls.some(([key]) => key === OFFLINE_KEY)).toBe(false);
  });

  it("switching accounts while the previous account's offline write is pending never shows or keeps the previous profile", async () => {
    await renderAuth();
    await signedInAs("tok-a", "user-a");
    const release = holdNextOfflineWrite();
    mockedFetchMe.mockResolvedValueOnce({ id: "user-a", first_name: "stale-a" });

    const pending = authValue.refreshUser();
    await waitFor(() => expect(mockedSetItem.mock.calls.some(([key]) => key === OFFLINE_KEY)).toBe(true));
    mockedSetItem.mockImplementation(async () => undefined);
    mockedSignIn.mockResolvedValueOnce({ token: "tok-b", user: { id: "user-b" } });
    mockedFetchMe.mockResolvedValueOnce({ id: "user-b", first_name: "Beto" });
    const switched = authValue.signIn("other@example.com", "hunter2");
    await act(async () => {
      release();
      await pending.then((value) => expect(value).toBeNull());
      await switched;
    });

    expect(authValue.user?.id).toBe("user-b");
    const offlineWrites = mockedSetItem.mock.calls.filter(([key]) => key === OFFLINE_KEY).map(([, value]) => JSON.parse(value as string).user.id);
    expect(offlineWrites[offlineWrites.length - 1]).toBe("user-b");
  });
});

describe("AuthProvider: one sign-out, and never with a revoked token", () => {
  // Physical round P3 window (2026-10-28): after logout 200, a query's 401 started a second sign-out that
  // sent DELETE push/devices and auth/logout again with the revoked token (both 401).
  async function signedIn() {
    mockedSignIn.mockResolvedValue({ token: "tok-a", user: { id: "user-a" } });
    mockedFetchMe.mockResolvedValue({ id: "user-a", first_name: "A" });
    await renderAuth();
    await act(async () => {
      await authValue.signIn("person@example.com", "hunter2");
    });
  }
  beforeEach(() => {
    mockedUnregisterPush.mockResolvedValue(undefined);
    mockedSignOutRequest.mockResolvedValue(undefined);
  });

  it("a forced sign-out (expired session, 401) and a plain sign-out never delete pending surveys, their audio, or assisted drafts", async () => {
    const pendingData = (key: string) => key.startsWith("afn.surveys.") || key.startsWith("afn.assisted.");
    await signedIn();
    await act(async () => {
      mockOnUnauthorized?.("tok-a");
    });
    await waitFor(() => expect(authValue.status).toBe("signedOut"));
    expect(mockedDeleteItem).toHaveBeenCalled(); // the session itself is cleared...
    expect(mockedDeleteItem.mock.calls.map(([key]) => key as string).filter(pendingData)).toEqual([]); // ...the pending data is not

    mockedDeleteItem.mockClear();
    await signedIn();
    await act(async () => {
      await authValue.signOut();
    });
    expect(authValue.status).toBe("signedOut");
    expect(mockedDeleteItem.mock.calls.map(([key]) => key as string).filter(pendingData)).toEqual([]);
  });

  it("two sign-outs at once (double tap) run the requests once", async () => {
    await signedIn();
    await act(async () => {
      await Promise.all([authValue.signOut(), authValue.signOut()]);
    });
    expect(mockedUnregisterPush).toHaveBeenCalledTimes(1);
    expect(mockedSignOutRequest).toHaveBeenCalledTimes(1);
    expect(authValue.status).toBe("signedOut");
  });

  it("a 401 while signing out does not start another sign-out", async () => {
    await signedIn();
    let finishLogout!: () => void;
    mockedSignOutRequest.mockImplementationOnce(() => new Promise<void>((resolve) => { finishLogout = resolve; }));
    const signedOut = authValue.signOut();
    await waitFor(() => expect(mockedSignOutRequest).toHaveBeenCalledTimes(1));
    await act(async () => {
      mockOnUnauthorized?.("tok-a");
      finishLogout();
      await signedOut;
    });
    expect(mockedUnregisterPush).toHaveBeenCalledTimes(1);
    expect(mockedSignOutRequest).toHaveBeenCalledTimes(1);
  });

  it("a 401 of the current session clears it locally without sending the revoked token again", async () => {
    await signedIn();
    await act(async () => {
      mockOnUnauthorized?.("tok-a");
    });
    await waitFor(() => expect(authValue.status).toBe("signedOut"));
    expect(mockedUnregisterPush).not.toHaveBeenCalled();
    expect(mockedSignOutRequest).not.toHaveBeenCalled();
    expect(mockedDeleteItem).toHaveBeenCalled();
  });

  it("a late 401 of an earlier session never signs out the current one", async () => {
    await signedIn();
    await act(async () => {
      mockOnUnauthorized?.("tok-old");
      mockOnUnauthorized?.(null);
    });
    expect(authValue.status).toBe("signedIn");
    expect(mockedSignOutRequest).not.toHaveBeenCalled();
  });

  it("a 409 unregistering push (an API that blocks it during a review) still logs out", async () => {
    await signedIn();
    mockedUnregisterPush.mockRejectedValueOnce(new ApiError("conflict", "x", 409, undefined, { reason: "privacy_notice_review_required" }));
    await act(async () => {
      await authValue.signOut();
    });
    expect(mockedSignOutRequest).toHaveBeenCalledTimes(1);
    expect(authValue.status).toBe("signedOut");
  });

  it("a 401 unregistering push means the session is gone: no logout call, local cleanup", async () => {
    await signedIn();
    mockedUnregisterPush.mockRejectedValueOnce(new ApiError("unauthorized", "Unauthenticated.", 401));
    await act(async () => {
      await authValue.signOut();
    });
    expect(mockedSignOutRequest).not.toHaveBeenCalled();
    expect(authValue.status).toBe("signedOut");
  });
});
