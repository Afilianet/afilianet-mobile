import AsyncStorage from "@react-native-async-storage/async-storage";
import { configureApiClient } from "../../api/client";
import { BUNDLED_SMS_NOTICE, chooseSmsNotice, readCachedSmsNotice, refreshSmsNotice, validSmsNotice } from "./smsNotice";

jest.mock("../../config/env", () => ({ config: { apiBaseUrl: "https://api.test", apiTimeoutMs: 5000 } }));
const mockEnv = (jest.requireMock("../../config/env") as { config: { apiBaseUrl: string } }).config;

const originalFetch = global.fetch;
const fetchMock = jest.fn();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const SERVER = { version: "2026-12-08.1", text: "Texto del aviso de SMS publicado por el servidor, versión nueva." };

beforeEach(async () => {
  fetchMock.mockReset();
  global.fetch = fetchMock as typeof fetch;
  mockEnv.apiBaseUrl = "https://api.test";
  configureApiClient({ getToken: () => "session-token", getOrganizationId: () => "org-id" });
  await AsyncStorage.clear();
});
afterEach(() => {
  global.fetch = originalFetch;
  configureApiClient({ getToken: () => null, getOrganizationId: () => null });
});

describe("Aviso de SMS (API #215)", () => {
  it("the shipped copy is the agreed text and version, verbatim", () => {
    expect(BUNDLED_SMS_NOTICE.version).toBe("2026-12-07.1");
    expect(BUNDLED_SMS_NOTICE.text).toBe(
      "Para confirmar tu número te enviaremos por SMS un código de verificación de un solo uso, que vence en 10 minutos. " +
        "El mensaje lo envía Amazon Web Services (AWS), proveedor que actúa por cuenta de LUNI LABS; para ello solo se usan tu número de celular y el código. " +
        "No usaremos tu número para enviarte publicidad por SMS. Consulta el Aviso de privacidad.",
    );
    expect(validSmsNotice(BUNDLED_SMS_NOTICE)).toEqual(BUNDLED_SMS_NOTICE);
  });

  it("only a well-formed notice is accepted", () => {
    expect(validSmsNotice(null)).toBeNull();
    expect(validSmsNotice({ version: "", text: SERVER.text })).toBeNull();
    expect(validSmsNotice({ version: "v 1", text: SERVER.text })).toBeNull();
    expect(validSmsNotice({ version: "1", text: "corto" })).toBeNull();
    expect(validSmsNotice({ version: "1", text: "x".repeat(2001) })).toBeNull();
    expect(validSmsNotice({ version: 1, text: SERVER.text })).toBeNull();
    expect(validSmsNotice({ version: "1", text: `  ${SERVER.text}  ` })).toEqual({ version: "1", text: SERVER.text });
  });

  it("asks anonymously, returns the server's notice and caches it by version", async () => {
    fetchMock.mockResolvedValueOnce(json({ data: SERVER }));
    await expect(refreshSmsNotice()).resolves.toEqual(SERVER);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.test/api/v1/auth/sms-notice");
    expect(init.method).toBe("GET");
    // Public endpoint: no session token and no organization travel with it.
    expect(init.headers).toEqual({ Accept: "application/json" });
    await expect(readCachedSmsNotice()).resolves.toEqual(SERVER);
  });

  it("the cache belongs to one server: a staging notice is never read against production", async () => {
    fetchMock.mockResolvedValueOnce(json({ data: SERVER }));
    await refreshSmsNotice();
    mockEnv.apiBaseUrl = "https://other-api.test";
    await expect(readCachedSmsNotice()).resolves.toBeNull();
  });

  it("a failure, an error status or a malformed body returns nothing and keeps the cache", async () => {
    fetchMock.mockResolvedValueOnce(json({ data: SERVER }));
    await refreshSmsNotice();
    fetchMock.mockRejectedValueOnce(new TypeError("Network request failed"));
    await expect(refreshSmsNotice()).resolves.toBeNull();
    fetchMock.mockResolvedValueOnce(json({ message: "Server Error" }, 500));
    await expect(refreshSmsNotice()).resolves.toBeNull();
    fetchMock.mockResolvedValueOnce(json({ data: { version: "2026-12-09.1", text: "" } }));
    await expect(refreshSmsNotice()).resolves.toBeNull();
    await expect(readCachedSmsNotice()).resolves.toEqual(SERVER);
  });

  it("a new version replaces the cached one", async () => {
    fetchMock.mockResolvedValueOnce(json({ data: SERVER }));
    await refreshSmsNotice();
    const newer = { version: "2026-12-10.1", text: "Otra redacción del aviso de SMS, publicada después." };
    fetchMock.mockResolvedValueOnce(json({ data: newer }));
    await refreshSmsNotice();
    await expect(readCachedSmsNotice()).resolves.toEqual(newer);
  });

  it("the server's notice wins over the cached one, the cached over the shipped one", () => {
    const cached = { version: "2026-12-07.9", text: "Aviso guardado de una consulta anterior al servidor." };
    expect(chooseSmsNotice(SERVER, cached)).toEqual(SERVER);
    expect(chooseSmsNotice(null, cached)).toEqual(cached);
    expect(chooseSmsNotice(null, null)).toEqual(BUNDLED_SMS_NOTICE);
    // Nothing usable at all: no notice, so the screen blocks only the SMS.
    expect(chooseSmsNotice(null, null, { version: "", text: "" })).toBeNull();
  });
});
