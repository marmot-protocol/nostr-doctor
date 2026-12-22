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

/** Keeps a very long relay list from opening a connection for every entry. */
const MAX_OUTBOXES = 30;

/**
 * Collects the newest signed copy of every backup kind from the relays an
 * account writes to, the lookup relays and what is already loaded.
 *
 * Emits once. Takes at most two relay timeouts: the first round may reveal a
 * newer relay list, and the second asks the relays that only it mentions.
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
    return list ? relaySet(getOutboxes(list)).slice(0, MAX_OUTBOXES) : [];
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
    const first = relaySet(outboxes([]), LOOKUP_RELAYS, DEFAULT_RELAYS);
    return concat(
      askRelays(first),
      defer(() =>
        askRelays(outboxes(asked.values()).filter((url) => !asked.has(url))),
      ),
    ).pipe(
      scan((all, round) => {
        for (const [url, copies] of round) all.set(url, copies);
        return all;
      }, asked),
      last(),
      map((relays) => buildBackup(pubkey, relays, stored())),
    );
  });
}
