import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { useEffect } from "react";
import { apiRequest } from "../api/client";
import { fetchMe, signOutRequest } from "../api/endpoints";
import { unregisterPush } from "../services/push";
import { OriginUnverifiedState } from "../components/OriginUnverifiedState";
import { AuthProvider } from "./AuthProvider";
import { useAuth, type AuthContextValue } from "./AuthContext";

// A production build. The phone's secure storage can fail on one chosen operation.
jest.mock("../config/env", () => ({ config: { apiBaseUrl: "https://api.afilianet.mx", appEnv: "production", apiTimeoutMs: 15000 } }));
const mockStore = new Map<string, string>();
const mockFail: { get?: string; delete?: string; set?: string } = {};
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async (key: string) => {
    if (mockFail.get === key) throw new Error("keystore read");
    return mockStore.get(key) ?? null;
  }),
  setItemAsync: jest.fn(async (key: string, value: string) => {
    if (mockFail.set === key) throw new Error("keystore write");
    mockStore.set(key, value);
  }),
  deleteItemAsync: jest.fn(async (key: string) => {
    if (mockFail.delete === key) throw new Error("keystore delete");
    mockStore.delete(key);
  }),
}));
jest.mock("expo-crypto", () => ({ CryptoDigestAlgorithm: { SHA256: "SHA-256" }, digestStringAsync: jest.fn(async (_a: string, value: string) => `hash:${value}`) }));
jest.mock("../api/access", () => ({ signInWith: jest.fn(), registerAccount: jest.fn() }));
jest.mock("../services/push", () => ({ unregisterPush: jest.fn() }));
jest.mock("../api/endpoints", () => ({ fetchMe: jest.fn(), signOutRequest: jest.fn(), acceptReferralInvitation: jest.fn() }));

const MARKER = "afn.server.origin";
const TOKEN = "afilianet_auth_token";
const OFFLINE_USER = "afn.offline.user";
const ASSISTED = "afn.assisted.pending.request-a";
const PRODUCTION = "https://api.afilianet.mx";
const ACTIVE_ORG = "afilianet_active_organization_id";

let auth: AuthContextValue;
function Capture() {
  const value = useAuth();
  useEffect(() => { auth = value; });
  return value.status === "originUnverified" ? <OriginUnverifiedState onRetry={value.retryOriginCheck} /> : null;
}

const fetchSpy = jest.fn();
beforeEach(() => {
  jest.clearAllMocks();
  mockStore.clear();
  for (const key of Object.keys(mockFail) as (keyof typeof mockFail)[]) delete mockFail[key];
  global.fetch = fetchSpy as unknown as typeof fetch;
  fetchSpy.mockReset();
});

/** A phone that ran the staging beta: its token, its offline profile and one pending assisted draft. */
function stagingPhone(marker?: string) {
  mockStore.set(TOKEN, "staging-token");
  mockStore.set(OFFLINE_USER, JSON.stringify({ tokenHash: "hash:staging-token", user: { id: "staging-user", first_name: "Staging" } }));
  mockStore.set(ASSISTED, JSON.stringify({ sponsorUserId: "staging-user", organizationId: "org" }));
  mockStore.set(ACTIVE_ORG, "staging-org");
  if (marker) mockStore.set(MARKER, marker);
}

function network(online: boolean) {
  // Whatever /me would answer: online it succeeds, offline it cannot reach the server.
  if (online) (fetchMe as jest.Mock).mockResolvedValue({ id: "staging-user", first_name: "Staging" });
  else (fetchMe as jest.Mock).mockRejectedValue(Object.assign(new Error("offline"), { name: "ApiError", kind: "offline" }));
}

async function start() {
  await act(async () => {
    await render(<AuthProvider><Capture /></AuthProvider>);
  });
  await waitFor(() => expect(auth.status).not.toBe("loading"));
}

async function expectNothingOfTheStoredSessionUsed() {
  expect(auth.status).toBe("originUnverified");
  expect(auth.user).toBeNull();
  expect(fetchMe).not.toHaveBeenCalled();
  expect(signOutRequest).not.toHaveBeenCalled();
  expect(unregisterPush).not.toHaveBeenCalled();
  expect(fetchSpy).not.toHaveBeenCalled();
  // Anything that syncs goes through the API client: it carries no credential now.
  fetchSpy.mockResolvedValueOnce({ ok: true, status: 200, headers: { get: () => null }, text: async () => "{}" });
  await apiRequest("/api/v1/probe", { skipOrganization: true }).catch(() => undefined);
  const headers = (fetchSpy.mock.calls[0]?.[1]?.headers ?? {}) as Record<string, string>;
  expect(headers.Authorization).toBeUndefined();
  // Pending records are kept.
  expect(mockStore.has(ASSISTED)).toBe(true);
  expect(screen.getByTestId("origin-unverified")).toBeTruthy();
  expect(screen.getByText("Reintentar")).toBeTruthy();
}

describe.each([["con conexión", true], ["sin conexión", false]])("AuthProvider, servidor sin comprobar (%s)", (_label, online) => {
  it("fallo al leer el marcador: no restaura la sesión ni su perfil offline y no envía su token", async () => {
    stagingPhone(PRODUCTION);
    network(online);
    mockFail.get = MARKER;
    await start();
    await expectNothingOfTheStoredSessionUsed();
    // Nothing was deleted on an unreadable marker: the next check decides.
    expect(mockStore.get(TOKEN)).toBe("staging-token");
  });

  it("fallo al borrar el token de otro servidor: no restaura nada", async () => {
    stagingPhone();
    network(online);
    mockFail.delete = TOKEN;
    await start();
    await expectNothingOfTheStoredSessionUsed();
  });

  it("fallo al guardar el marcador nuevo: no restaura nada aunque la limpieza ya se hizo", async () => {
    stagingPhone();
    network(online);
    mockFail.set = MARKER;
    await start();
    await expectNothingOfTheStoredSessionUsed();
    expect(mockStore.has(TOKEN)).toBe(false);
  });

  it("reintentar, ya sin fallo: la sesión de otro servidor termina cerrada, sin peticiones, y los pendientes siguen", async () => {
    stagingPhone();
    network(online);
    mockFail.delete = TOKEN;
    await start();
    expect(auth.status).toBe("originUnverified");
    delete mockFail.delete;
    await act(async () => {
      fireEvent.press(screen.getByText("Reintentar"));
    });
    await waitFor(() => expect(auth.status).toBe("signedOut"));
    expect(fetchMe).not.toHaveBeenCalled();
    expect(signOutRequest).not.toHaveBeenCalled();
    expect(mockStore.has(TOKEN)).toBe(false);
    expect(mockStore.has(OFFLINE_USER)).toBe(false);
    expect(mockStore.get(MARKER)).toBe(PRODUCTION);
    expect(mockStore.has(ASSISTED)).toBe(true);
  });
});

describe.each([["con conexión", true], ["sin conexión", false]])("AuthProvider, vc26 sin marcador con la limpieza a medias (%s)", (_label, online) => {
  it("falla de verdad al borrar el perfil offline; el reintento completa la limpieza antes de confirmar producción, sin peticiones y con los pendientes intactos", async () => {
    stagingPhone();
    network(online);
    mockFail.delete = OFFLINE_USER;
    await start();
    // First attempt: the token went, the offline profile could not be deleted.
    expect(auth.status).toBe("originUnverified");
    expect(mockStore.has(TOKEN)).toBe(false);
    expect(mockStore.has(OFFLINE_USER)).toBe(true);
    expect(mockStore.has(ACTIVE_ORG)).toBe(true);
    expect(mockStore.has(MARKER)).toBe(false);

    delete mockFail.delete;
    await act(async () => {
      fireEvent.press(screen.getByText("Reintentar"));
    });
    await waitFor(() => expect(auth.status).toBe("signedOut"));

    // Cleanup finished BEFORE production was recorded.
    expect(mockStore.has(OFFLINE_USER)).toBe(false);
    expect(mockStore.has(ACTIVE_ORG)).toBe(false);
    expect(mockStore.get(MARKER)).toBe(PRODUCTION);
    const { setItemAsync, deleteItemAsync } = jest.requireMock("expo-secure-store");
    const order = [...(deleteItemAsync as jest.Mock).mock.invocationCallOrder].pop()!;
    const markerWrite = (setItemAsync as jest.Mock).mock.calls.findIndex(([key]: [string]) => key === MARKER);
    expect((setItemAsync as jest.Mock).mock.invocationCallOrder[markerWrite]).toBeGreaterThan(order);
    // No request, and the pending draft is intact.
    expect(fetchMe).not.toHaveBeenCalled();
    expect(signOutRequest).not.toHaveBeenCalled();
    expect(unregisterPush).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(auth.user).toBeNull();
    expect(mockStore.get(ASSISTED)).toBe(JSON.stringify({ sponsorUserId: "staging-user", organizationId: "org" }));
  });
});

describe("AuthProvider, restauración normal del mismo servidor", () => {
  it("con conexión: /me y sesión abierta", async () => {
    mockStore.set(MARKER, PRODUCTION);
    mockStore.set(TOKEN, "prod-token");
    (fetchMe as jest.Mock).mockResolvedValue({ id: "prod-user", first_name: "Prod" });
    await start();
    expect(auth.status).toBe("signedIn");
    expect(auth.user?.first_name).toBe("Prod");
    expect(fetchMe).toHaveBeenCalledTimes(1);
  });

  it("sin conexión: conserva el token y muestra su perfil offline", async () => {
    mockStore.set(MARKER, PRODUCTION);
    mockStore.set(TOKEN, "prod-token");
    mockStore.set(OFFLINE_USER, JSON.stringify({ tokenHash: "hash:prod-token", user: { id: "prod-user", first_name: "Offline" } }));
    const { ApiError } = jest.requireActual("../api/errors");
    (fetchMe as jest.Mock).mockRejectedValue(new ApiError("offline", "Unable to reach the server."));
    await start();
    expect(auth.status).toBe("signedIn");
    expect(auth.user?.first_name).toBe("Offline");
    expect(mockStore.get(TOKEN)).toBe("prod-token");
  });
});
