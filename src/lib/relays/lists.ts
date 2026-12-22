// ---------------------------------------------------------------------------
// Relay list events: reading entries and finding the newest signed copy.
// ---------------------------------------------------------------------------

import type { NostrEvent } from "applesauce-core/helpers";
import {
  combineLatest,
  distinctUntilChanged,
  endWith,
  ignoreElements,
  map,
  merge,
  Observable,
  of,
  shareReplay,
  switchMap,
} from "rxjs";
import { requestRelayEvents } from "../../pages/reports/marmot-loaders.ts";
import type { RelayFetch } from "../../pages/reports/marmot-diagnostics.ts";
import { DEFAULT_RELAYS, LOOKUP_RELAYS } from "../relay.ts";
import { canonicalRelay, relayPolicy } from "./policy.ts";

export const INBOX_LIST_KIND = 10050;
export const GENERAL_LIST_KIND = 10002;
export const BLOCKED_LIST_KIND = 10006;
export const SEARCH_LIST_KIND = 10007;
export const FAVORITE_LIST_KIND = 10012;

/** Relays Marmot clients add when a list needs a working one. */
export const REPLACEMENT_RELAYS = [
  "wss://relay.eu.whitenoise.chat",
  "wss://relay.us.whitenoise.chat",
];

export type RelayEntry = {
  /** Canonical URL. */
  url: string;
  /** Always false in an inbox list. */
  read: boolean;
  write: boolean;
};

/** The relay a tag declares, or null for any tag this list does not define. */
export function parseRelayTag(kind: number, tag: string[]): RelayEntry | null {
  const url = tag[1]?.trim();
  if (!url) return null;
  if (kind !== GENERAL_LIST_KIND)
    return tag[0] === "relay"
      ? { url: canonicalRelay(url), read: false, write: false }
      : null;
  if (tag[0] !== "r") return null;
  const marker = tag[2]?.toLowerCase();
  if (marker && marker !== "read" && marker !== "write") return null;
  return {
    url: canonicalRelay(url),
    read: marker !== "write",
    write: marker !== "read",
  };
}

/** Each relay once, in list order, with the roles of all its tags combined. */
export function relayEntries(kind: number, tags: string[][]): RelayEntry[] {
  const entries = new Map<string, RelayEntry>();
  for (const tag of tags) {
    const entry = parseRelayTag(kind, tag);
    if (!entry) continue;
    const known = entries.get(entry.url);
    entries.set(entry.url, {
      url: entry.url,
      read: entry.read || (known?.read ?? false),
      write: entry.write || (known?.write ?? false),
    });
  }
  return [...entries.values()];
}

export type ListDiscovery = {
  /** Newest valid event per kind. */
  events: Partial<Record<number, NostrEvent>>;
  /** Relays that answered the request in full. */
  answered: number;
  /** True once every relay has answered, failed or timed out. */
  settled: boolean;
};

export const EMPTY_DISCOVERY: ListDiscovery = {
  events: {},
  answered: 0,
  settled: false,
};

/** Fewer answers than this say nothing about whether a list exists. */
const MIN_ANSWERS_FOR_ABSENCE = 3;

export function isListMissing(discovery: ListDiscovery, kind: number): boolean {
  return (
    discovery.settled &&
    !discovery.events[kind] &&
    discovery.answered >= MIN_ANSWERS_FOR_ABSENCE
  );
}

function newestByKind(fetches: RelayFetch[]): ListDiscovery["events"] {
  const events: ListDiscovery["events"] = {};
  for (const event of fetches.flatMap((fetch) => fetch.events)) {
    const known = events[event.kind];
    if (
      !known ||
      event.created_at > known.created_at ||
      (event.created_at === known.created_at && event.id < known.id)
    )
      events[event.kind] = event;
  }
  return events;
}

function requestAll(relays: string[], pubkey: string, kinds: number[]) {
  return relays.length === 0
    ? of<RelayFetch[]>([])
    : combineLatest(
        relays.map((relay) =>
          requestRelayEvents(relay, { kinds, authors: [pubkey] }),
        ),
      );
}

/**
 * Ask the index, default and replacement relays for the account's lists, then
 * the account's own write relays once a general list names them.
 */
export function discoverLists(
  pubkey: string,
  kinds: number[],
  hints: string[] = [],
): Observable<ListDiscovery> {
  const usable = (urls: string[]) => [
    ...new Set(
      urls.filter((url) => relayPolicy(url) === "allowed").map(canonicalRelay),
    ),
  ];
  const wanted = [...new Set([...kinds, GENERAL_LIST_KIND])];
  const known = usable([
    ...LOOKUP_RELAYS,
    ...DEFAULT_RELAYS,
    ...REPLACEMENT_RELAYS,
    ...hints,
  ]);
  const first$ = requestAll(known, pubkey, wanted).pipe(shareReplay(1));
  const own$ = first$.pipe(
    map((fetches) => {
      const general = newestByKind(fetches)[GENERAL_LIST_KIND];
      return usable(
        relayEntries(GENERAL_LIST_KIND, general?.tags ?? [])
          .filter((entry) => entry.write)
          .map((entry) => entry.url),
      ).filter((url) => !known.includes(url));
    }),
    distinctUntilChanged((a, b) => a.join() === b.join()),
    switchMap((relays) => requestAll(relays, pubkey, wanted)),
  );
  const progress$ = combineLatest([first$, own$]).pipe(
    map(([first, own]): ListDiscovery => {
      const fetches = [...first, ...own];
      return {
        events: newestByKind(fetches),
        answered: fetches.filter((fetch) => fetch.complete && !fetch.error)
          .length,
        settled: false,
      };
    }),
    shareReplay(1),
  );
  return merge(
    progress$,
    progress$.pipe(
      ignoreElements(),
      endWith(null),
      switchMap(() => progress$),
      map((discovery) => ({ ...discovery, settled: true })),
    ),
  );
}
