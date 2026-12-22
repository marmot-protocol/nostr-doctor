import { BehaviorSubject } from "rxjs";
import { getEventUID, type NostrEvent } from "applesauce-core/helpers";

/**
 * Pending events collected during the report flow (read-only mode) or loaded
 * from a referral pack. Keyed by event UID so replaceable events (kind:0,
 * kind:10002, etc.) are automatically deduplicated — a later fix for the same
 * kind always overwrites the earlier one.
 *
 * Use getEventUID() from applesauce-core/helpers to derive the key:
 *   - Regular/ephemeral:           event.id
 *   - Replaceable (0, 3, 10000–): "kind:pubkey:"
 *   - Parameterized addressable:   "kind:pubkey:d-tag"
 *
 * Fixes published while signed in are never kept here.
 * Cleared after events are published or the user starts over.
 */
export const draftEvents$ = new BehaviorSubject<Record<string, NostrEvent>>({});

/** Forget one draft, because it was published or is no longer wanted. */
export function dropDraft(event: NostrEvent) {
  const next = { ...draftEvents$.getValue() };
  delete next[getEventUID(event)];
  draftEvents$.next(next);
}
