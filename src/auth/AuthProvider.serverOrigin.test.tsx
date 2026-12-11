import { act, render, waitFor } from "@testing-library/react-native";
import { useEffect } from "react";
import * as SecureStore from "expo-secure-store";
import { fetchMe, signOutRequest } from "../api/endpoints";
import { unregisterPush } from "../services/push";
import { AuthProvider } from "./AuthProvider";
import { useAuth, type AuthContextValue } from "./AuthContext";

// A production build started on a phone that ran the staging beta (vc26 or earlier).
jest.mock("../config/env", () => ({ config: { apiBaseUrl: "https://api.afilianet.mx", appEnv: "production", apiTimeoutMs: 15000 } }));
const mockStore = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => { mockStore.set(key, value); }),
  deleteItemAsync: jest.fn(async (key: string) => { mockStore.delete(key); }),
}));
jest.mock("../api/access", () => ({ signInWith: jest.fn(), registerAccount: jest.fn() }));
jest.mock("../services/push", () => ({ unregisterPush: jest.fn() }));
jest.mock("../api/endpoints", () => ({ fetchMe: jest.fn(), signOutRequest: jest.fn(), acceptReferralInvitation: jest.fn() }));

let authValue: AuthContextValue;
function Capture() {
  const auth = useAuth();
  useEffect(() => { authValue = auth; });
  return null;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockStore.clear();
});

it("never sends the staging token to production: the session is closed on the phone and pending drafts stay", async () => {
  mockStore.set("afilianet_auth_token", "staging-token");
  mockStore.set("afn.offline.user", JSON.stringify({ tokenHash: "x", user: { id: "staging-user" } }));
  mockStore.set("afn.assisted.pending.ids", JSON.stringify(["request-a"]));
  mockStore.set("afn.assisted.pending.request-a", JSON.stringify({ sponsorUserId: "staging-user", organizationId: "org" }));
  const fetchSpy = jest.spyOn(global, "fetch");

  await act(async () => {
    await render(<AuthProvider><Capture /></AuthProvider>);
  });
  await waitFor(() => expect(authValue.status).toBe("signedOut"));

  expect(fetchMe).not.toHaveBeenCalled();
  expect(signOutRequest).not.toHaveBeenCalled();
  expect(unregisterPush).not.toHaveBeenCalled();
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(mockStore.has("afilianet_auth_token")).toBe(false);
  expect(mockStore.get("afn.server.origin")).toBe("https://api.afilianet.mx");
  expect(mockStore.has("afn.assisted.pending.request-a")).toBe(true);
  expect(SecureStore.deleteItemAsync).not.toHaveBeenCalledWith("afn.assisted.pending.request-a");
  fetchSpy.mockRestore();
});
