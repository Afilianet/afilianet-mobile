import { buildReferralUrl, buildWhatsappShareUrl, canShareReferral, isLinkTappableInChats } from "./referral";

describe("buildReferralUrl", () => {
  it("uses the installed app scheme outside staging", () => {
    expect(buildReferralUrl("org-1", "AFF100", "development")).toBe("afilianetmobile://join/org-1/AFF100");
  });
  it("opens public HTTPS registration in staging", () => {
    expect(buildReferralUrl("org-1", "AFF100", "staging")).toBe("https://staging-admin.afilianet.mx/join/org-1/AFF100");
  });
  it("URL-encodes organization and affiliate code", () => {
    expect(buildReferralUrl("org/a", "AFF 100/ x", "staging")).toBe("https://staging-admin.afilianet.mx/join/org%2Fa/AFF%20100%2F%20x");
  });
  it("uses the build's own HTTPS landing when it has one (fictitious host here), in any environment", () => {
    expect(buildReferralUrl("org-1", "AFF100", "production", "https://enlaces.afilianet-ficticio.invalid/join")).toBe("https://enlaces.afilianet-ficticio.invalid/join/org-1/AFF100");
    expect(buildReferralUrl("org-1", "AFF100", "staging", "https://enlaces.afilianet-ficticio.invalid/join")).toBe("https://enlaces.afilianet-ficticio.invalid/join/org-1/AFF100");
  });
  it("without a configured landing, production never guesses a host", () => {
    expect(buildReferralUrl("org-1", "AFF100", "production", "")).toBe("afilianetmobile://join/org-1/AFF100");
  });
});

describe("canShareReferral", () => {
  it("allows only active and pending affiliates", () => {
    expect(canShareReferral("active")).toBe(true);
    expect(canShareReferral("pending")).toBe(true);
    expect(canShareReferral("suspended")).toBe(false);
    expect(canShareReferral("terminated")).toBe(false);
  });
});

describe("buildWhatsappShareUrl", () => {
  it("prefills the message on wa.me, URL-encoded, with no recipient", () => {
    expect(buildWhatsappShareUrl("Únete a Afilianet: https://staging-admin.afilianet.mx/join/org-1/AFF100?x=1&y=2")).toBe(
      "https://wa.me/?text=%C3%9Anete%20a%20Afilianet%3A%20https%3A%2F%2Fstaging-admin.afilianet.mx%2Fjoin%2Forg-1%2FAFF100%3Fx%3D1%26y%3D2",
    );
  });
});

describe("isLinkTappableInChats", () => {
  it("accepts only HTTPS links - the installed-app scheme is not tappable in a chat", () => {
    expect(isLinkTappableInChats(buildReferralUrl("org-1", "AFF100", "staging"))).toBe(true);
    expect(isLinkTappableInChats(buildReferralUrl("org-1", "AFF100", "development"))).toBe(false);
    expect(isLinkTappableInChats(buildReferralUrl("org-1", "AFF100", "production"))).toBe(false);
  });
});

describe("parseRegistrationReferral: pasted links of another environment", () => {
  it("refuses a staging link in the production app and keeps the app's own links and codes", () => {
    jest.isolateModules(() => {
      jest.doMock("../config/env", () => ({ config: { appEnv: "production", referralLandingUrl: "https://admin.afilianet.mx/join" } }));
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { parseRegistrationReferral } = require("./referral");
      expect(parseRegistrationReferral("https://staging-admin.afilianet.mx/join/org-1/AFF100")).toEqual({ otherEnvironment: true });
      expect(parseRegistrationReferral("https://admin.afilianet.mx/join/org-1/AFF100")).toEqual({ organizationId: "org-1", code: "AFF100" });
      expect(parseRegistrationReferral("afilianetmobile://join/org-1/AFF100")).toEqual({ organizationId: "org-1", code: "AFF100" });
      expect(parseRegistrationReferral("AFF100")).toEqual({ code: "AFF100" });
      expect(parseRegistrationReferral("https://evil.example/join/org-1/AFF100")).toBeNull();
    });
  });
});

describe("parseRegistrationReferral: the whole shared message pasted", () => {
  it("reads the link inside the message the app itself shares (Únete a Afilianet: {link})", () => {
    jest.isolateModules(() => {
      jest.doMock("../config/env", () => ({ config: { appEnv: "production", referralLandingUrl: "https://admin.afilianet.mx/join" } }));
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { parseRegistrationReferral } = require("./referral");
      const own = { organizationId: "org-1", code: "AFF100" };
      expect(parseRegistrationReferral("Únete a Afilianet: https://admin.afilianet.mx/join/org-1/AFF100")).toEqual(own);
      expect(parseRegistrationReferral("Únete a Afilianet:\nhttps://admin.afilianet.mx/join/org-1/AFF100.")).toEqual(own);
      expect(parseRegistrationReferral("(https://admin.afilianet.mx/join/org-1/AFF100)")).toBeNull();
      expect(parseRegistrationReferral("Mira: afilianetmobile://join/org-1/AFF100")).toEqual(own);
      // Another environment stays refused, also inside a message.
      expect(parseRegistrationReferral("Únete a Afilianet: https://staging-admin.afilianet.mx/join/org-1/AFF100")).toEqual({ otherEnvironment: true });
      // Two links, or none: nothing is guessed.
      expect(parseRegistrationReferral("https://admin.afilianet.mx/join/org-1/AFF100 https://admin.afilianet.mx/join/org-2/AFF200")).toBeNull();
      expect(parseRegistrationReferral("mi código es AFF100")).toBeNull();
    });
  });
});
