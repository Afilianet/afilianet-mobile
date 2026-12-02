import { countPendingForUser } from "./ServiceUnavailableState";

jest.mock("../config/env", () => ({ config: { apiBaseUrl: "https://api.afilianet.mx", appEnv: "production" } }));
jest.mock("../services/assistedQueue", () => ({ countAssistedAwaitingSync: jest.fn(async () => 2) }));
const response = (origin: string, extra: Record<string, unknown> = {}) => ({ id: Math.random().toString(), origin, attempts: 1, audio: null, ...extra });
jest.mock("../features/surveys/outbox", () => ({
  ...jest.requireActual("../features/surveys/outbox"),
  pendingForAccount: jest.fn(async () => [
    {
      scope: { userId: "user-1", organizationId: "org" },
      items: [
        response("api:https://api.afilianet.mx"), // answers not received yet: waits
        response("api:https://api.afilianet.mx", { attempts: 0 }), // saved, never tried: waits
        response("api:https://api.afilianet.mx", { responseId: "r", audio: { clientAudioId: "a" } }), // audio still to send: waits
        response("api:https://api.afilianet.mx", { responseId: "r", audio: { clientAudioId: "a", rejected: true } }), // audio refused: does not wait
        response("api:https://api.afilianet.mx", { blocked: "survey_version_closed" }), // refused: does not wait
        response("api:https://staging-api.afilianet.mx"), // another server: never sent here
        response("unconfirmed"), // origin never confirmed: never sent here
      ],
    },
  ]),
}));

it("counts only this account's records for this server that really wait to sync", async () => {
  await expect(countPendingForUser("user-1")).resolves.toBe(2 + 3);
});
