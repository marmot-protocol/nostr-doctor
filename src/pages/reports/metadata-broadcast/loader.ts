// ---------------------------------------------------------------------------
// Metadata Broadcast loader
//
// Collects the copies of the subject's metadata events (kinds 0, 3, 10002,
// 10050, 10063) held by each of the subject's outbox relays and the lookup
// relays, so the page can compare them with the newest one.
//
// Pattern D: user.outboxes$ → defined() + first() → switchMap →
//            combineLatestByIndex of per-relay streams
//
// State updates relay-by-relay and event-by-event as copies arrive.
// The page layer applies takeUntil(timer(N)) + toLoaderState(), then keeps up
// with later changes to the relay list through followRelays().
// ---------------------------------------------------------------------------

import type { User } from "applesauce-common/casts";
import { relaySet } from "applesauce-core/helpers";
import { defined } from "applesauce-core/observable";
import { of, shareReplay, type Observable } from "rxjs";
import { catchError, first, map, switchMap, timeout } from "rxjs/operators";
import type { RelayCopies } from "../../../lib/relay-copies.ts";
import { LOOKUP_RELAYS } from "../../../lib/relay.ts";
import { COPIES_OUTBOX_WAIT_MS } from "../../../lib/timeouts.ts";
import { loadRelayCopies } from "../../../observable/loaders/relay-copies.ts";
import { combineLatestByIndex } from "../../../observable/operator/combine-latest-by-index.ts";

export const METADATA_KINDS = [0, 3, 10002, 10050, 10063] as const;

export type MetadataBroadcastState = {
  /**
   * What each checked relay holds (outboxes + LOOKUP_RELAYS, deduped). A relay
   * still marked `checking` when the loader completes ran out of time.
   */
  relays: Map<string, RelayCopies>;
  /** False when no relay list was found, so only LOOKUP_RELAYS are checked. */
  hasOutboxes: boolean;
};

export function createLoader(user: User): Observable<MetadataBroadcastState> {
  return user.outboxes$.pipe(
    defined(), // skip undefined (cache miss) and null
    first(), // take first cached outbox list and complete
    // Without a relay list the lookup relays can still be compared.
    timeout({ first: COPIES_OUTBOX_WAIT_MS, with: () => of<string[]>([]) }),
    catchError(() => of<string[]>([])),
    switchMap((outboxes) => {
      const urls = relaySet(outboxes, LOOKUP_RELAYS); // merge + dedup relay sources
      return of(urls).pipe(
        combineLatestByIndex(
          switchMap((url) => loadRelayCopies(url, user.pubkey, METADATA_KINDS)),
        ),
        map((copies) => ({
          relays: new Map(urls.map((url, index) => [url, copies[index]])),
          hasOutboxes: outboxes.length > 0,
        })),
      );
    }),
    catchError(() =>
      of({ relays: new Map<string, RelayCopies>(), hasOutboxes: false }),
    ),
    shareReplay(1), // prevent re-execution on multiple subscribers
  );
}
