import { config } from "../config/env";
import { listDrafts } from "../features/surveys/library";
import { apiOrigin, FIXTURE_ORIGIN } from "../features/surveys/origin";
import { listOutbox } from "../features/surveys/outbox";
import { listScopes } from "../features/surveys/vault";
import { countAssistedFromOtherServers } from "./assistedQueue";

export interface ForeignPending {
  assisted: number;
  surveyResponses: number;
  surveyDrafts: number;
}

export const NO_FOREIGN_PENDING: ForeignPending = { assisted: 0, surveyResponses: 0, surveyDrafts: 0 };

export function foreignPendingTotal(counts: ForeignPending): number {
  return counts.assisted + counts.surveyResponses + counts.surveyDrafts;
}

/**
 * What this phone keeps for another API server, in numbers only. Reads no
 * content into the UI: no names, answers, photos or ids. Never moves, sends or
 * deletes anything. Sample data (the fixture source) is not another server.
 */
export async function countForeignPending(): Promise<ForeignPending> {
  const current = apiOrigin(config.apiBaseUrl);
  // Another server, or one never confirmed (saved before origins existed): never sent from here.
  const foreign = (origin: string) => origin !== FIXTURE_ORIGIN && origin !== current;
  let surveyResponses = 0;
  let surveyDrafts = 0;
  for (const scope of await listScopes().catch(() => [])) {
    const [items, drafts] = await Promise.all([listOutbox(scope).catch(() => []), listDrafts(scope).catch(() => [])]);
    surveyResponses += items.filter((item) => foreign(item.origin)).length;
    surveyDrafts += drafts.filter((draft) => foreign(draft.origin)).length;
  }
  const assisted = await countAssistedFromOtherServers().catch(() => 0);
  return { assisted, surveyResponses, surveyDrafts };
}
