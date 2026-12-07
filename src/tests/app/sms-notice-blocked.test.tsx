import { act, fireEvent, render } from "@testing-library/react-native";
import ForgotPasswordScreen from "../../app/(auth)/forgot-password";
import RegisterScreen from "../../app/(auth)/register";
import VerifyAccountScreen from "../../app/verify-account";
import { changePhone, requestPasswordRecovery, requestPhoneVerification } from "../../api/access";
import { AuthContext, type AuthContextValue } from "../../auth/AuthContext";
import { PhoneChangeCard } from "../../components/account/PhoneChangeCard";
import type { User } from "../../types/api";

/**
 * API #215, last resort: no notice can be shown at all (neither the server's,
 * a cached one, nor the shipped copy). Only the SMS is refused, with a
 * recoverable message; everything else (e.g. email) keeps working.
 */
const mockRetry = jest.fn();
jest.mock("../../features/sms/useSmsNotice", () => ({ useSmsNotice: () => ({ notice: null, retry: mockRetry }) }));
jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn(), replace: jest.fn(), push: jest.fn(), dismissTo: jest.fn() }) }));
jest.mock("../../auth/pendingReferral", () => ({ usePendingReferral: () => null, pendingReferralPath: () => "/" }));
jest.mock("../../api/access", () => ({
  ...jest.requireActual("../../api/access"),
  changePhone: jest.fn(),
  requestPasswordRecovery: jest.fn(async () => ({ retryAfterSeconds: 60 })),
  requestPhoneVerification: jest.fn(),
  requestEmailVerification: jest.fn(),
}));

const UNAVAILABLE = "No pudimos mostrar el aviso sobre el SMS, así que no enviamos ningún código. Inténtalo de nuevo.";
type View = Awaited<ReturnType<typeof render>>;
const press = (view: View, text: string) => act(async () => { fireEvent.press(view.getByText(text)); });
const type = (view: View, label: string, value: string) => act(async () => { fireEvent.changeText(view.getByLabelText(label), value); });

const USER: User = {
  id: "user-1", first_name: "Ana", last_name: "Pérez", email: "ana@example.com", phone: "+525512345678", status: "active",
  email_verified_at: "2026-10-01T00:00:00Z", phone_verified_at: null, last_login_at: null, created_at: "2026-10-01T00:00:00Z",
} as User;

function auth(overrides: Partial<AuthContextValue> = {}): AuthContextValue {
  return {
    status: "signedOut", user: null, error: null, signIn: jest.fn(), register: jest.fn(), registerFromReferral: jest.fn(),
    refreshUser: jest.fn(), onboardingRoute: null, consumeOnboardingRoute: jest.fn(), signOut: jest.fn(), retrySession: jest.fn(),
    ...overrides,
  };
}

async function mount(element: React.ReactElement) {
  let view!: View;
  await act(async () => { view = await render(element); });
  return view;
}

beforeEach(() => jest.clearAllMocks());

it("recovery by phone: the code is not requested; the message offers a retry; recovery by email still works", async () => {
  const view = await mount(<ForgotPasswordScreen />);
  await press(view, "Celular");
  expect(view.getByTestId("sms-notice-unavailable")).toBeTruthy();
  await type(view, "Número de celular", "55 1234 5678");
  await press(view, "Enviar código por SMS");
  expect(requestPasswordRecovery).not.toHaveBeenCalled();
  expect(view.getAllByText(UNAVAILABLE).length).toBeGreaterThan(0);
  await press(view, "Reintentar");
  expect(mockRetry).toHaveBeenCalled();

  await press(view, "Correo");
  await type(view, "Correo electrónico", "ana@example.com");
  await press(view, "Enviar enlace de recuperación");
  expect(requestPasswordRecovery).toHaveBeenCalledWith({ email: "ana@example.com" });
});

it("sign-up: with a phone it is refused before anything is sent; with email only it goes through", async () => {
  const register = jest.fn(async () => undefined);
  const view = await mount(<AuthContext.Provider value={auth({ register })}><RegisterScreen /></AuthContext.Provider>);
  await type(view, "Nombre", "Ana");
  await type(view, "Apellidos", "Pérez");
  await type(view, "Número de celular", "55 1234 5678");
  await type(view, "Contraseña", "secret123");
  await type(view, "Confirma tu contraseña", "secret123");
  await press(view, "Crear cuenta");
  expect(register).not.toHaveBeenCalled();

  await type(view, "Número de celular", "");
  await type(view, "Correo electrónico", "ana@example.com");
  await press(view, "Crear cuenta");
  expect(register).toHaveBeenCalledTimes(1);
});

it("verify account: the SMS code is not requested", async () => {
  const value = auth({ status: "signedIn", user: USER, refreshUser: jest.fn(async () => USER) });
  const view = await mount(<AuthContext.Provider value={value}><VerifyAccountScreen /></AuthContext.Provider>);
  await press(view, "Enviar código por SMS");
  expect(requestPhoneVerification).not.toHaveBeenCalled();
  expect(view.getAllByText(UNAVAILABLE).length).toBeGreaterThan(0);
});

it("change phone: the code to the new number is not requested", async () => {
  const view = await mount(<PhoneChangeCard user={{ ...USER, phone: null, pending_phone: null } as User} refreshUser={jest.fn()} />);
  await press(view, "Agregar celular");
  await type(view, "Número de celular", "55 1234 5678");
  await press(view, "Enviar código");
  expect(changePhone).not.toHaveBeenCalled();
  expect(view.getAllByText(UNAVAILABLE).length).toBeGreaterThan(0);
});
