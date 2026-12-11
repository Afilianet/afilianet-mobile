import { captureApiSessionGuard } from "../../api/client";
import { ApiError } from "../../api/errors";
import { createFixtureSurveySource } from "./fixtureSource";
import {
  discardRejectedAudio,
  discardResponse,
  displayState,
  enqueueResponse,
  listOutbox,
  listReceipts,
  pendingForAccount,
  syncOutbox,
  type OutboxItem,
} from "./outbox";
import type { SurveySource } from "./source";
import { hasItem, sealBytes, type SurveyScope } from "./vault";

// NOTE: these exercise the device queue against the contract's rules (API
// feat/survey-module @ aa94798) through the sample source. They do NOT
// validate the surveys MVP end to end against a real server.

jest.mock("@react-native-async-storage/async-storage", () => jest.requireActual("@react-native-async-storage/async-storage/jest/async-storage-mock"));
jest.mock("../../config/env", () => ({ config: { apiBaseUrl: "https://api.test" } }));
jest.mock("../../api/client", () => ({ captureApiSessionGuard: jest.fn() }));

// In-memory stand-in for the sealed vault: same API, same per-scope isolation.
jest.mock("./vault", () => {
  const files = new Map<string, Uint8Array>();
  const scopes: { userId: string; organizationId: string }[] = [];
  const key = (scope: { userId: string; organizationId: string }, name: string) => `${scope.userId}/${scope.organizationId}/${name}`;
  const remember = (scope: { userId: string; organizationId: string }) => {
    if (!scopes.some((value) => value.userId === scope.userId && value.organizationId === scope.organizationId)) scopes.push({ ...scope });
  };
  return {
    __files: files,
    __scopes: scopes,
    listScopes: jest.fn(async () => [...scopes]),
    sealBytes: jest.fn(async (scope, name: string, bytes: Uint8Array) => {
      remember(scope);
      files.set(key(scope, name), bytes);
      return bytes.byteLength;
    }),
    openBytes: jest.fn(async (scope, name: string) => files.get(key(scope, name)) ?? null),
    sealJson: jest.fn(async (scope, name: string, value: unknown) => {
      remember(scope);
      files.set(key(scope, name), new TextEncoder().encode(JSON.stringify(value)));
    }),
    openJson: jest.fn(async (scope, name: string) => {
      const bytes = files.get(key(scope, name));
      return bytes ? JSON.parse(new TextDecoder().decode(bytes)) : null;
    }),
    removeItem: jest.fn(async (scope, name: string) => void files.delete(key(scope, name))),
    hasItem: jest.fn((scope, name: string) => files.has(key(scope, name))),
  };
});

const vaultMock = jest.requireMock("./vault") as { __files: Map<string, Uint8Array>; __scopes: SurveyScope[] };
const guard = captureApiSessionGuard as jest.Mock;

const ORG_A: SurveyScope = { userId: "user-1", organizationId: "org-a" };
const ORG_B: SurveyScope = { userId: "user-1", organizationId: "org-b" };
const OTHER_USER: SurveyScope = { userId: "user-2", organizationId: "org-a" };
const SELF_VERSION = "fx-v-servicio-2";
const INTERVIEW_VERSION = "fx-v-vecinal-1";

let online = true;
let source: ReturnType<typeof createFixtureSurveySource>;

function selfItem(id: string, overrides: Partial<Omit<OutboxItem, "attempts">> = {}): Omit<OutboxItem, "attempts"> & { origin: string } {
  return {
    id,
    origin: "fixture",
    surveyId: "fx-servicio",
    versionId: SELF_VERSION,
    surveyTitle: "Satisfacción",
    respondentType: "self",
    consentAudio: null,
    completedAt: "2026-10-12T10:00:00Z",
    audio: null,
    ...overrides,
  };
}

async function interviewWithAudio(scope: SurveyScope, id: string, clientAudioId: string, overrides: { bytes?: number; consent?: "accepted" | "declined" } = {}) {
  await sealBytes(scope, `audio-${clientAudioId}`, new Uint8Array([1, 2, 3, 4]));
  return enqueueResponse(
    scope,
    selfItem(id, {
      surveyId: "fx-vecinal",
      versionId: INTERVIEW_VERSION,
      respondentType: "interviewed_external",
      consentAudio: overrides.consent ?? "accepted",
      audio: { clientAudioId, mimeType: "audio/mp4", durationMs: 4000, interrupted: false, bytes: overrides.bytes ?? 4 },
    }),
    [{ question_id: 1, value_choice_ids: [1] }],
  );
}

beforeEach(async () => {
  vaultMock.__files.clear();
  vaultMock.__scopes.length = 0;
  online = true;
  guard.mockReset();
  guard.mockReturnValue(() => true);
  source = createFixtureSurveySource(async () => {
    if (!online) throw new ApiError("offline", "Sin conexión.");
  });
  await source.reset();
});

describe("survey outbox", () => {
  it("shows distinct states: saved on device, pending sync, audio pending, and a separate receipt once received", async () => {
    const saved = await enqueueResponse(ORG_A, selfItem("r-1"), [{ question_id: 1, value_choice_ids: [1] }]);
    expect(displayState(saved)).toBe("saved");

    online = false;
    await syncOutbox(ORG_A, source);
    expect(displayState((await listOutbox(ORG_A))[0])).toBe("pending_sync");

    online = true;
    await interviewWithAudio(ORG_A, "r-2", "aud-2");
    jest.spyOn(source, "uploadAudio").mockRejectedValueOnce(new ApiError("server", "boom", 500));
    await syncOutbox(ORG_A, source, { force: true });

    const remaining = await listOutbox(ORG_A);
    expect(remaining.map((value) => [value.id, displayState(value)])).toEqual([["r-2", "audio_pending"]]);
    expect((await listReceipts(ORG_A)).map((receipt) => receipt.id)).toEqual(["r-1"]);
  });

  it("sends every answer set before any audio, with the contract's fields", async () => {
    const calls: string[] = [];
    const submit = source.submitResponse.bind(source);
    const upload = source.uploadAudio.bind(source);
    const tracked: SurveySource = {
      ...source,
      submitResponse: async (org, versionId, submission) => {
        calls.push(`answers:${submission.client_response_id}`);
        expect(submission).toMatchObject({ respondent_type: "interviewed_external", consent_audio: "accepted", consent_version: versionId });
        return submit(org, versionId, submission);
      },
      uploadAudio: async (org, input, assertCurrent) => {
        calls.push(`audio:${input.responseId.slice(0, 5)}`);
        expect(input).toMatchObject({ mimeType: "audio/mp4", durationSeconds: 4, interrupted: false });
        return upload(org, input, assertCurrent);
      },
    };
    await interviewWithAudio(ORG_A, "r-1", "aud-1");
    await interviewWithAudio(ORG_A, "r-2", "aud-2");
    await syncOutbox(ORG_A, tracked);

    expect(calls).toEqual(["answers:r-1", "answers:r-2", "audio:fx-r-", "audio:fx-r-"]);
    expect(await listOutbox(ORG_A)).toEqual([]);
  });

  it("is idempotent when a reply is lost: the resend gets the original response, never a duplicate", async () => {
    await enqueueResponse(ORG_A, selfItem("r-1"), [{ question_id: 1, value_choice_ids: [1] }]);
    const submit = source.submitResponse.bind(source);
    const ids: string[] = [];
    jest.spyOn(source, "submitResponse").mockImplementationOnce(async (org, versionId, submission) => {
      ids.push((await submit(org, versionId, submission)).id);
      throw new ApiError("timeout", "lost reply");
    });
    await syncOutbox(ORG_A, source);
    expect(await listOutbox(ORG_A)).toHaveLength(1);
    expect(hasItem(ORG_A, "answers-r-1")).toBe(true);

    jest.spyOn(source, "submitResponse").mockImplementation(async (org, versionId, submission) => {
      const receipt = await submit(org, versionId, submission);
      ids.push(receipt.id);
      return receipt;
    });
    await syncOutbox(ORG_A, source, { force: true });

    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
    expect(await listOutbox(ORG_A)).toEqual([]);
  });

  it("keeps the local copy until the server confirms it", async () => {
    await interviewWithAudio(ORG_A, "r-1", "aud-1");
    jest.spyOn(source, "uploadAudio").mockRejectedValueOnce(new ApiError("server", "boom", 500));
    await syncOutbox(ORG_A, source);

    expect(hasItem(ORG_A, "answers-r-1")).toBe(false); // answers confirmed -> removed
    expect(hasItem(ORG_A, "audio-aud-1")).toBe(true); // audio not confirmed -> kept
    await syncOutbox(ORG_A, source, { force: true });
    expect(hasItem(ORG_A, "audio-aud-1")).toBe(false);
  });

  it("never uploads audio when the consent was declined, and deletes the local recording", async () => {
    await interviewWithAudio(ORG_A, "r-1", "aud-1", { consent: "declined" });
    const upload = jest.spyOn(source, "uploadAudio");
    await syncOutbox(ORG_A, source);
    expect(upload).not.toHaveBeenCalled();
    expect(hasItem(ORG_A, "audio-aud-1")).toBe(false);
    expect((await listReceipts(ORG_A))[0]).toMatchObject({ id: "r-1", withAudio: false });
  });

  it("M2 offline: an interview without consent text sent offline keeps consent_audio null, survives a restart and is sent once on reconnect, with no audio", async () => {
    // What the response screen hands over when the version has no consent text: no decision, no audio.
    await enqueueResponse(
      ORG_A,
      selfItem("r-m2", { surveyId: "fx-vecinal", versionId: INTERVIEW_VERSION, respondentType: "interviewed_external", consentAudio: null, audio: null }),
      [{ question_id: 1, value_choice_ids: [1] }],
    );
    const submit = jest.spyOn(source, "submitResponse");
    const upload = jest.spyOn(source, "uploadAudio");

    online = false;
    const offline = await syncOutbox(ORG_A, source);
    expect(offline.stoppedReason).toBe("offline");
    // Reopening the app reads the queue back from the phone: still pending, still without audio.
    const [kept] = await listOutbox(ORG_A);
    expect(displayState(kept)).toBe("pending_sync");
    expect(kept).toMatchObject({ id: "r-m2", consentAudio: null, audio: null });

    online = true;
    await syncOutbox(ORG_A, source, { force: true });
    await syncOutbox(ORG_A, source, { force: true });
    const sent = submit.mock.calls.filter(([, , submission]) => submission.client_response_id === "r-m2");
    // One attempt failed offline; exactly one reached the server, and nothing is sent again.
    expect(sent).toHaveLength(2);
    expect(sent.at(-1)?.[2]).toMatchObject({ consent_audio: null, consent_version: null });
    expect(upload).not.toHaveBeenCalled();
    expect(await listOutbox(ORG_A)).toEqual([]);
    expect(await listReceipts(ORG_A)).toEqual([expect.objectContaining({ id: "r-m2", withAudio: false })]);
  });

  it.each(["verification_failed", "object_not_found"])("422 %s: one retry with a new session, then the audio is refused and kept; the answers stay received", async (reason) => {
    await interviewWithAudio(ORG_A, "r-v", "aud-v");
    const upload = jest.spyOn(source, "uploadAudio").mockRejectedValue(new ApiError("validation", "x", 422, undefined, { reason }));
    await syncOutbox(ORG_A, source, { force: true });
    let [item] = await listOutbox(ORG_A);
    expect(item.responseId).toBeTruthy();
    expect(item.audio?.rejected).toBeUndefined();
    expect(item.audio?.verificationRetried).toBe(true);
    expect(displayState(item)).toBe("audio_pending");

    await syncOutbox(ORG_A, source, { force: true });
    [item] = await listOutbox(ORG_A);
    expect(item.audio?.rejected).toBe("verification_failed");
    expect(displayState(item)).toBe("audio_rejected");
    expect(hasItem(ORG_A, "audio-aud-v")).toBe(true);

    // Never again on its own.
    await syncOutbox(ORG_A, source, { force: true });
    expect(upload).toHaveBeenCalledTimes(2);
  });

  it("bytes landed but the confirmation was lost: the next sync only confirms that same audio id", async () => {
    await interviewWithAudio(ORG_A, "r-c", "aud-c");
    const AUDIO_ID = "55555555-5555-4555-8555-555555555555";
    const upload = jest.spyOn(source, "uploadAudio")
      .mockImplementationOnce(async (_org, input) => {
        await input.onUploaded?.(AUDIO_ID);
        throw new ApiError("server", "lost", 502);
      })
      .mockResolvedValueOnce(undefined);
    await syncOutbox(ORG_A, source, { force: true });
    const [pending] = await listOutbox(ORG_A);
    expect(pending.audio?.uploadedAudioId).toBe(AUDIO_ID);
    expect(hasItem(ORG_A, "audio-aud-c")).toBe(true);

    await syncOutbox(ORG_A, source, { force: true });
    expect(upload).toHaveBeenCalledTimes(2);
    expect(upload.mock.calls[1][1]).toMatchObject({ uploadedAudioId: AUDIO_ID });
    expect(await listOutbox(ORG_A)).toEqual([]);
    expect(hasItem(ORG_A, "audio-aud-c")).toBe(false);
  });

  it("a refused upload forgets its audio id, so the one retry opens a new session", async () => {
    await interviewWithAudio(ORG_A, "r-d", "aud-d");
    const AUDIO_ID = "66666666-6666-4666-8666-666666666666";
    const upload = jest.spyOn(source, "uploadAudio")
      .mockImplementationOnce(async (_org, input) => {
        await input.onUploaded?.(AUDIO_ID);
        throw new ApiError("validation", "x", 422, undefined, { reason: "verification_failed" });
      })
      .mockResolvedValueOnce(undefined);
    await syncOutbox(ORG_A, source, { force: true });
    expect((await listOutbox(ORG_A))[0].audio?.uploadedAudioId).toBeUndefined();
    await syncOutbox(ORG_A, source, { force: true });
    expect(upload.mock.calls[1][1].uploadedAudioId).toBeUndefined();
    expect(await listOutbox(ORG_A)).toEqual([]);
  });

  it("422 verification_failed once, then accepted on the new session: received, nothing left on the phone", async () => {
    await interviewWithAudio(ORG_A, "r-w", "aud-w");
    const real = source.uploadAudio.bind(source);
    const upload = jest.spyOn(source, "uploadAudio")
      .mockRejectedValueOnce(new ApiError("validation", "x", 422, undefined, { reason: "verification_failed" }))
      .mockImplementation(real);
    await syncOutbox(ORG_A, source, { force: true });
    await syncOutbox(ORG_A, source, { force: true });
    expect(upload).toHaveBeenCalledTimes(2);
    expect(await listOutbox(ORG_A)).toEqual([]);
    expect(hasItem(ORG_A, "audio-aud-w")).toBe(false);
    expect((await listReceipts(ORG_A)).find((receipt) => receipt.id === "r-w")).toMatchObject({ withAudio: true });
  });

  it("503 audio_storage_unavailable (production without audio retention configured): the audio waits, kept, and goes once the server takes it", async () => {
    await interviewWithAudio(ORG_A, "r-s", "aud-s");
    const upload = jest.spyOn(source, "uploadAudio").mockRejectedValueOnce(new ApiError("server", "x", 503, undefined, { reason: "audio_storage_unavailable" }));
    await syncOutbox(ORG_A, source, { force: true });
    const [waiting] = await listOutbox(ORG_A);
    expect(waiting.responseId).toBeTruthy();
    expect(waiting.audio?.rejected).toBeUndefined();
    expect(displayState(waiting)).toBe("audio_pending");
    expect(waiting.nextAttemptAt).toBeDefined();
    expect(hasItem(ORG_A, "audio-aud-s")).toBe(true);

    await syncOutbox(ORG_A, source, { force: true });
    expect(upload).toHaveBeenCalledTimes(2);
    expect(await listOutbox(ORG_A)).toEqual([]);
    expect(hasItem(ORG_A, "audio-aud-s")).toBe(false);
  });

  it("409 audio_already_uploaded: the response holds another audio; refused at once and kept, no loop", async () => {
    await interviewWithAudio(ORG_A, "r-x", "aud-x");
    const upload = jest.spyOn(source, "uploadAudio").mockRejectedValue(new ApiError("conflict", "x", 409, undefined, { reason: "audio_already_uploaded" }));
    await syncOutbox(ORG_A, source, { force: true });
    await syncOutbox(ORG_A, source, { force: true });
    const [item] = await listOutbox(ORG_A);
    expect(item.audio?.rejected).toBe("audio_already_uploaded");
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it("reads the audio limits from the server and keeps a too-large audio until the person discards it", async () => {
    await interviewWithAudio(ORG_A, "r-1", "aud-1", { bytes: 16 * 1024 * 1024 });
    const upload = jest.spyOn(source, "uploadAudio");
    await syncOutbox(ORG_A, source);

    const [item] = await listOutbox(ORG_A);
    expect(displayState(item)).toBe("audio_rejected");
    expect(item.audio?.rejected).toBe("object_too_large");
    expect(upload).not.toHaveBeenCalled();
    expect(hasItem(ORG_A, "audio-aud-1")).toBe(true);

    await discardRejectedAudio(ORG_A, "r-1");
    expect(await listOutbox(ORG_A)).toEqual([]);
    expect(hasItem(ORG_A, "audio-aud-1")).toBe(false);
    expect((await listReceipts(ORG_A))[0]).toMatchObject({ id: "r-1", withAudio: false });
  });

  it("stops in airplane mode without a growing wait, and the first automatic sync after reconnecting sends everything", async () => {
    await enqueueResponse(ORG_A, selfItem("r-1"), []);
    await enqueueResponse(ORG_A, selfItem("r-2"), []);
    online = false;
    const spy = jest.spyOn(source, "submitResponse");
    const result = await syncOutbox(ORG_A, source, { now: () => 1_000 });

    expect(result.stoppedReason).toBe("offline");
    expect(spy).toHaveBeenCalledTimes(1); // no point hammering the rest while offline
    const [first] = await listOutbox(ORG_A);
    expect(first.attempts).toBe(1);
    expect(first.lastError).toBe("offline");
    expect(first.nextAttemptAt).toBeUndefined();

    online = true;
    await syncOutbox(ORG_A, source, { now: () => 2_000 });
    expect(await listOutbox(ORG_A)).toEqual([]);
    expect((await listReceipts(ORG_A)).map((value) => value.id).sort()).toEqual(["r-1", "r-2"]);
  });

  it("vc25 field report: many offline tries never delay the send once the connection is back", async () => {
    await enqueueResponse(ORG_A, selfItem("r-1"), []);
    online = false;
    let clock = 1_000_000;
    // Ten minutes in airplane mode: the screen's triggers keep trying (60 s tick, foreground).
    for (let tick = 0; tick < 10; tick += 1) {
      await syncOutbox(ORG_A, source, { now: () => clock });
      clock += 60_000;
    }
    const [waiting] = await listOutbox(ORG_A);
    expect(waiting.attempts).toBe(10);
    expect(waiting.nextAttemptAt).toBeUndefined();

    online = true;
    const spy = jest.spyOn(source, "submitResponse");
    await syncOutbox(ORG_A, source, { now: () => clock + 1 }); // no force: an automatic trigger
    expect(spy).toHaveBeenCalledTimes(1);
    expect(await listOutbox(ORG_A)).toEqual([]);
    expect(await listReceipts(ORG_A)).toHaveLength(1);
  });

  it("an item stored by vc25 with a long offline wait is sent at the next automatic sync, once", async () => {
    await enqueueResponse(ORG_A, selfItem("r-1"), []);
    // What vc25 wrote after repeated offline tries: a wait of up to 10 min.
    const [stored] = await listOutbox(ORG_A);
    const { sealJson } = jest.requireMock("./vault") as { sealJson: (scope: SurveyScope, name: string, value: unknown) => Promise<void> };
    await sealJson(ORG_A, "outbox", [{ ...stored, attempts: 8, lastError: "offline", nextAttemptAt: 9_999_999 }]);

    const spy = jest.spyOn(source, "submitResponse");
    await syncOutbox(ORG_A, source, { now: () => 1_000 });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(await listOutbox(ORG_A)).toEqual([]);
    await syncOutbox(ORG_A, source, { now: () => 2_000 });
    expect(spy).toHaveBeenCalledTimes(1); // nothing left to send: never a duplicate
  });

  it("closed while offline: 422 survey_version_closed blocks and KEEPS it, never retried, discarded only on request", async () => {
    await enqueueResponse(ORG_A, selfItem("r-1"), [{ question_id: 1, value_choice_ids: [1] }]);
    await source.setClosed(SELF_VERSION, true);
    await syncOutbox(ORG_A, source);

    const [blocked] = await listOutbox(ORG_A);
    expect(displayState(blocked)).toBe("blocked");
    expect(blocked.blocked).toBe("survey_version_closed");
    expect(hasItem(ORG_A, "answers-r-1")).toBe(true);

    const spy = jest.spyOn(source, "submitResponse");
    await syncOutbox(ORG_A, source, { force: true });
    expect(spy).not.toHaveBeenCalled();

    await discardResponse(ORG_A, "r-1");
    expect(await listOutbox(ORG_A)).toEqual([]);
    expect(hasItem(ORG_A, "answers-r-1")).toBe(false);
  });

  // The sample server applies the API's rules (a7e7d27, SurveyResponseService::submit):
  // one row per (version, client_response_id), looked up BEFORE the closed check;
  // a row stored as rejected_closed answers 422 survey_version_closed on every repeat.
  async function serverRows(versionId: string): Promise<{ id: string; client_response_id: string; status: string }[]> {
    const AsyncStorage = jest.requireMock("@react-native-async-storage/async-storage") as { getItem: (key: string) => Promise<string | null> };
    const raw = await AsyncStorage.getItem("afn.surveys.fixtureServer.v2");
    const state = raw ? (JSON.parse(raw) as { responses: Record<string, { receipt: { id: string; client_response_id: string; status: string } }> }) : { responses: {} };
    return Object.entries(state.responses)
      .filter(([key]) => key.startsWith(`${versionId}:`))
      .map(([, value]) => value.receipt);
  }

  it("closed at first send: 422 survey_version_closed; a repeat with the same id gets the same refusal, and the server keeps one row", async () => {
    await enqueueResponse(ORG_A, selfItem("r-1"), [{ question_id: 1, value_choice_ids: [1] }]);
    await source.setClosed(SELF_VERSION, true);
    const submit = source.submitResponse.bind(source);
    const sentIds: string[] = [];
    const refusals: (string | undefined)[] = [];
    // First send: the server stores the refusal, but its 422 is lost on the way back.
    jest.spyOn(source, "submitResponse").mockImplementationOnce(async (org, versionId, submission) => {
      sentIds.push(submission.client_response_id);
      await submit(org, versionId, submission).catch((error: ApiError) => refusals.push(error.reason));
      throw new ApiError("timeout", "lost reply");
    });
    await syncOutbox(ORG_A, source);
    expect(displayState((await listOutbox(ORG_A))[0])).toBe("pending_sync");

    // Automatic retry, same id: the same refusal, now received.
    jest.spyOn(source, "submitResponse").mockImplementation(async (org, versionId, submission) => {
      sentIds.push(submission.client_response_id);
      return submit(org, versionId, submission).catch((error: ApiError) => {
        refusals.push(error.reason);
        throw error;
      });
    });
    await syncOutbox(ORG_A, source);

    expect(sentIds).toEqual(["r-1", "r-1"]);
    expect(refusals).toEqual(["survey_version_closed", "survey_version_closed"]);
    const rows = await serverRows(SELF_VERSION);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ client_response_id: "r-1", status: "rejected_closed" });

    // Kept, visible and blocked with its original id and answers; never resent nor re-identified.
    const [kept] = await listOutbox(ORG_A);
    expect(kept.id).toBe("r-1");
    expect(kept.blocked).toBe("survey_version_closed");
    expect(hasItem(ORG_A, "answers-r-1")).toBe(true);
    await syncOutbox(ORG_A, source, { force: true });
    expect(sentIds).toHaveLength(2);
    expect((await listOutbox(ORG_A)).map((item) => item.id)).toEqual(["r-1"]);
    expect(await serverRows(SELF_VERSION)).toHaveLength(1);
  });

  it("accepted, confirmation lost, survey closed, retry with the same id: the original accepted response comes back, one row", async () => {
    await enqueueResponse(ORG_A, selfItem("r-1"), [{ question_id: 1, value_choice_ids: [1] }]);
    const submit = source.submitResponse.bind(source);
    const receipts: { id: string; status: string }[] = [];
    jest.spyOn(source, "submitResponse").mockImplementationOnce(async (org, versionId, submission) => {
      receipts.push(await submit(org, versionId, submission));
      throw new ApiError("timeout", "lost reply");
    });
    await syncOutbox(ORG_A, source);
    expect(await listOutbox(ORG_A)).toHaveLength(1); // still on the phone: never confirmed

    await source.setClosed(SELF_VERSION, true);
    jest.spyOn(source, "submitResponse").mockImplementation(async (org, versionId, submission) => {
      const receipt = await submit(org, versionId, submission);
      receipts.push(receipt);
      return receipt;
    });
    await syncOutbox(ORG_A, source); // automatic: no force needed after a lost reply

    expect(receipts).toHaveLength(2);
    expect(receipts[1].id).toBe(receipts[0].id);
    expect(receipts[1].status).toBe("submitted");
    const rows = await serverRows(SELF_VERSION);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ client_response_id: "r-1", status: "submitted" });
    expect(await listOutbox(ORG_A)).toEqual([]);
    expect((await listReceipts(ORG_A)).map((receipt) => receipt.id)).toEqual(["r-1"]);
  });

  // API #66 (merged 2026-10-19): survey routes require the active organization
  // (400 without X-Organization-ID) and answer 404 for anything outside it.
  it("API #66: a 404 for the version blocks and KEEPS the response, never retried automatically, discarded only on request", async () => {
    await enqueueResponse(ORG_A, selfItem("r-1"), [{ question_id: 1, value_choice_ids: [1] }]);
    const spy = jest.spyOn(source, "submitResponse").mockRejectedValue(new ApiError("not_found", "Not Found.", 404));
    await syncOutbox(ORG_A, source);

    const [blocked] = await listOutbox(ORG_A);
    expect(displayState(blocked)).toBe("blocked");
    expect(blocked.blocked).toBe("version_unavailable");
    expect(hasItem(ORG_A, "answers-r-1")).toBe(true);

    spy.mockClear();
    await syncOutbox(ORG_A, source, { force: true });
    expect(spy).not.toHaveBeenCalled();
    expect(await listReceipts(ORG_A)).toEqual([]);

    await discardResponse(ORG_A, "r-1");
    expect(await listOutbox(ORG_A)).toEqual([]);
  });

  it("API #66: a 400 (no active organization) is not a definitive rejection: kept pending and retried later, never blocked", async () => {
    await enqueueResponse(ORG_A, selfItem("r-1"), [{ question_id: 1, value_choice_ids: [1] }]);
    jest.spyOn(source, "submitResponse").mockRejectedValueOnce(new ApiError("unknown", "The X-Organization-ID header is required.", 400));
    await syncOutbox(ORG_A, source);
    const [pending] = await listOutbox(ORG_A);
    expect(pending.blocked).toBeUndefined();
    expect(displayState(pending)).toBe("pending_sync");

    // The submission is idempotent (client_response_id): the retry lands once.
    await syncOutbox(ORG_A, source, { force: true });
    expect(await listOutbox(ORG_A)).toEqual([]);
    expect(await listReceipts(ORG_A)).toHaveLength(1);
  });

  it("API #66: a 404 for the audio's response marks the audio not accepted (answers received), never reported as completed nor retried", async () => {
    await interviewWithAudio(ORG_A, "r-1", "aud-1");
    const upload = jest.spyOn(source, "uploadAudio").mockRejectedValue(new ApiError("not_found", "Not Found.", 404));
    await syncOutbox(ORG_A, source);

    const [item] = await listOutbox(ORG_A);
    expect(item.responseId).toBeTruthy();
    expect(item.audio?.rejected).toBe("response_unavailable");
    expect(displayState(item)).toBe("audio_rejected");
    expect(await listReceipts(ORG_A)).toEqual([]);
    expect(hasItem(ORG_A, "audio-aud-1")).toBe(true);

    upload.mockClear();
    await syncOutbox(ORG_A, source, { force: true });
    expect(upload).not.toHaveBeenCalled();
  });

  // A 403 names a specific cause only when the server CONFIRMS it with a
  // contract `reason`. Without one (the deployed API d4cec70 and #67 send
  // none) or with an unknown one, the cause is not known: a neutral block,
  // data kept. The server's message text is never used to classify.
  describe("403 on submit: specific only with a confirmed reason", () => {
    it.each([
      ["recognized reason not_assigned_surveyor (API #68)", "interview", { reason: "not_assigned_surveyor" }, "not_assigned_surveyor"],
      ["recognized reason no_affiliate_profile (API #68)", "self", { reason: "no_affiliate_profile" }, "not_a_member"],
      // A confirmed reason wins over the modality: no inference either way.
      ["recognized no_affiliate_profile on an interview", "interview", { reason: "no_affiliate_profile" }, "not_a_member"],
      ["no reason, interview", "interview", {}, "forbidden"],
      ["no reason, self response", "self", {}, "forbidden"],
      ["unknown reason", "interview", { reason: "something_new" }, "forbidden"],
    ] as const)("%s", async (_label, mode, extra, expected) => {
      if (mode === "interview") await interviewWithAudio(ORG_A, "r-1", "aud-1");
      else await enqueueResponse(ORG_A, selfItem("r-1"), [{ question_id: 1, value_choice_ids: [1] }]);
      // The message even claims a cause; it must not be what decides.
      const error = new ApiError("forbidden", "No estás asignado como encuestador en esta organización.", 403, undefined, extra);
      const submit = jest.spyOn(source, "submitResponse").mockRejectedValueOnce(error);
      await syncOutbox(ORG_A, source);

      const [item] = await listOutbox(ORG_A);
      expect(item.blocked).toBe(expected);
      expect(hasItem(ORG_A, "answers-r-1")).toBe(true);
      if (mode === "interview") expect(hasItem(ORG_A, "audio-aud-1")).toBe(true);
      // Blocked: never resent automatically.
      submit.mockClear();
      await syncOutbox(ORG_A, source, { force: true });
      expect(submit).not.toHaveBeenCalled();
      expect(await listReceipts(ORG_A)).toEqual([]);
    });
  });

  it("a persistent server error never turns into continuous requests: automatic syncs wait a growing backoff, and nothing is duplicated", async () => {
    await enqueueResponse(ORG_A, selfItem("r-1"), [{ question_id: 1, value_choice_ids: [1] }]);
    const submit = jest.spyOn(source, "submitResponse").mockRejectedValue(new ApiError("server", "Server Error", 500));
    let clock = 1_000_000;
    const now = () => clock;

    await syncOutbox(ORG_A, source, { now });
    expect(submit).toHaveBeenCalledTimes(1);
    // Automatic syncs (focus, foreground, the 60 s timer) before the backoff ends send nothing.
    for (const elapsed of [0, 1_000, 4_999]) {
      clock = 1_000_000 + elapsed;
      await syncOutbox(ORG_A, source, { now });
    }
    expect(submit).toHaveBeenCalledTimes(1);

    clock = 1_000_000 + 5_000; // first backoff (5 s) elapsed
    await syncOutbox(ORG_A, source, { now });
    expect(submit).toHaveBeenCalledTimes(2);
    const [afterTwo] = await listOutbox(ORG_A);
    expect(afterTwo.attempts).toBe(2);
    expect(afterTwo.nextAttemptAt).toBe(clock + 10_000); // doubled

    // It keeps growing and is capped at 10 minutes.
    for (let index = 0; index < 12; index += 1) {
      const [current] = await listOutbox(ORG_A);
      clock = current.nextAttemptAt!;
      await syncOutbox(ORG_A, source, { now });
    }
    const [capped] = await listOutbox(ORG_A);
    expect(capped.nextAttemptAt! - clock).toBe(10 * 60_000);
    // One outbox entry and no receipt: never duplicated, never "Recibido".
    expect(await listOutbox(ORG_A)).toHaveLength(1);
    expect(await listReceipts(ORG_A)).toEqual([]);
  });

  it("blocks an interview from someone who is no longer an assigned surveyor", async () => {
    await interviewWithAudio(ORG_A, "r-1", "aud-1");
    jest.spyOn(source, "submitResponse").mockRejectedValueOnce(new ApiError("forbidden", "x", 403, undefined, { reason: "not_assigned_surveyor" }));
    await syncOutbox(ORG_A, source);
    const [item] = await listOutbox(ORG_A);
    expect(item.blocked).toBe("not_assigned_surveyor");
    expect(hasItem(ORG_A, "audio-aud-1")).toBe(true);
  });

  it("stops before the next request when the session or organization changes mid-sync", async () => {
    await enqueueResponse(ORG_A, selfItem("r-1"), []);
    await enqueueResponse(ORG_A, selfItem("r-2"), []);
    let current = true;
    guard.mockReturnValue(() => current);
    const spy = jest.spyOn(source, "submitResponse").mockImplementation(async (org, versionId, submission) => {
      current = false; // signed out / switched while the first request was in flight
      return createFixtureSurveySource(async () => undefined).submitResponse(org, versionId, submission);
    });
    const result = await syncOutbox(ORG_A, source);

    expect(result.stoppedReason).toBe("session_changed");
    expect(spy).toHaveBeenCalledTimes(1);
    expect((await listOutbox(ORG_A)).map((value) => value.id)).toEqual(["r-1", "r-2"]); // reply not trusted under the new session
    expect(guard).toHaveBeenCalledWith("org-a");
  });

  it("sign-out during an audio upload: nothing is confirmed afterwards, the recording stays, and the retry neither duplicates the answers nor the audio", async () => {
    await interviewWithAudio(ORG_A, "r-1", "aud-1");
    let current = true;
    guard.mockReturnValue(() => current);
    const submit = jest.spyOn(source, "submitResponse");
    const realUpload = source.uploadAudio.bind(source);
    const upload = jest.spyOn(source, "uploadAudio").mockImplementationOnce(async (org, input, assertCurrent) => {
      assertCurrent(); // upload session opened under the original account...
      current = false; // ...then signed out while the bytes were going up
      assertCurrent(); // the confirmation step must not go out
    });

    const stopped = await syncOutbox(ORG_A, source);
    expect(stopped.stoppedReason).toBe("session_changed");
    expect(hasItem(ORG_A, "audio-aud-1")).toBe(true);
    expect((await listOutbox(ORG_A)).map((value) => [value.id, displayState(value)])).toEqual([["r-1", "audio_pending"]]);
    expect(await listReceipts(ORG_A)).toEqual([]);

    // Back in the same account: only the audio is retried, from a new upload session.
    current = true;
    upload.mockImplementation(realUpload);
    await syncOutbox(ORG_A, source, { force: true });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(upload).toHaveBeenCalledTimes(2);
    expect(hasItem(ORG_A, "audio-aud-1")).toBe(false);
    expect((await listReceipts(ORG_A)).map((receipt) => [receipt.id, receipt.withAudio])).toEqual([["r-1", true]]);
  });

  it("«Cerrar sesión y conservarlas»: the response and its audio stay on the phone, another account never sends them, and the same account sends both once on its return", async () => {
    // Saved offline; signing out and keeping them runs no storage operation at all.
    online = false;
    await interviewWithAudio(ORG_A, "r-1", "aud-1");
    expect((await syncOutbox(ORG_A, source)).stoppedReason).toBe("offline");
    online = true;
    const submit = jest.spyOn(source, "submitResponse");
    const upload = jest.spyOn(source, "uploadAudio");

    // Another account signs in on the same phone: nothing of user-1 is listed or sent.
    await syncOutbox(OTHER_USER, source, { force: true });
    expect(submit).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
    expect(hasItem(ORG_A, "audio-aud-1")).toBe(true);
    expect((await pendingForAccount("user-1")).map(({ items }) => items.map((value) => [value.id, displayState(value)]))).toEqual([[["r-1", "pending_sync"]]]);

    // The same account comes back: answers once, then the audio once; only then is the local copy gone.
    await syncOutbox(ORG_A, source, { force: true });
    expect(submit.mock.calls.map(([org, , submission]) => [org, submission.client_response_id])).toEqual([["org-a", "r-1"]]);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(hasItem(ORG_A, "audio-aud-1")).toBe(false);
    expect(await listOutbox(ORG_A)).toEqual([]);
    expect((await listReceipts(ORG_A)).map((receipt) => [receipt.id, receipt.withAudio])).toEqual([["r-1", true]]);
  });

  it("never lists, sends or reports one account's or organization's pending items for another", async () => {
    await enqueueResponse(ORG_A, selfItem("a-1"), []);
    await enqueueResponse(ORG_B, selfItem("b-1"), []);
    await enqueueResponse(OTHER_USER, selfItem("u2-1"), []);
    const spy = jest.spyOn(source, "submitResponse");

    await syncOutbox(ORG_B, source);
    expect(spy.mock.calls.map(([org, , submission]) => [org, submission.client_response_id])).toEqual([["org-b", "b-1"]]);
    expect((await listOutbox(ORG_A)).map((value) => value.id)).toEqual(["a-1"]);

    const pending = await pendingForAccount("user-1");
    expect(pending.map(({ scope, items }) => [scope.organizationId, items.map((value) => value.id)])).toEqual([["org-a", ["a-1"]]]);
    expect((await pendingForAccount("user-2"))[0].items.map((value) => value.id)).toEqual(["u2-1"]);
  });

  it("does not double-send when a second sync starts while one is running", async () => {
    await enqueueResponse(ORG_A, selfItem("r-1"), []);
    const spy = jest.spyOn(source, "submitResponse");
    await Promise.all([syncOutbox(ORG_A, source), syncOutbox(ORG_A, source)]);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("does not create a second outbox entry when the same response is saved twice (double tap)", async () => {
    await enqueueResponse(ORG_A, selfItem("r-1"), []);
    await enqueueResponse(ORG_A, selfItem("r-1"), []);
    expect(await listOutbox(ORG_A)).toHaveLength(1);
  });
});
