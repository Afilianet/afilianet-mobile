import { belongsToCurrentServer, reconcileServerOrigin, SERVER_ORIGIN_KEY } from "./serverOrigin";

const mockStore = new Map<string, string>();
jest.mock("./storage", () => ({
  secureStorage: {
    get: jest.fn(async (key: string) => mockStore.get(key) ?? null),
    set: jest.fn(async (key: string, value: string) => { mockStore.set(key, value); }),
    remove: jest.fn(async (key: string) => { mockStore.delete(key); }),
  },
}));
jest.mock("expo-crypto", () => ({ CryptoDigestAlgorithm: { SHA256: "SHA-256" }, digestStringAsync: jest.fn(async () => "hash") }));
jest.mock("../config/env", () => ({ config: { apiBaseUrl: "https://api.afilianet.mx", appEnv: "production" } }));

const STAGING = "https://staging-api.afilianet.mx";
const PRODUCTION = "https://api.afilianet.mx";
const TOKEN = "afilianet_auth_token";
const OFFLINE_USER = "afn.offline.user";
const ACTIVE_ORG = "afilianet_active_organization_id";
const ASSISTED = "afn.assisted.pending.request-a";
const SURVEY = "afn.surveys.scopes";

function stagingPhone(options: { marker?: string } = {}) {
  mockStore.set(TOKEN, "staging-token");
  mockStore.set(OFFLINE_USER, JSON.stringify({ tokenHash: "hash", user: { id: "staging-user" } }));
  mockStore.set(ACTIVE_ORG, "staging-org");
  mockStore.set(ASSISTED, JSON.stringify({ sponsorUserId: "staging-user" }));
  mockStore.set(SURVEY, "[]");
  if (options.marker) mockStore.set(SERVER_ORIGIN_KEY, options.marker);
}

beforeEach(() => mockStore.clear());

describe("reconcileServerOrigin: a staging build updated to a production one", () => {
  it("vc26 or earlier (no marker) with a session: closes it on the phone only and keeps every pending record", async () => {
    stagingPhone();
    const fetchSpy = jest.spyOn(global, "fetch");
    await expect(reconcileServerOrigin(PRODUCTION, "production")).resolves.toEqual({ kind: "changed", previous: null });
    expect(mockStore.has(TOKEN)).toBe(false);
    expect(mockStore.has(OFFLINE_USER)).toBe(false);
    expect(mockStore.has(ACTIVE_ORG)).toBe(false);
    // Pending records are kept: each carries its own origin and is never sent here.
    expect(mockStore.has(ASSISTED)).toBe(true);
    expect(mockStore.has(SURVEY)).toBe(true);
    expect(mockStore.get(SERVER_ORIGIN_KEY)).toBe(PRODUCTION);
    // The staging token never leaves the phone.
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("a session recorded for staging is closed by a production build", async () => {
    stagingPhone({ marker: STAGING });
    await expect(reconcileServerOrigin(PRODUCTION, "production")).resolves.toEqual({ kind: "changed", previous: STAGING });
    expect(mockStore.has(TOKEN)).toBe(false);
  });

  it("keeps the session of the same server (trailing slash ignored)", async () => {
    stagingPhone({ marker: `${PRODUCTION}/` });
    await expect(reconcileServerOrigin(PRODUCTION, "production")).resolves.toEqual({ kind: "same" });
    expect(mockStore.get(TOKEN)).toBe("staging-token");
  });

  it("a fresh production install just records its server", async () => {
    await expect(reconcileServerOrigin(PRODUCTION, "production")).resolves.toEqual({ kind: "same" });
    expect(mockStore.get(SERVER_ORIGIN_KEY)).toBe(PRODUCTION);
  });

  it("a staging build updated from vc26 adopts the session: it came from the same server", async () => {
    stagingPhone();
    await expect(reconcileServerOrigin(STAGING, "staging")).resolves.toEqual({ kind: "same" });
    expect(mockStore.get(TOKEN)).toBe("staging-token");
    expect(mockStore.get(SERVER_ORIGIN_KEY)).toBe(STAGING);
  });

  it("an unreadable marker is unknown and touches nothing: the caller restores nothing", async () => {
    stagingPhone({ marker: PRODUCTION });
    const { secureStorage } = jest.requireMock("./storage");
    (secureStorage.get as jest.Mock).mockRejectedValueOnce(new Error("keystore"));
    await expect(reconcileServerOrigin(PRODUCTION, "production")).resolves.toEqual({ kind: "unknown" });
    expect(mockStore.get(TOKEN)).toBe("staging-token");
  });

  it("a token that cannot be deleted is unknown, and the marker is not written", async () => {
    stagingPhone();
    const { secureStorage } = jest.requireMock("./storage");
    (secureStorage.remove as jest.Mock).mockImplementationOnce(async () => { throw new Error("keystore"); });
    await expect(reconcileServerOrigin(PRODUCTION, "production")).resolves.toEqual({ kind: "unknown" });
    expect(mockStore.has(SERVER_ORIGIN_KEY)).toBe(false);
  });

  it("a marker that cannot be written is unknown, even after the cleanup", async () => {
    stagingPhone();
    const { secureStorage } = jest.requireMock("./storage");
    (secureStorage.set as jest.Mock).mockImplementationOnce(async () => { throw new Error("keystore"); });
    await expect(reconcileServerOrigin(PRODUCTION, "production")).resolves.toEqual({ kind: "unknown" });
    expect(mockStore.has(TOKEN)).toBe(false);
  });

  it("vc26 without marker, half cleaned (token gone; offline profile and active organization left): production finishes the cleanup before recording itself", async () => {
    stagingPhone();
    mockStore.delete(TOKEN);
    await expect(reconcileServerOrigin(PRODUCTION, "production")).resolves.toEqual({ kind: "same" });
    expect(mockStore.has(OFFLINE_USER)).toBe(false);
    expect(mockStore.has(ACTIVE_ORG)).toBe(false);
    expect(mockStore.get(SERVER_ORIGIN_KEY)).toBe(PRODUCTION);
    expect(mockStore.has(ASSISTED)).toBe(true);
    expect(mockStore.has(SURVEY)).toBe(true);
  });

  it("an active organization that cannot be deleted is unknown too", async () => {
    stagingPhone();
    const { secureStorage } = jest.requireMock("./storage");
    (secureStorage.remove as jest.Mock).mockImplementation(async (key: string) => {
      if (key === ACTIVE_ORG) throw new Error("keystore");
      mockStore.delete(key);
    });
    await expect(reconcileServerOrigin(PRODUCTION, "production")).resolves.toEqual({ kind: "unknown" });
    expect(mockStore.has(SERVER_ORIGIN_KEY)).toBe(false);
    (secureStorage.remove as jest.Mock).mockImplementation(async (key: string) => { mockStore.delete(key); });
  });

  it("a retry finishes a cleanup that stopped halfway (token gone, offline profile left)", async () => {
    stagingPhone({ marker: STAGING });
    mockStore.delete(TOKEN);
    await expect(reconcileServerOrigin(PRODUCTION, "production")).resolves.toEqual({ kind: "same" });
    expect(mockStore.has(OFFLINE_USER)).toBe(false);
    expect(mockStore.get(SERVER_ORIGIN_KEY)).toBe(PRODUCTION);
  });
});

describe("belongsToCurrentServer", () => {
  it("a record without an origin (saved up to vc26) is never sendable from production", () => {
    expect(belongsToCurrentServer(undefined, PRODUCTION, "production")).toBe(false);
    expect(belongsToCurrentServer(undefined, STAGING, "staging")).toBe(true);
  });

  it("a record of another server is never sendable", () => {
    expect(belongsToCurrentServer(STAGING, PRODUCTION, "production")).toBe(false);
    expect(belongsToCurrentServer(PRODUCTION, PRODUCTION, "production")).toBe(true);
  });
});
