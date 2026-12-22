// ---------------------------------------------------------------------------
// Relay list events: reading entries and finding the newest signed copy.
// ---------------------------------------------------------------------------

import type { NostrEvent } from "applesauce-core/helpers";
import { defer, endWith, expand, map, merge, tap, type Observable } from "rxjs";
import { requestRelayEvents } from "../../pages/reports/marmot-loaders.ts";
import type { RelayFetch } from "../../pages/reports/marmot-diagnostics.ts";
import { DEFAULT_RELAYS, LOOKUP_RELAYS } from "../relay.ts";
import type { RelayChecks } from "./health.ts";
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
  /** The account's own write relays, where its newest lists should be. */
  own: string[];
  /** Those of them that did not answer, so a newer list may be there. */
  unanswered: string[];
  /** True once every relay has answered, failed or timed out. */
  settled: boolean;
};

export const EMPTY_DISCOVERY: ListDiscovery = {
  events: {},
  answered: 0,
  own: [],
  unanswered: [],
  settled: false,
};

/** Fewer answers than this say nothing about whether a list exists. */
const MIN_ANSWERS_FOR_ABSENCE = 3;

/**
 * Whether the account really has no such list. When none of its own write
 * relays answered, the list may still be there, unless those relays are gone.
 */
export function isListMissing(
  discovery: ListDiscovery,
  kind: number,
  checks: RelayChecks = {},
): boolean {
  const { own, unanswered } = discovery;
  return (
    discovery.settled &&
    !discovery.events[kind] &&
    discovery.answered >= MIN_ANSWERS_FOR_ABSENCE &&
    (own.length === 0 ||
      unanswered.length < own.length ||
      unanswered.every((url) => checks[url]?.state === "offline"))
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

const usableRelays = (urls: string[]) => [
  ...new Set(
    urls.filter((url) => relayPolicy(url) === "allowed").map(canonicalRelay),
  ),
];

function writeRelays(general: NostrEvent | undefined): string[] {
  return usableRelays(
    relayEntries(GENERAL_LIST_KIND, general?.tags ?? [])
      .filter((entry) => entry.write)
      .map((entry) => entry.url),
  );
}

/**
 * Ask the index, default and replacement relays for the account's lists, then
 * the account's own write relays as general lists name them. `knownOwn` are
 * write relays found earlier; they count even if the general list is gone.
 */
export function discoverLists(
  pubkey: string,
  kinds: number[],
  knownOwn: string[] = [],
): Observable<ListDiscovery> {
  const wanted = [...new Set([...kinds, GENERAL_LIST_KIND])];
  const known = usableRelays([
    ...LOOKUP_RELAYS,
    ...DEFAULT_RELAYS,
    ...REPLACEMENT_RELAYS,
    ...knownOwn,
  ]);
  return defer(() => {
    const asked = new Set(known);
    const fetches = new Map<string, RelayFetch>();
    const newest = () => newestByKind([...fetches.values()]);
    // Recorded here because expand passes a value on before projecting it.
    const request = (relay: string) =>
      requestRelayEvents(relay, { kinds: wanted, authors: [pubkey] }).pipe(
        tap((fetch) => fetches.set(relay, fetch)),
      );
    return merge(...known.map(request)).pipe(
      expand(() => {
        const found = writeRelays(newest()[GENERAL_LIST_KIND]).filter(
          (url) => !asked.has(url),
        );
        found.forEach((url) => asked.add(url));
        return merge(...found.map(request));
      }),
      endWith(null),
      map((update): ListDiscovery => {
        const events = newest();
        const answered = [...fetches].flatMap(([relay, fetch]) =>
          fetch.complete && !fetch.error ? [relay] : [],
        );
        const own = [
          ...new Set([
            ...usableRelays(knownOwn),
            ...writeRelays(events[GENERAL_LIST_KIND]),
          ]),
        ];
        return {
          events,
          answered: answered.length,
          own,
          unanswered: own.filter((url) => !answered.includes(url)),
          settled: update === null,
        };
      }),
    );
  });
}
