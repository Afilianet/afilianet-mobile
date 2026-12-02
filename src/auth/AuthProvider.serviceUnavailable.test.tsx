import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { useEffect } from "react";
import { apiRequest } from "../api/client";
import { fetchMe, signOutRequest } from "../api/endpoints";
import { unregisterPush } from "../services/push";
import { ServiceUnavailableState } from "../components/ServiceUnavailableState";
import { AuthProvider } from "./AuthProvider";
import { useAuth, type AuthContextValue } from "./AuthContext";

// A production build restoring its own session while /me answers a temporary 503.
jest.mock("../config/env", () => ({ config: { apiBaseUrl: "https://api.afilianet.mx", appEnv: "production", apiTimeoutMs: 15000 } }));
const mockStore = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => { mockStore.set(key, value); }),
  deleteItemAsync: jest.fn(async (key: string) => { mockStore.delete(key); }),
}));
jest.mock("expo-crypto", () => ({ CryptoDigestAlgorithm: { SHA256: "SHA-256" }, digestStringAsync: jest.fn(async (_a: string, value: string) => `hash:${value}`) }));
jest.mock("../api/access", () => ({ signInWith: jest.fn(), registerAccount: jest.fn() }));
jest.mock("../services/push", () => ({ unregisterPush: jest.fn() }));
jest.mock("../api/endpoints", () => ({ fetchMe: jest.fn(), signOutRequest: jest.fn(), acceptReferralInvitation: jest.fn() }));
jest.mock("../features/surveys/outbox", () => ({ pendingForAccount: jest.fn(async () => []) }));

const { ApiError } = jest.requireActual("../api/errors");
const UNAVAILABLE = () => new ApiError("server", "Service Unavailable", 503);
const MARKER = "afn.server.origin";
const TOKEN = "afilianet_auth_token";
const OFFLINE_USER = "afn.offline.user";
const ASSISTED_IDS = "afn.assisted.pending.ids";
const ASSISTED = "afn.assisted.pending.request-a";
const PRODUCTION = "https://api.afilianet.mx";

let auth: AuthContextValue;
let signedInTransitions = 0;
function Capture() {
  const value = useAuth();
  useEffect(() => { auth = value; });
  // Stands in for everything that starts syncing when a session becomes usable.
  useEffect(() => { if (value.status === "signedIn") signedInTransitions += 1; }, [value.status]);
  return value.status === "serviceUnavailable" ? <ServiceUnavailableState user={value.user} onRetry={value.retrySession} /> : null;
}

const fetchSpy = jest.fn();
beforeEach(() => {
  jest.clearAllMocks();
  mockStore.clear();
  signedInTransitions = 0;
  global.fetch = fetchSpy as unknown as typeof fetch;
  fetchSpy.mockReset();
});

/** This server's session, its saved profile (for this very token) and one pending assisted draft. */
function ownSession(options: { profileToken?: string; marker?: string } = {}) {
  mockStore.set(MARKER, options.marker ?? PRODUCTION);
  mockStore.set(TOKEN, "prod-token");
  mockStore.set(OFFLINE_USER, JSON.stringify({ tokenHash: `hash:${options.profileToken ?? "prod-token"}`, user: { id: "user-1", first_name: "Carla" } }));
  mockStore.set(ASSISTED_IDS, JSON.stringify(["request-a"]));
  mockStore.set(ASSISTED, JSON.stringify({ sponsorUserId: "user-1", organizationId: "org", apiOrigin: PRODUCTION, input: { client_request_id: "request-a" } }));
}

async function start() {
  await act(async () => {
    await render(<AuthProvider><Capture /></AuthProvider>);
  });
  await waitFor(() => expect(auth.status).not.toBe("loading"));
}

async function tapRetry() {
  await act(async () => {
    fireEvent.press(screen.getByText("Reintentar"));
  });
  await waitFor(() => expect(auth.status).not.toBe("loading"));
}

async function expectNoCredentialSent() {
  expect(signOutRequest).not.toHaveBeenCalled();
  expect(unregisterPush).not.toHaveBeenCalled();
  expect(fetchSpy).not.toHaveBeenCalled();
  fetchSpy.mockResolvedValueOnce({ ok: true, status: 200, headers: { get: () => null }, text: async () => "{}" });
  await apiRequest("/api/v1/probe", { skipOrganization: true }).catch(() => undefined);
  expect(((fetchSpy.mock.calls[0]?.[1]?.headers ?? {}) as Record<string, string>).Authorization).toBeUndefined();
  fetchSpy.mockReset();
}

describe("arranque con /me en 503 temporal", () => {
  it("perfil válido: conserva la sesión, muestra el perfil guardado y los pendientes que esperan sincronización", async () => {
    ownSession();
    (fetchMe as jest.Mock).mockRejectedValue(UNAVAILABLE());
    await start();
    expect(auth.status).toBe("serviceUnavailable");
    expect(auth.user?.first_name).toBe("Carla");
    expect(screen.getByText("El servicio no está disponible temporalmente")).toBeTruthy();
    expect(screen.getByText("La sesión de Carla está guardada en este teléfono.")).toBeTruthy();
    expect(await screen.findByText("1 registro guardado espera sincronización.")).toBeTruthy();
    // Never presented as a missing internet connection.
    expect(screen.queryByText(/conexión|internet/i)).toBeNull();
    expect(mockStore.get(TOKEN)).toBe("prod-token");
    expect(mockStore.has(ASSISTED)).toBe(true);
    expect(fetchMe).toHaveBeenCalledTimes(1);
    await expectNoCredentialSent();
  });

  it("perfil válido sin pendientes que esperen (bloqueados, de otra cuenta o de otro servidor): la línea se omite", async () => {
    ownSession();
    mockStore.set(ASSISTED_IDS, JSON.stringify(["blocked", "other-account", "other-server"]));
    mockStore.set("afn.assisted.pending.blocked", JSON.stringify({ sponsorUserId: "user-1", apiOrigin: PRODUCTION, blocked: { reason: "kyc_unavailable", at: "x" }, input: { client_request_id: "blocked" } }));
    mockStore.set("afn.assisted.pending.other-account", JSON.stringify({ sponsorUserId: "user-2", apiOrigin: PRODUCTION, input: { client_request_id: "other-account" } }));
    mockStore.set("afn.assisted.pending.other-server", JSON.stringify({ sponsorUserId: "user-1", apiOrigin: "https://staging-api.afilianet.mx", input: { client_request_id: "other-server" } }));
    (fetchMe as jest.Mock).mockRejectedValue(UNAVAILABLE());
    await start();
    expect(screen.getByText("La sesión de Carla está guardada en este teléfono.")).toBeTruthy();
    // Let the local count finish before checking that the line stays out.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(screen.queryByTestId("service-unavailable-pending")).toBeNull();
  });

  it("sin perfil guardado: estado recuperable, sin inventar datos", async () => {
    ownSession();
    mockStore.delete(OFFLINE_USER);
    (fetchMe as jest.Mock).mockRejectedValue(UNAVAILABLE());
    await start();
    expect(auth.status).toBe("serviceUnavailable");
    expect(auth.user).toBeNull();
    expect(screen.getByText("Tu sesión está guardada en este teléfono.")).toBeTruthy();
    // Without this account's profile nothing can be counted for it: the line is left out.
    expect(screen.queryByTestId("service-unavailable-pending")).toBeNull();
    expect(screen.getByText("Reintentar")).toBeTruthy();
  });

  it("perfil guardado de otra sesión (otro token): no se muestra", async () => {
    ownSession({ profileToken: "another-token" });
    (fetchMe as jest.Mock).mockRejectedValue(UNAVAILABLE());
    await start();
    expect(auth.status).toBe("serviceUnavailable");
    expect(auth.user).toBeNull();
    expect(screen.queryByText(/Carla/)).toBeNull();
  });

  it("sesión y perfil de otro entorno: se cierran en el teléfono antes de consultar /me; nunca llega al 503", async () => {
    ownSession({ marker: "https://staging-api.afilianet.mx" });
    (fetchMe as jest.Mock).mockRejectedValue(UNAVAILABLE());
    await start();
    expect(auth.status).toBe("signedOut");
    expect(fetchMe).not.toHaveBeenCalled();
    expect(mockStore.has(OFFLINE_USER)).toBe(false);
    expect(mockStore.has(ASSISTED)).toBe(true);
  });

  it("503 persistente: «Reintentar» consulta /me una vez más y sigue igual; nada reintenta solo", async () => {
    jest.useFakeTimers();
    try {
      ownSession();
      (fetchMe as jest.Mock).mockRejectedValue(UNAVAILABLE());
      await start();
      await act(async () => { jest.advanceTimersByTime(10 * 60_000); });
      expect(fetchMe).toHaveBeenCalledTimes(1);
      await tapRetry();
      expect(fetchMe).toHaveBeenCalledTimes(2);
      expect(auth.status).toBe("serviceUnavailable");
      await act(async () => { jest.advanceTimersByTime(10 * 60_000); });
      expect(fetchMe).toHaveBeenCalledTimes(2);
      expect(signedInTransitions).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it("recuperación: «Reintentar» con /me correcto vuelve a funcionar sin reiniciar, con los datos del servidor", async () => {
    ownSession();
    (fetchMe as jest.Mock).mockRejectedValueOnce(UNAVAILABLE()).mockResolvedValueOnce({ id: "user-1", first_name: "Carla Servidor" });
    await start();
    await tapRetry();
    expect(auth.status).toBe("signedIn");
    expect(auth.user?.first_name).toBe("Carla Servidor");
    expect(mockStore.has(ASSISTED)).toBe(true);
    expect(signedInTransitions).toBe(1);
  });

  it("401 al reintentar: cierra la sesión como siempre y conserva los pendientes", async () => {
    ownSession();
    (fetchMe as jest.Mock).mockRejectedValueOnce(UNAVAILABLE()).mockRejectedValueOnce(new ApiError("unauthorized", "Unauthenticated.", 401));
    await start();
    await tapRetry();
    expect(auth.status).toBe("signedOut");
    expect(mockStore.has(TOKEN)).toBe(false);
    expect(mockStore.has(ASSISTED)).toBe(true);
    // The token the server refused is never sent again (no logout, no push removal).
    expect(signOutRequest).not.toHaveBeenCalled();
    expect(unregisterPush).not.toHaveBeenCalled();
  });

  it("doble toque en «Reintentar»: una sola consulta y una sola recuperación (no duplica sincronizaciones)", async () => {
    ownSession();
    let answer!: (value: unknown) => void;
    (fetchMe as jest.Mock)
      .mockRejectedValueOnce(UNAVAILABLE())
      .mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    await start();
    const retry = auth.retrySession;
    let first!: Promise<void>;
    let second!: Promise<void>;
    await act(async () => {
      first = retry();
      second = retry();
    });
    await act(async () => {
      answer({ id: "user-1", first_name: "Carla" });
      await Promise.all([first, second]);
    });
    expect(fetchMe).toHaveBeenCalledTimes(2);
    expect(auth.status).toBe("signedIn");
    expect(signedInTransitions).toBe(1);
  });
});

describe("lo que NO cambia", () => {
  it("403 al restaurar conserva su tratamiento: no es «servicio no disponible»", async () => {
    ownSession();
    (fetchMe as jest.Mock).mockRejectedValue(new ApiError("forbidden", "Forbidden.", 403));
    await start();
    expect(auth.status).toBe("signedIn");
    expect(auth.error?.kind).toBe("forbidden");
    expect(screen.queryByTestId("service-unavailable")).toBeNull();
  });

  it("otros 5xx al restaurar (no 503) conservan el tratamiento anterior", async () => {
    ownSession();
    (fetchMe as jest.Mock).mockRejectedValue(new ApiError("server", "Bad Gateway", 502));
    await start();
    expect(auth.status).toBe("signedIn");
  });

  it("un 503 de SMS o KYC con la sesión ya abierta no cambia el estado de la sesión", async () => {
    ownSession();
    (fetchMe as jest.Mock).mockResolvedValue({ id: "user-1", first_name: "Carla" });
    await start();
    expect(auth.status).toBe("signedIn");
    fetchSpy.mockResolvedValueOnce({ ok: false, status: 503, headers: { get: () => null }, text: async () => JSON.stringify({ reason: "sms_unavailable" }) });
    await act(async () => {
      await apiRequest("/api/v1/auth/phone-verification", { method: "POST", skipOrganization: true }).catch(() => undefined);
    });
    expect(auth.status).toBe("signedIn");
    expect(screen.queryByTestId("service-unavailable")).toBeNull();
  });
});
