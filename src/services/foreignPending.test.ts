import { countForeignPending } from "./foreignPending";

jest.mock("../config/env", () => ({ config: { apiBaseUrl: "https://api.afilianet.mx", appEnv: "production" } }));
jest.mock("../features/surveys/vault", () => ({ listScopes: jest.fn(async () => [{ userId: "u", organizationId: "o" }]) }));
jest.mock("../features/surveys/outbox", () => ({
  listOutbox: jest.fn(async () => [
    { id: "1", origin: "api:https://staging-api.afilianet.mx" },
    { id: "2", origin: "unconfirmed" },
    { id: "3", origin: "api:https://api.afilianet.mx" },
  ]),
}));
jest.mock("../features/surveys/library", () => ({
  listDrafts: jest.fn(async () => [{ id: "d1", origin: "fixture" }, { id: "d2", origin: "api:https://staging-api.afilianet.mx" }]),
}));
jest.mock("./assistedQueue", () => ({ countAssistedFromOtherServers: jest.fn(async () => 3) }));

it("counts only what belongs to another (or an unconfirmed) server; sample data and this server's records are not counted", async () => {
  await expect(countForeignPending()).resolves.toEqual({ assisted: 3, surveyResponses: 2, surveyDrafts: 1 });
});
