// ---------------------------------------------------------------------------
// Other Relay Lists: favorites, search and blocked relays. Blocked relays are
// shown without a health check, because apps should not connect to them.
// ---------------------------------------------------------------------------

import type { User } from "applesauce-common/casts";
import {
  catchError,
  combineLatest,
  defaultIfEmpty,
  distinct,
  filter,
  map,
  mergeMap,
  of,
  scan,
  share,
  shareReplay,
  startWith,
  take,
  timeout,
  type Observable,
} from "rxjs";
import { ReqCloseError } from "applesauce-relay";
import { pool } from "../../../lib/relay.ts";
import { checkRelays, type RelayChecks } from "../../../lib/relays/health.ts";
import {
  BLOCKED_LIST_KIND,
  discoverLists,
  FAVORITE_LIST_KIND,
  SEARCH_LIST_KIND,
  type ListDiscovery,
} from "../../../lib/relays/lists.ts";
import { relayPolicy } from "../../../lib/relays/policy.ts";
import { RELAY_REQUEST_TIMEOUT_MS } from "../../../lib/timeouts.ts";
import { listedRelays } from "../relay-lists/loader.ts";

export type SearchSupport = "supported" | "unsupported" | "unknown";
export type OtherRelayListsState = {
  discovery: ListDiscovery;
  checks: RelayChecks;
  search: Record<string, SearchSupport>;
};

export const CHECKED_KINDS = [FAVORITE_LIST_KIND, SEARCH_LIST_KIND];
const KINDS = [...CHECKED_KINDS, BLOCKED_LIST_KIND];

/** Other refusals, like a busy database, say nothing about search. */
const REFUSED_SEARCH = /^(unsupported|invalid):|unrecogni[sz]ed/i;

/** Asks for one search result. A match proves support. */
function probeSearch(url: string): Observable<SearchSupport> {
  return pool
    .relay(url)
    .request({ kinds: [1], search: "nostr", limit: 1 }, { reconnect: false })
    .pipe(
      take(1),
      // Relays without search may ignore the term and return any note.
      map((event): SearchSupport =>
        JSON.stringify(event).toLowerCase().includes("nostr")
          ? "supported"
          : "unknown",
      ),
      timeout({ first: RELAY_REQUEST_TIMEOUT_MS }),
      catchError((error: unknown) =>
        of<SearchSupport>(
          error instanceof ReqCloseError && REFUSED_SEARCH.test(error.message)
            ? "unsupported"
            : "unknown",
        ),
      ),
      defaultIfEmpty<SearchSupport, SearchSupport>("unknown"),
    );
}

export function createLoader(user: User): Observable<OtherRelayListsState> {
  const discovery$ = discoverLists(user.pubkey, KINDS).pipe(share());
  const checks$ = checkRelays(
    discovery$.pipe(
      map((discovery) =>
        CHECKED_KINDS.flatMap((kind) => listedRelays(discovery, kind)),
      ),
    ),
  );
  const search$ = discovery$.pipe(
    mergeMap((discovery) => listedRelays(discovery, SEARCH_LIST_KIND)),
    filter((url) => relayPolicy(url) === "allowed"),
    distinct(),
    mergeMap((url) =>
      probeSearch(url).pipe(map((support) => ({ [url]: support }))),
    ),
    scan(
      (all, one) => ({ ...all, ...one }),
      {} as Record<string, SearchSupport>,
    ),
    startWith({} as Record<string, SearchSupport>),
  );
  return combineLatest({
    discovery: discovery$,
    checks: checks$,
    search: search$,
  }).pipe(shareReplay(1));
}
