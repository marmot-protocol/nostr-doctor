// ---------------------------------------------------------------------------
// Relay Lists: the two lists Marmot clients depend on. Kind 10050 is where
// chat invitations arrive; kind 10002 is where other apps look for the account.
// ---------------------------------------------------------------------------

import type { User } from "applesauce-common/casts";
import {
  combineLatest,
  distinct,
  filter,
  map,
  mergeMap,
  scan,
  share,
  shareReplay,
  startWith,
  type Observable,
} from "rxjs";
import { checkRelays, type RelayChecks } from "../../../lib/relays/health.ts";
import {
  discoverLists,
  GENERAL_LIST_KIND,
  INBOX_LIST_KIND,
  relayEntries,
  REPLACEMENT_RELAYS,
  type ListDiscovery,
} from "../../../lib/relays/lists.ts";
import { relayPolicy } from "../../../lib/relays/policy.ts";
import { probeRelayAuth } from "../../../observable/loaders/probe-relay-auth.ts";

export type RelayListsState = {
  discovery: ListDiscovery;
  /** Every listed relay, plus the ones offered as replacements. */
  checks: RelayChecks;
  /** Inbox relays that show anyone who the account receives messages. */
  openInboxes: string[];
};

export const RELAY_LIST_KINDS = [INBOX_LIST_KIND, GENERAL_LIST_KIND];

export function listedRelays(discovery: ListDiscovery, kind: number): string[] {
  return relayEntries(kind, discovery.events[kind]?.tags ?? []).map(
    (entry) => entry.url,
  );
}

export function createLoader(user: User): Observable<RelayListsState> {
  const discovery$ = discoverLists(user.pubkey, RELAY_LIST_KINDS).pipe(share());
  const checks$ = checkRelays(
    discovery$.pipe(
      map((discovery) => [
        ...RELAY_LIST_KINDS.flatMap((kind) => listedRelays(discovery, kind)),
        ...REPLACEMENT_RELAYS,
      ]),
    ),
  );
  const openInboxes$ = discovery$.pipe(
    mergeMap((discovery) => listedRelays(discovery, INBOX_LIST_KIND)),
    filter((url) => relayPolicy(url) === "allowed"),
    distinct(),
    mergeMap((url) =>
      probeRelayAuth(url, user.pubkey).pipe(
        filter((status) => status === "unprotected"),
        map(() => url),
      ),
    ),
    scan((urls: string[], url) => [...urls, url], []),
    startWith([] as string[]),
  );
  return combineLatest({
    discovery: discovery$,
    checks: checks$,
    openInboxes: openInboxes$,
  }).pipe(shareReplay(1));
}
