import type { AppEnvironment } from "../config/env";
import { classifyIncomingLink, ownLandingHost, routeForIncomingLink } from "./referralLinks";

type Build = { env: AppEnvironment; landing: string };
const PRODUCTION: Build = { env: "production", landing: "https://admin.afilianet.mx/join" };
const STAGING: Build = { env: "staging", landing: "" };
const link = (url: string, build = PRODUCTION) => classifyIncomingLink(url, build.env, build.landing);
const route = (url: string, initial: boolean, build = PRODUCTION) => routeForIncomingLink(url, initial, build.env, build.landing);

describe("ownLandingHost", () => {
  it("production uses its decided landing; staging its known one; development none", () => {
    expect(ownLandingHost("production", "https://admin.afilianet.mx/join")).toBe("admin.afilianet.mx");
    expect(ownLandingHost("staging", "")).toBe("staging-admin.afilianet.mx");
    expect(ownLandingHost("development", "")).toBeNull();
  });
});

describe("classifyIncomingLink (production build)", () => {
  it("a referral of this build's landing opens the join screen", () => {
    expect(link("https://admin.afilianet.mx/join/org-1/AFF100")).toEqual({ kind: "join", organizationId: "org-1", code: "AFF100" });
    expect(link("https://ADMIN.afilianet.mx/join/org-1/AFF100/")).toEqual({ kind: "join", organizationId: "org-1", code: "AFF100" });
  });

  it("an Afilianet link of another environment is refused", () => {
    expect(link("https://staging-admin.afilianet.mx/join/org-1/AFF100")).toEqual({ kind: "otherEnvironment" });
  });

  it("anything else over HTTPS is invalid: other hosts, other paths, bad segments", () => {
    for (const url of [
      "https://evil.example/join/org-1/AFF100",
      "https://admin.afilianet.mx/join/org-1",
      "https://admin.afilianet.mx/join/org-1/AFF100/extra",
      "https://admin.afilianet.mx/delete-account",
      "https://admin.afilianet.mx/join/org 1/AFF100",
      "https://admin.afilianet.mx/join/org-1/%E0%A4%A",
    ]) {
      expect(link(url)).toEqual({ kind: "invalid" });
    }
  });

  it("the app's own scheme and non-URLs are left to Expo Router", () => {
    expect(link("afilianetmobile://join/org-1/AFF100")).toEqual({ kind: "passThrough" });
    expect(link("/join/org-1/AFF100")).toEqual({ kind: "passThrough" });
    expect(link("http://admin.afilianet.mx/join/org-1/AFF100")).toEqual({ kind: "passThrough" });
  });
});

describe("classifyIncomingLink (staging build)", () => {
  it("accepts staging links and refuses production ones", () => {
    expect(link("https://staging-admin.afilianet.mx/join/org-1/AFF100", STAGING)).toEqual({ kind: "join", organizationId: "org-1", code: "AFF100" });
    expect(link("https://admin.afilianet.mx/join/org-1/AFF100", STAGING)).toEqual({ kind: "otherEnvironment" });
  });
});

describe("routeForIncomingLink: app closed (initial) and open", () => {
  it.each([true, false])("initial=%s: a referral goes to the join screen", (initial) => {
    expect(route("https://admin.afilianet.mx/join/org-1/AFF100", initial)).toBe("/join/org-1/AFF100");
  });

  it.each([true, false])("initial=%s: another environment goes to the refusal screen", (initial) => {
    expect(route("https://staging-admin.afilianet.mx/join/org-1/AFF100", initial)).toBe("/join/otro-entorno");
  });

  it("an invalid HTTPS link lands on the start when the app was closed, and is ignored when it was open", () => {
    expect(route("https://evil.example/join/a/b", true)).toBe("/");
    expect(route("https://evil.example/join/a/b", false)).toBeNull();
  });

  it("other URLs are untouched", () => {
    expect(route("afilianetmobile:///", true)).toBe("afilianetmobile:///");
  });
});
