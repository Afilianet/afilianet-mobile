import { randomUUID } from "expo-crypto";
import { captureApiSessionGuard } from "../../api/client";
import { isApiError } from "../../api/errors";
import { isInvalidIdentifierError, isSendableOrigin, ledgerKey, legacyOrigin, OriginMismatchError, readOriginLedger, resolveOrigin, UNCONFIRMED_ORIGIN, type OriginLedger, type SurveyOrigin } from "./origin";
import type { SurveySource } from "./source";
import type { AudioConfig, ConsentAudio, RespondentType, SurveyAnswer } from "./types";
import { listScopes, openBytes, openJson, removeItem, sealJson, type SurveyScope } from "./vault";

/**
 * Persistent outbox for completed survey responses, per account+organization
 * (contract: API feat/survey-module @ aa94798).
 *
 * - Answers first, audio second: a pass submits every pending answer set,
 *   then a pass uploads audio (it needs the server's response id and an
 *   accepted consent).
 * - client_response_id is generated once on the device; the server returns
 *   the ORIGINAL response for a repeat (201), so a resend after a lost reply,
 *   a crash or a double tap never duplicates.
 * - The local copy is deleted ONLY after the server confirmed it.
 * - A sync is bound to the session and organization it started in; if either
 *   changes it stops before the next request.
 * - Permanent refusals (version closed, not an assigned surveyor, modality
 *   not allowed) are never retried automatically: the item is KEPT, blocked,
 *   until the person decides.
 * - Origin isolation (docs/AISLAMIENTO_ORIGEN_ENCUESTAS_ES.md): every item
 *   and its audio belong to ONE origin (sample data or one API server), set
 *   when it is stored and never changed. A sync only ever sends the items of
 *   its source's exact origin; everything else -- another origin, or an old
 *   item whose origin cannot be proven -- is kept untouched and never sent.
 */

export const OUTBOX = "outbox";
export const RECEIPTS = "receipts";
const MAX_RECEIPTS = 50;
const BASE_RETRY_MS = 5_000;
const MAX_RETRY_MS = 10 * 60_000;

/**
 * `version_unavailable`: API #66 answered 404 -- the version is not in the active organization (or no longer exists).
 * `forbidden`: a 403 whose cause the server did not confirm with a known `reason` -- neutral on purpose.
 * `not_a_member`: 403 confirmed with `reason: "no_affiliate_profile"` (API #68). Items stored before, when it
 * was inferred, keep rendering it.
 * `invalid_identifier`: refused on the phone, before any request: an id the contract requires as a UUID is not one.
 */
export type BlockReason =
  | "survey_version_closed"
  | "not_assigned_surveyor"
  | "respondent_type_not_allowed"
  | "not_a_member"
  | "version_unavailable"
  | "forbidden"
  | "invalid_identifier";
/** `response_unavailable`: API #66 answered 404 for the response the audio belongs to (outside the active organization). */
export type AudioRejectReason =
  | "unsupported_mime_type"
  | "object_too_large"
  | "audio_consent_required"
  | "response_unavailable"
  | "invalid_identifier"
  /** API: the stored object did not match what was declared, twice (one retry with a new session). */
  | "verification_failed"
  /** API: the response already holds a different audio (other type or size). */
  | "audio_already_uploaded";

export interface OutboxAudio {
  clientAudioId: string;
  mimeType: string;
  durationMs: number;
  interrupted: boolean;
  bytes: number;
  /** Set once the server confirmed the upload. */
  receivedAt?: string;
  /** Permanently refused (type/size/consent): kept until the person discards it. */
  rejected?: AudioRejectReason;
  /**
   * The server already refused one upload session of this audio as not matching
   * (422 verification_failed / object_not_found). API: retry ONCE with a new
   * session (it helps only if the upload was truncated); a second refusal is final.
   */
  verificationRetried?: boolean;
  /** The bytes reached this server audio id; only its confirmation is still pending. */
  uploadedAudioId?: string;
  /** Always its response's origin (checked when stored); absent on audio stored before origins existed. */
  origin?: SurveyOrigin;
}

export interface OutboxItem {
  id: string;
  surveyId: string;
  versionId: string;
  surveyTitle: string;
  respondentType: RespondentType;
  consentAudio: ConsentAudio | null;
  completedAt: string;
  /** Required questions left unanswered (an interview saved incomplete); absent on older items. */
  missingRequired?: number;
  audio: OutboxAudio | null;
  responseId?: string;
  receivedAt?: string;
  attempts: number;
  nextAttemptAt?: number;
  lastError?: string;
  blocked?: BlockReason;
  /** Set when stored, never changed; absent on items stored before origins existed. */
  origin?: SurveyOrigin;
}

export interface OutboxReceipt {
  id: string;
  /** Which survey, version and kind of response the server confirmed; absent on receipts recorded before vc18 (never guessed). */
  surveyId?: string;
  versionId?: string;
  respondentType?: RespondentType;
  surveyTitle: string;
  receivedAt: string;
  withAudio: boolean;
  /** Carried from the sent item; absent on receipts recorded before it existed (shown as unknown, never guessed). */
  missingRequired?: number;
  origin?: SurveyOrigin;
}

/**
 * Distinct states, never merged:
 * - saved: answers on this phone; no send attempted yet.
 * - pending_sync: waiting to send the answers.
 * - audio_pending: the server has the answers; the audio is still on this phone.
 * - audio_rejected: the server has the answers; it will not take this audio.
 * - blocked: the server will not take the answers (see BlockReason).
 * ("Recibido" is an OutboxReceipt: once confirmed, nothing stays on the phone.)
 */
export type OutboxDisplayState = "saved" | "pending_sync" | "audio_pending" | "audio_rejected" | "blocked";

export function displayState(item: OutboxItem): OutboxDisplayState {
  if (item.blocked) return "blocked";
  if (item.responseId) return item.audio?.rejected ? "audio_rejected" : "audio_pending";
  return item.attempts > 0 ? "pending_sync" : "saved";
}

const answersName = (id: string) => `answers-${id}`;
export const audioName = (clientAudioId: string) => `audio-${clientAudioId}`;

let tail: Promise<unknown> = Promise.resolve();
const syncing = new Set<string>();

function serialized<T>(action: () => Promise<T>): Promise<T> {
  const next = tail.then(action, action);
  tail = next.catch(() => undefined);
  return next;
}

async function readIndex(scope: SurveyScope): Promise<OutboxItem[]> {
  return (await openJson<OutboxItem[]>(scope, OUTBOX)) ?? [];
}

async function writeIndex(scope: SurveyScope, items: OutboxItem[]): Promise<void> {
  await sealJson(scope, OUTBOX, items);
}

type WithOrigin<T> = T & { origin: SurveyOrigin };

export const itemOrigin = (item: OutboxItem, ledger: OriginLedger) =>
  resolveOrigin(item.origin, ledger, ledgerKey.outbox(item.id), () => legacyOrigin(item.surveyId, item.versionId));
/** An audio always travels with its own response's origin; if they ever disagree it belongs to neither. */
export const outboxAudioOrigin = (item: OutboxItem, ledger: OriginLedger) => {
  const owner = itemOrigin(item, ledger);
  const own = item.audio?.origin;
  return own === undefined || own === owner ? owner : UNCONFIRMED_ORIGIN;
};
// Receipts never carried their version: one stored before origins existed cannot be proven.
const receiptOrigin = (receipt: OutboxReceipt, ledger: OriginLedger) => resolveOrigin(receipt.origin, ledger, ledgerKey.receipt(receipt.id), () => UNCONFIRMED_ORIGIN);

export function newClientId(): string {
  return randomUUID();
}

/** Every item on the phone for this account+organization, of every origin, with `origin` filled in (stored or classified). */
export async function listOutbox(scope: SurveyScope): Promise<WithOrigin<OutboxItem>[]> {
  const [items, ledger] = await Promise.all([serialized(() => readIndex(scope)), readOriginLedger(scope)]);
  return items.map((item) => ({ ...item, origin: itemOrigin(item, ledger) }));
}

export async function listReceipts(scope: SurveyScope): Promise<WithOrigin<OutboxReceipt>[]> {
  const [receipts, ledger] = await Promise.all([openJson<OutboxReceipt[]>(scope, RECEIPTS), readOriginLedger(scope)]);
  return (receipts ?? []).map((receipt) => ({ ...receipt, origin: receiptOrigin(receipt, ledger) }));
}

/**
 * Stores a completed response on the phone ("Guardado en el dispositivo").
 * Audio, if any, was sealed already. The item names its origin -- the draft's
 * -- and its audio must come from that same origin.
 */
/**
 * What changed in one account+organization's outbox, for the screens showing
 * it: `enqueued` (a response was just saved: send it now, do not wait for the
 * next periodic attempt), `synced` (a sync ended: the server may have
 * confirmed something) and `changed` (discarded by the person).
 */
export type OutboxEvent = "enqueued" | "synced" | "changed";
type OutboxListener = (scopeKey: string, event: OutboxEvent) => void;
const listeners = new Set<OutboxListener>();

export function subscribeOutbox(listener: OutboxListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify(scope: SurveyScope, event: OutboxEvent) {
  const key = `${scope.userId}.${scope.organizationId}`;
  for (const listener of [...listeners]) {
    try {
      listener(key, event);
    } catch {
      // A screen's listener never breaks the outbox.
    }
  }
}

export async function enqueueResponse(
  scope: SurveyScope,
  item: Omit<OutboxItem, "attempts" | "origin"> & { origin: SurveyOrigin },
  answers: SurveyAnswer[],
): Promise<OutboxItem> {
  if (!isSendableOrigin(item.origin)) throw new OriginMismatchError("A response needs the origin of an active source.");
  if (item.audio?.origin !== undefined && item.audio.origin !== item.origin) throw new OriginMismatchError("A response and its audio must share one origin.");
  return serialized(async () => {
    const items = await readIndex(scope);
    const existing = items.find((value) => value.id === item.id);
    if (existing) return existing;
    await sealJson(scope, answersName(item.id), answers);
    const stored: OutboxItem = { ...item, audio: item.audio && { ...item.audio, origin: item.origin }, attempts: 0 };
    await writeIndex(scope, [...items, stored]);
    return stored;
  }).then((stored) => {
    notify(scope, "enqueued");
    return stored;
  });
}

async function recordReceipt(scope: SurveyScope, item: OutboxItem, receivedAt: string, withAudio: boolean) {
  const [receipts, ledger] = await Promise.all([openJson<OutboxReceipt[]>(scope, RECEIPTS).then((value) => value ?? []), readOriginLedger(scope)]);
  await sealJson(scope, RECEIPTS, [
    {
      id: item.id,
      surveyId: item.surveyId,
      versionId: item.versionId,
      respondentType: item.respondentType,
      surveyTitle: item.surveyTitle,
      receivedAt,
      withAudio,
      ...(item.missingRequired === undefined ? {} : { missingRequired: item.missingRequired }),
      origin: itemOrigin(item, ledger),
    },
    ...receipts.filter((receipt) => receipt.id !== item.id),
  ].slice(0, MAX_RECEIPTS));
}

/**
 * Explicit, user-confirmed discard of one whole response (e.g. its survey
 * closed). With `origin`, only an item of that origin: nothing of another
 * origin is touched from the active one.
 */
export async function discardResponse(scope: SurveyScope, id: string, origin?: SurveyOrigin): Promise<void> {
  return serialized(async () => {
    const items = await readIndex(scope);
    const item = items.find((value) => value.id === id);
    if (!item) return;
    if (origin !== undefined && itemOrigin(item, await readOriginLedger(scope)) !== origin) return;
    await removeItem(scope, answersName(id));
    if (item.audio) await removeItem(scope, audioName(item.audio.clientAudioId));
    await writeIndex(scope, items.filter((value) => value.id !== id));
    notify(scope, "changed");
  });
}

/** Explicit discard of an audio the server refused; the already-received answers become a receipt. */
export async function discardRejectedAudio(scope: SurveyScope, id: string, origin?: SurveyOrigin): Promise<void> {
  return serialized(async () => {
    const items = await readIndex(scope);
    const item = items.find((value) => value.id === id);
    if (!item?.audio?.rejected || !item.responseId) return;
    if (origin !== undefined && itemOrigin(item, await readOriginLedger(scope)) !== origin) return;
    await removeItem(scope, audioName(item.audio.clientAudioId));
    await recordReceipt(scope, item, item.receivedAt ?? new Date().toISOString(), false);
    await writeIndex(scope, items.filter((value) => value.id !== id));
    notify(scope, "changed");
  });
}

/** Items still on the phone for one account, across all its organizations (sign-out check). */
export async function pendingForAccount(userId: string): Promise<{ scope: SurveyScope; items: OutboxItem[] }[]> {
  const result: { scope: SurveyScope; items: OutboxItem[] }[] = [];
  for (const scope of await listScopes()) {
    if (scope.userId !== userId) continue;
    const items = await listOutbox(scope).catch(() => []);
    if (items.length) result.push({ scope, items });
  }
  return result;
}

export interface SyncProgress {
  phase: "answers" | "audio";
  done: number;
  total: number;
}

export interface SyncResult {
  received: number;
  remaining: number;
  /** Set when the whole pass stopped early (offline, session/organization changed). */
  stoppedReason?: "offline" | "session_changed";
  errors: string[];
  /** Items kept and NOT sent because they belong to another origin (or an unconfirmed one). */
  otherOrigin: number;
}

class SessionChanged extends Error {}

function backoff(attempts: number): number {
  return Math.min(MAX_RETRY_MS, BASE_RETRY_MS * 2 ** Math.max(0, attempts - 1));
}

function blockReason(error: unknown): BlockReason | null {
  if (isInvalidIdentifierError(error)) return "invalid_identifier";
  if (!isApiError(error)) return null;
  if (error.reason === "survey_version_closed") return "survey_version_closed";
  if (error.reason === "not_assigned_surveyor") return "not_assigned_surveyor";
  if (error.reason === "no_affiliate_profile") return "not_a_member";
  if (error.reason === "respondent_type_not_allowed") return "respondent_type_not_allowed";
  // A specific cause only when the server confirms it with a contract
  // `reason` (API #68: no_affiliate_profile, not_assigned_surveyor). The
  // deployed API (d4cec70, also #67) still omits it for several causes; the
  // modality does not prove the cause and the message is never parsed: a
  // neutral block, with the data kept.
  if (error.kind === "forbidden") return "forbidden";
  // API #66: 404 = the version is not in the active organization. Retrying
  // cannot change that; it is kept for the person to read and discard.
  if (error.kind === "not_found") return "version_unavailable";
  return null;
}

function audioRejection(error: unknown): AudioRejectReason | null {
  if (isInvalidIdentifierError(error)) return "invalid_identifier";
  if (!isApiError(error)) return null;
  if (
    error.reason === "unsupported_mime_type" ||
    error.reason === "object_too_large" ||
    error.reason === "audio_consent_required" ||
    error.reason === "audio_already_uploaded"
  ) {
    return error.reason;
  }
  if (error.kind === "not_found") return "response_unavailable";
  return null;
}

/**
 * Sends what is pending for ONE account+organization. `force` ignores the
 * retry backoff (the person tapped "Sincronizar ahora"); blocked items are
 * never resent automatically.
 *
 * Every caller (opening, returning to the foreground, the periodic retry,
 * "Sincronizar ahora", sign-out) goes through here, and only items whose
 * origin is EXACTLY the source's are sent -- answers and audio alike. The
 * origin is checked again on the freshly read item right before each request.
 */
export async function syncOutbox(
  scope: SurveyScope,
  source: SurveySource,
  options: { force?: boolean; now?: () => number; onProgress?: (progress: SyncProgress) => void } = {},
): Promise<SyncResult> {
  const key = `${scope.userId}.${scope.organizationId}`;
  const now = options.now ?? Date.now;
  if (syncing.has(key)) return { received: 0, remaining: (await listOutbox(scope)).length, errors: [], otherOrigin: 0 };
  syncing.add(key);
  const stillCurrent = captureApiSessionGuard(scope.organizationId);
  const requireCurrent = () => {
    if (!stillCurrent()) throw new SessionChanged();
  };
  const result: SyncResult = { received: 0, remaining: 0, errors: [], otherOrigin: 0 };

  // Each mutation re-reads the index, so a concurrent enqueue is never lost.
  // No change can relabel an item or its audio.
  const update = (id: string, change: (item: OutboxItem) => OutboxItem | null) =>
    serialized(async () => {
      const items = await readIndex(scope);
      const next: OutboxItem[] = [];
      for (const item of items) {
        if (item.id !== id) next.push(item);
        else {
          const changed = change(item);
          if (changed) next.push({ ...changed, origin: item.origin, audio: changed.audio && item.audio ? { ...changed.audio, origin: item.audio.origin } : changed.audio });
        }
      }
      await writeIndex(scope, next);
    });

  // Read fresh on every check: what decides whether an item may go is what is on disk now.
  const sendable = isSendableOrigin(source.origin);
  const ownItems = async () => {
    const [items, ledger] = await Promise.all([serialized(() => readIndex(scope)), readOriginLedger(scope)]);
    const own = items.filter((item) => sendable && itemOrigin(item, ledger) === source.origin);
    return { own, others: items.length - own.length, ledger };
  };
  const stillOwn = async (id: string, audio = false) => {
    const { own, ledger } = await ownItems();
    const item = own.find((value) => value.id === id);
    return Boolean(item) && (!audio || outboxAudioOrigin(item!, ledger) === source.origin);
  };

  const complete = async (item: OutboxItem, receivedAt: string, withAudio: boolean) => {
    await serialized(() => recordReceipt(scope, item, receivedAt, withAudio));
    await update(item.id, () => null);
    result.received += 1;
  };

  const recordFailure = async (item: OutboxItem, error: unknown) => {
    const offline = isApiError(error) && (error.kind === "offline" || error.kind === "timeout");
    await update(item.id, (current) => ({
      ...current,
      attempts: current.attempts + 1,
      // No connection says nothing about the server: no growing wait, so the
      // next trigger (reconnection, foreground, the periodic tick) sends it.
      // Only a server-side failure backs off.
      nextAttemptAt: offline ? undefined : now() + backoff(current.attempts + 1),
      lastError: offline ? "offline" : isApiError(error) ? error.kind : "unknown",
    }));
    if (offline) throw error;
    result.errors.push(item.id);
  };

  // An item whose last try failed for lack of connection is always due: items
  // stored by vc25 may still carry a wait of up to 10 min from offline tries.
  const due = (item: OutboxItem) =>
    !item.blocked && (options.force || item.lastError === "offline" || !item.nextAttemptAt || item.nextAttemptAt <= now());

  try {
    // Pass 1: answers, of this source's origin only.
    const first = await ownItems();
    result.otherOrigin = first.others;
    const answersDue = first.own.filter((item) => !item.responseId && due(item));
    for (const [index, snapshot] of answersDue.entries()) {
      options.onProgress?.({ phase: "answers", done: index, total: answersDue.length });
      requireCurrent();
      if (!(await stillOwn(snapshot.id))) continue;
      const answers = await openJson<SurveyAnswer[]>(scope, answersName(snapshot.id));
      if (!answers) {
        await update(snapshot.id, (current) => ({ ...current, lastError: "local_missing" }));
        result.errors.push(snapshot.id);
        continue;
      }
      try {
        const receipt = await source.submitResponse(scope.organizationId, snapshot.versionId, {
          client_response_id: snapshot.id,
          respondent_type: snapshot.respondentType,
          submitted_at: snapshot.completedAt,
          consent_audio: snapshot.consentAudio,
          // Contract rule (API aa94798): the version's own id identifies the consent text that was read.
          consent_version: snapshot.consentAudio ? snapshot.versionId : null,
          answers,
        });
        requireCurrent();
        // Confirmed by the server: only now may the local answers go.
        await update(snapshot.id, (current) => ({
          ...current,
          responseId: receipt.id,
          receivedAt: receipt.received_at,
          attempts: 0,
          nextAttemptAt: undefined,
          lastError: undefined,
        }));
        await removeItem(scope, answersName(snapshot.id));
        const expectsAudio = Boolean(snapshot.audio) && snapshot.consentAudio === "accepted";
        if (!expectsAudio) {
          if (snapshot.audio) await removeItem(scope, audioName(snapshot.audio.clientAudioId));
          await complete(snapshot, receipt.received_at, false);
        }
      } catch (error) {
        if (error instanceof SessionChanged) throw error;
        const blocked = blockReason(error);
        if (blocked) {
          await update(snapshot.id, (current) => ({ ...current, blocked, nextAttemptAt: undefined, lastError: undefined }));
          continue;
        }
        await recordFailure(snapshot, error);
      }
    }

    // Pass 2: audio, only for responses the server already has, and only with
    // the same origin as its response -- an audio never goes to another server.
    const second = await ownItems();
    const audioDue = second.own.filter(
      (item) =>
        item.responseId &&
        item.audio &&
        !item.audio.receivedAt &&
        !item.audio.rejected &&
        outboxAudioOrigin(item, second.ledger) === source.origin &&
        due(item),
    );
    let audioConfig: AudioConfig | null = null;
    for (const [index, snapshot] of audioDue.entries()) {
      options.onProgress?.({ phase: "audio", done: index, total: audioDue.length });
      const audio = snapshot.audio!;
      requireCurrent();
      if (!(await stillOwn(snapshot.id, true))) continue;
      try {
        // Limits are read from the server, never hardcoded.
        audioConfig ??= await source.getAudioConfig(scope.organizationId);
        requireCurrent();
        const localRejection: AudioRejectReason | null = !audioConfig.allowed_mime_types.includes(audio.mimeType)
          ? "unsupported_mime_type"
          : audio.bytes > audioConfig.max_bytes
            ? "object_too_large"
            : null;
        if (localRejection) {
          await update(snapshot.id, (current) => ({ ...current, audio: current.audio && { ...current.audio, rejected: localRejection } }));
          continue;
        }
        const bytes = await openBytes(scope, audioName(audio.clientAudioId));
        if (!bytes) {
          await update(snapshot.id, (current) => ({ ...current, lastError: "local_missing" }));
          result.errors.push(snapshot.id);
          continue;
        }
        await source.uploadAudio(scope.organizationId, {
          responseId: snapshot.responseId!,
          mimeType: audio.mimeType,
          bytes,
          durationSeconds: Math.max(1, Math.round(audio.durationMs / 1000)),
          interrupted: audio.interrupted,
          uploadedAudioId: audio.uploadedAudioId,
          onUploaded: (audioId) => update(snapshot.id, (current) => ({ ...current, audio: current.audio && { ...current.audio, uploadedAudioId: audioId } })).then(() => undefined),
        }, requireCurrent);
        requireCurrent();
        await removeItem(scope, audioName(audio.clientAudioId));
        await complete(snapshot, snapshot.receivedAt ?? new Date().toISOString(), true);
      } catch (error) {
        if (error instanceof SessionChanged) throw error;
        if (isApiError(error) && (error.reason === "verification_failed" || error.reason === "object_not_found")) {
          if (snapshot.audio?.verificationRetried) {
            await update(snapshot.id, (current) => ({ ...current, audio: current.audio && { ...current.audio, uploadedAudioId: undefined, rejected: "verification_failed" } }));
            continue;
          }
          // One more try, with a NEW session (the refused id is forgotten) and the backoff of any server failure.
          await update(snapshot.id, (current) => ({ ...current, audio: current.audio && { ...current.audio, uploadedAudioId: undefined, verificationRetried: true } }));
          await recordFailure({ ...snapshot, audio: { ...audio, verificationRetried: true } }, error);
          continue;
        }
        const rejected = audioRejection(error);
        if (rejected) {
          await update(snapshot.id, (current) => ({ ...current, audio: current.audio && { ...current.audio, rejected } }));
          continue;
        }
        await recordFailure(snapshot, error);
      }
    }
  } catch (error) {
    if (error instanceof SessionChanged) result.stoppedReason = "session_changed";
    else if (isApiError(error) && (error.kind === "offline" || error.kind === "timeout")) result.stoppedReason = "offline";
    else throw error;
  } finally {
    syncing.delete(key);
  }
  result.remaining = (await listOutbox(scope)).length;
  notify(scope, "synced");
  return result;
}
