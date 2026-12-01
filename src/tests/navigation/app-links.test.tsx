import { screen } from "@testing-library/react-native";
import { act, renderRouter } from "expo-router/testing-library";
import { Text } from "react-native";
import { useLocalSearchParams } from "expo-router";
import RootLayout from "../../app/_layout";
import * as NativeIntent from "../../app/+native-intent";
import OtherEnvironmentLinkScreen from "../../app/join/otro-entorno";

/**
 * App Links on com.afilianet.mobile (production), through the REAL root layout
 * (redirect guard included) and the REAL +native-intent:
 * - app closed: the link is the system's initial URL (expo-linking
 *   getLinkingURL), not a router location, so Expo Router's native start path
 *   (getInitialURL → redirectSystemPath) runs as on a phone;
 * - app open: the link arrives as a "url" event.
 * With and without a session. The join screen itself is covered by
 * join.test.tsx: it never accepts an invitation by itself.
 */
jest.setTimeout(30_000);
jest.mock("../../config/env", () => ({
  ...jest.requireActual("../../config/env"),
  config: {
    ...jest.requireActual("../../config/env").config,
    appEnv: "production",
    apiBaseUrl: "https://api.afilianet.mx",
    referralLandingUrl: "https://admin.afilianet.mx/join",
  },
}));
jest.mock("../../services/analytics", () => ({ analytics: { capture: jest.fn(), identify: jest.fn(), reset: jest.fn() } }));

let mockInitialLink: string | null = null;
let mockUrlListener: ((event: { url: string }) => void) | undefined;
// expo-router/testing-library registers its own expo-linking mock (it wins over a
// jest.mock here), so the loaded module's functions are spied on instead.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ExpoLinking = require("expo-linking") as typeof import("expo-linking");

jest.mock("../../services/sentry", () => ({ initSentry: jest.fn() }));
jest.mock("../../services/push", () => ({ registerPush: jest.fn().mockResolvedValue(true), unregisterPush: jest.fn() }));
jest.mock("expo-notifications", () => ({
  addPushTokenListener: () => ({ remove: jest.fn() }),
  addNotificationResponseReceivedListener: () => ({ remove: jest.fn() }),
  getLastNotificationResponseAsync: jest.fn().mockResolvedValue(null),
  clearLastNotificationResponseAsync: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("expo-font", () => ({ useFonts: () => [true, null], isLoaded: () => true, loadAsync: jest.fn() }));
jest.mock("../../auth/AuthProvider", () => ({ AuthProvider: ({ children }: { children: React.ReactNode }) => children }));
let mockAuthStatus: "signedIn" | "signedOut" = "signedOut";
jest.mock("../../auth/AuthContext", () => ({
  useAuth: () => ({
    status: mockAuthStatus,
    user: mockAuthStatus === "signedIn" ? { id: "user-1" } : null,
    onboardingRoute: null,
    retryOriginCheck: jest.fn(),
  }),
}));
const ORG = { id: "org-a", name: "Org A", slug: "org-a", status: "active", my_role: "affiliate", my_membership_status: "active", has_affiliate_profile: true };
jest.mock("../../state/OrganizationProvider", () => ({ OrganizationProvider: ({ children }: { children: React.ReactNode }) => children }));
jest.mock("../../state/OrganizationContext", () => ({
  useOrganization: () => ({ status: "ready", organizations: [ORG], activeOrganization: ORG, error: null, selectOrganization: jest.fn(), refresh: jest.fn() }),
}));
jest.mock("../../api/privacy", () => ({ fetchMyPrivacy: jest.fn().mockResolvedValue(null), myPrivacyKey: (id: string) => ["privacy", id] }));
jest.mock("../../services/foreignPending", () => ({
  ...jest.requireActual("../../services/foreignPending"),
  countForeignPending: jest.fn().mockResolvedValue({ assisted: 0, surveyResponses: 0, surveyDrafts: 0 }),
}));

function JoinStub() {
  const { organizationId, code } = useLocalSearchParams<{ organizationId: string; code: string }>();
  return <Text>{`unirse:${organizationId}/${code}`}</Text>;
}

const routes = {
  _layout: RootLayout,
  "+native-intent": NativeIntent,
  "(auth)/login": () => <Text>pantalla:login</Text>,
  "(app)/index": () => <Text>pantalla:inicio</Text>,
  "join/[organizationId]/[code]": JoinStub,
  "join/otro-entorno": OtherEnvironmentLinkScreen,
};

async function launch(link: string | null) {
  mockInitialLink = link;
  // null: no router location, so the native start path reads the system's initial URL.
  const app = renderRouter(routes, { initialUrl: null as unknown as string });
  await (app as unknown as Promise<unknown>);
  // Wrapped: the render result is thenable, so an async function would unwrap it.
  return { app };
}

beforeEach(() => {
  mockInitialLink = null;
  mockUrlListener = undefined;
  // Jest runs this preset as iOS: Expo Router reads the start link with getLinkingURL.
  jest.spyOn(ExpoLinking, "getLinkingURL").mockImplementation(() => mockInitialLink);
  jest.spyOn(ExpoLinking, "addEventListener").mockImplementation(((_type: string, listener: (event: { url: string }) => void) => {
    mockUrlListener = listener;
    return { remove: () => undefined };
  }) as unknown as typeof ExpoLinking.addEventListener);
});

afterEach(() => jest.restoreAllMocks());

describe.each([
  ["sin sesión", "signedOut" as const, "pantalla:login"],
  ["con sesión", "signedIn" as const, "pantalla:inicio"],
])("App Links %s", (_label, status, home) => {
  beforeEach(() => {
    mockAuthStatus = status;
  });

  it("app cerrada: la liga de producción abre la invitación", async () => {
    const { app } = await launch("https://admin.afilianet.mx/join/org-1/AFF100");
    expect(await screen.findByText("unirse:org-1/AFF100")).toBeTruthy();
    expect(app.getPathname()).toBe("/join/org-1/AFF100");
  });

  it("app cerrada: una liga de pruebas se rechaza y no abre la invitación", async () => {
    await launch("https://staging-admin.afilianet.mx/join/org-1/AFF100");
    expect(await screen.findByText("Esta liga es de otro entorno de Afilianet")).toBeTruthy();
    expect(screen.queryByText(/^unirse:/)).toBeNull();
  });

  it("app abierta: una liga ajena se ignora, la de producción abre la invitación y la de pruebas se rechaza", async () => {
    const { app } = await launch(null);
    expect(await screen.findByText(home)).toBeTruthy();
    expect(mockUrlListener).toBeDefined();

    await act(async () => {
      mockUrlListener!({ url: "https://evil.example/join/x/y" });
    });
    expect(screen.getByText(home)).toBeTruthy();

    await act(async () => {
      mockUrlListener!({ url: "https://admin.afilianet.mx/join/org-2/AFF200" });
    });
    expect(await screen.findByText("unirse:org-2/AFF200")).toBeTruthy();
    expect(app.getPathname()).toBe("/join/org-2/AFF200");

    await act(async () => {
      mockUrlListener!({ url: "https://staging-admin.afilianet.mx/join/org-3/AFF300" });
    });
    expect(await screen.findByText("Esta liga es de otro entorno de Afilianet")).toBeTruthy();
  });
});

it("+native-intent never throws, whatever arrives", () => {
  expect(() => NativeIntent.redirectSystemPath({ path: "%%%", initial: true })).not.toThrow();
  expect(NativeIntent.redirectSystemPath({ path: "%%%", initial: true })).toBe("%%%");
});
