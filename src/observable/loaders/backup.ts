import {
  getOutboxes,
  relaySet,
  type NostrEvent,
} from "applesauce-core/helpers";
import { concat, defer, forkJoin, of, type Observable } from "rxjs";
import { last, map, scan } from "rxjs/operators";
import { BACKUP_KINDS, buildBackup, type Backup } from "../../lib/backup.ts";
import {
  isGenuine,
  newestCopies,
  type RelayCopies,
} from "../../lib/relay-copies.ts";
import { DEFAULT_RELAYS, LOOKUP_RELAYS } from "../../lib/relay.ts";
import { eventStore } from "../../lib/store.ts";
import { loadRelayCopies } from "./relay-copies.ts";

const KINDS = [...BACKUP_KINDS.keys()];

/** Own relays asked per round, so a very long list does not open them all. */
const MAX_OUTBOXES = 30;

/**
 * Collects the newest signed copy of every backup kind from the relays an
 * account writes to, the lookup relays and what is already loaded.
 *
 * Emits once. Takes at most two relay timeouts: the first round may reveal a
 * newer relay list, and the second asks the listed relays that are left. Any
 * beyond that count as failed.
 */
export function loadBackup(pubkey: string): Observable<Backup> {
  const stored = () => {
    const events = eventStore.getTimeline({ kinds: KINDS, authors: [pubkey] });
    return [...events].filter((event) => isGenuine(event, pubkey, KINDS));
  };
  const outboxes = (copies: Iterable<RelayCopies>) => {
    const list: NostrEvent | undefined = newestCopies(copies, stored()).get(
      10002,
    );
    return list ? relaySet(getOutboxes(list)) : [];
  };
  const askRelays = (urls: string[]) =>
    urls.length === 0
      ? of(new Map<string, RelayCopies>())
      : forkJoin(
          urls.map((url) =>
            loadRelayCopies(url, pubkey, KINDS).pipe(
              last(),
              map((copies) => [url, copies] as const),
            ),
          ),
        ).pipe(map((entries) => new Map(entries)));

  return defer(() => {
    const asked = new Map<string, RelayCopies>();
    const unasked = () =>
      outboxes(asked.values()).filter((url) => !asked.has(url));
    const first = relaySet(
      outboxes([]).slice(0, MAX_OUTBOXES),
      LOOKUP_RELAYS,
      DEFAULT_RELAYS,
    );
    return concat(
      askRelays(first),
      defer(() => askRelays(unasked().slice(0, MAX_OUTBOXES))),
    ).pipe(
      scan((all, round) => {
        for (const [url, copies] of round) all.set(url, copies);
        return all;
      }, asked),
      last(),
      map((relays) => buildBackup(pubkey, relays, stored(), unasked().length)),
    );
  });
}
