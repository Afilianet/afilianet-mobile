import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { Linking } from "react-native";
import ForgotPasswordScreen from "../../app/(auth)/forgot-password";
import RegisterScreen from "../../app/(auth)/register";
import { configureApiClient } from "../../api/client";
import { AuthContext, type AuthContextValue } from "../../auth/AuthContext";
import { PUBLIC_PRIVACY_URL } from "../../config/publicPrivacy";
import { BUNDLED_SMS_NOTICE } from "../../features/sms/smsNotice";

/**
 * API #215: the SMS notice is on screen before any action that sends an SMS.
 * Informative only: nothing is accepted and nothing about it is sent back.
 */
jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn(), replace: jest.fn(), push: jest.fn() }) }));
jest.mock("../../auth/pendingReferral", () => ({ usePendingReferral: () => null }));
jest.mock("../../config/env", () => ({ config: { apiBaseUrl: "https://api.test", apiTimeoutMs: 5000 } }));

const SERVER = { version: "2026-12-08.1", text: "Aviso de SMS publicado por el servidor, con su versión más reciente." };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const originalFetch = global.fetch;
const fetchMock = jest.fn();
let noticeResponse: () => Promise<Response>;

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  noticeResponse = async () => json({ data: SERVER });
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string) => {
    if (url.endsWith("/api/v1/auth/sms-notice")) return noticeResponse();
    if (url.endsWith("/api/v1/auth/forgot-password")) return json({ message: "ok", retry_after: 60 });
    return json({ message: "Not Found" }, 404);
  });
  global.fetch = fetchMock as typeof fetch;
  configureApiClient({ getToken: () => null, getOrganizationId: () => null });
});
afterEach(() => {
  global.fetch = originalFetch;
});

const smsCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/auth/forgot-password"));

async function openPhoneRecovery() {
  let screen!: Awaited<ReturnType<typeof render>>;
  await act(async () => {
    screen = await render(<ForgotPasswordScreen />);
  });
  await act(async () => {
    fireEvent.press(screen.getByText("Celular"));
  });
  return screen;
}

describe("Aviso de SMS en la recuperación por celular", () => {
  it("is on screen before sending, in the server's current version, and sends nothing about it", async () => {
    const screen = await openPhoneRecovery();
    await waitFor(() => expect(screen.getByTestId("sms-notice-text").props.children).toBe(SERVER.text));
    expect(screen.getByText("Enviar código por SMS")).toBeTruthy();
    expect(smsCalls()).toHaveLength(0);

    await act(async () => {
      fireEvent.changeText(screen.getByLabelText("Número de celular"), "55 1234 5678");
    });
    await act(async () => {
      fireEvent.press(screen.getByText("Enviar código por SMS"));
    });
    await waitFor(() => expect(smsCalls()).toHaveLength(1));
    // No acceptance, version or flag travels with the request.
    expect(smsCalls()[0][1].body).toBe(JSON.stringify({ phone: "+525512345678" }));
    // The resend on the code step shows it again.
    expect(screen.getByTestId("sms-notice-text")).toBeTruthy();
    await expect(AsyncStorage.getItem("afn.smsNotice:https://api.test")).resolves.toBe(JSON.stringify(SERVER));
  });

  it("the endpoint failing never blocks: the shipped copy is shown and the code can be sent", async () => {
    noticeResponse = async () => json({ message: "Server Error" }, 500);
    const screen = await openPhoneRecovery();
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/sms-notice"))).toBe(true));
    expect(screen.getByTestId("sms-notice-text").props.children).toBe(BUNDLED_SMS_NOTICE.text);
    await act(async () => {
      fireEvent.changeText(screen.getByLabelText("Número de celular"), "55 1234 5678");
    });
    await act(async () => {
      fireEvent.press(screen.getByText("Enviar código por SMS"));
    });
    await waitFor(() => expect(smsCalls()).toHaveLength(1));
  });

  it("offline, a notice cached earlier from this server is shown", async () => {
    const cached = { version: "2026-12-07.5", text: "Aviso de SMS guardado de una consulta anterior al servidor." };
    await AsyncStorage.setItem("afn.smsNotice:https://api.test", JSON.stringify(cached));
    noticeResponse = async () => {
      throw new TypeError("Network request failed");
    };
    const screen = await openPhoneRecovery();
    await waitFor(() => expect(screen.getByTestId("sms-notice-text").props.children).toBe(cached.text));
  });

  it("the privacy notice link opens the public notice", async () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true as never);
    const screen = await openPhoneRecovery();
    await act(async () => {
      fireEvent.press(screen.getByText("Aviso de privacidad"));
    });
    expect(open).toHaveBeenCalledWith(PUBLIC_PRIVACY_URL);
    expect(PUBLIC_PRIVACY_URL).toBe("https://afilianet.mx/privacidad");
    open.mockRestore();
  });
});

describe("Aviso de SMS en el registro", () => {
  const register = jest.fn();
  function auth(): AuthContextValue {
    return {
      status: "signedOut", user: null, error: null, signIn: jest.fn(), register, registerFromReferral: jest.fn(),
      refreshUser: jest.fn(), onboardingRoute: null, consumeOnboardingRoute: jest.fn(), signOut: jest.fn(), retrySession: jest.fn(),
    };
  }

  it("appears once a mobile number is typed (that sign-up sends the code by SMS), and the sign-up carries nothing about it", async () => {
    register.mockResolvedValue(undefined);
    let screen!: Awaited<ReturnType<typeof render>>;
    await act(async () => {
      screen = await render(<AuthContext.Provider value={auth()}><RegisterScreen /></AuthContext.Provider>);
    });
    expect(screen.queryByTestId("sms-notice")).toBeNull();
    await act(async () => {
      fireEvent.changeText(screen.getByLabelText("Nombre"), "Ana");
      fireEvent.changeText(screen.getByLabelText("Apellidos"), "Pérez");
      fireEvent.changeText(screen.getByLabelText("Número de celular"), "55 1234 5678");
      fireEvent.changeText(screen.getByLabelText("Contraseña"), "secret123");
      fireEvent.changeText(screen.getByLabelText("Confirma tu contraseña"), "secret123");
    });
    expect(screen.getByTestId("sms-notice")).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByText("Crear cuenta"));
    });
    expect(register).toHaveBeenCalledTimes(1);
    expect(Object.keys(register.mock.calls[0][0]).sort()).toEqual(["first_name", "last_name", "password", "password_confirmation", "phone"]);
  });
});
