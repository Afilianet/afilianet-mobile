import { createAssistedEnrollment } from "../api/assistedEnrollment";
import { countPendingAssistedForUser, listPendingAssisted, savePendingAssisted, syncPendingAssisted } from "./assistedQueue";

const mockStore = new Map<string, string>();
jest.mock("./storage", () => ({
  secureStorage: {
    get: jest.fn(async (key: string) => mockStore.get(key) ?? null),
    set: jest.fn(async (key: string, value: string) => { mockStore.set(key, value); }),
    remove: jest.fn(async (key: string) => { mockStore.delete(key); }),
  },
}));
const mockConfig = { apiBaseUrl: "https://api.afilianet.mx", appEnv: "production" };
// A getter: the module is imported before this file's constants are initialized.
jest.mock("../config/env", () => ({ get config() { return mockConfig; } }));
jest.mock("expo-crypto", () => ({ CryptoDigestAlgorithm: { SHA256: "SHA-256" }, digestStringAsync: jest.fn(async () => "hash") }));
jest.mock("../api/client", () => ({ captureApiSessionGuard: jest.fn(() => () => true) }));
jest.mock("../api/assistedEnrollment", () => ({ createAssistedEnrollment: jest.fn() }));
jest.mock("../api/endpoints", () => ({}));
jest.mock("./assistedEvidenceVault", () => ({ openAssistedPhoto: jest.fn(), removeAssistedPhoto: jest.fn() }));
jest.mock("expo/fetch", () => ({ fetch: jest.fn() }));

const STAGING = "https://staging-api.afilianet.mx";
const draft = (id: string, extra: Record<string, unknown> = {}) => ({
  sponsorUserId: "sponsor-a", organizationId: "org-a",
  input: { first_name: "Ana", last_name: "López", email: "ana@example.com", client_request_id: id, consent_confirmed: true as const },
  ...extra,
});
function storeRaw(item: ReturnType<typeof draft>) {
  const ids = JSON.parse(mockStore.get("afn.assisted.pending.ids") ?? "[]");
  mockStore.set(`afn.assisted.pending.${item.input.client_request_id}`, JSON.stringify(item));
  mockStore.set("afn.assisted.pending.ids", JSON.stringify([...ids, item.input.client_request_id]));
}

beforeEach(() => {
  jest.clearAllMocks();
  mockStore.clear();
  (createAssistedEnrollment as jest.Mock).mockResolvedValue({ id: "e", access_status: "pending" });
});

describe("assisted drafts never cross API servers", () => {
  it("a production build never lists, counts or sends a staging draft (with or without origin), and keeps it on the phone", async () => {
    storeRaw(draft("legacy-vc26"));
    storeRaw(draft("staging", { apiOrigin: STAGING }));
    expect(await listPendingAssisted("sponsor-a", "org-a")).toEqual([]);
    expect(await countPendingAssistedForUser("sponsor-a")).toBe(0);
    await syncPendingAssisted("sponsor-a", "org-a");
    expect(createAssistedEnrollment).not.toHaveBeenCalled();
    expect(mockStore.has("afn.assisted.pending.legacy-vc26")).toBe(true);
    expect(mockStore.has("afn.assisted.pending.staging")).toBe(true);
  });

  it("records the server on save and sends its own drafts", async () => {
    await savePendingAssisted(draft("own"));
    expect(JSON.parse(mockStore.get("afn.assisted.pending.own")!).apiOrigin).toBe("https://api.afilianet.mx");
    await syncPendingAssisted("sponsor-a", "org-a");
    expect(createAssistedEnrollment).toHaveBeenCalledTimes(1);
  });

  it("drafts of another server do not use up this server's ten places", async () => {
    for (let index = 0; index < 10; index += 1) storeRaw(draft(`staging-${index}`, { apiOrigin: STAGING }));
    await expect(savePendingAssisted(draft("own"))).resolves.toBeUndefined();
  });
});

describe("countAssistedFromOtherServers", () => {
  it("counts staging and pre-origin drafts of every account, never this server's", async () => {
    const { countAssistedFromOtherServers } = jest.requireActual("./assistedQueue");
    storeRaw(draft("legacy"));
    storeRaw({ ...draft("staging", { apiOrigin: STAGING }), sponsorUserId: "other-account" });
    await savePendingAssisted(draft("own"));
    await expect(countAssistedFromOtherServers()).resolves.toBe(2);
  });
});
