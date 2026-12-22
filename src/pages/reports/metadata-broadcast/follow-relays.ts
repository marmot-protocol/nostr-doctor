import type { User } from "applesauce-common/casts";
import { relaySet } from "applesauce-core/helpers";
import { defined } from "applesauce-core/observable";
import { defer, of, type Observable } from "rxjs";
import { map, startWith, tap } from "rxjs/operators";
import type { RelayCopies } from "../../../lib/relay-copies.ts";
import { LOOKUP_RELAYS } from "../../../lib/relay.ts";
import { loadRelayCopies } from "../../../observable/loaders/relay-copies.ts";
import { combineLatestByValue } from "../../../observable/operator/combine-latest-by-value.ts";
import { METADATA_KINDS, type MetadataBroadcastState } from "./loader.ts";

export type FollowedState = MetadataBroadcastState & {
  /**
   * Everything learned so far, including from relays that have since left the
   * list. One of those may be the only relay holding the newest version.
   */
  known: ReadonlyMap<string, RelayCopies>;
};

/**
 * Keeps the finished check in step with the account's relay list, which other
 * sections can change after the loader has read it.
 *
 * Relays that join the list are checked once, relays that leave it are dropped,
 * and relays that were already checked are not asked again. Starts with the
 * loader's result and never completes, so the page subscribes to it instead of
 * the section loader, which is cut off by a timeout.
 */
export function followRelays(
  user: Pick<User, "pubkey" | "outboxes$">,
  checked: MetadataBroadcastState,
): Observable<FollowedState> {
  return defer(() => {
    const known = new Map(checked.relays);
    let { hasOutboxes } = checked;

    return user.outboxes$.pipe(
      defined(),
      tap((outboxes) => {
        hasOutboxes = outboxes.length > 0;
      }),
      map((outboxes) => relaySet(outboxes, LOOKUP_RELAYS)),
      combineLatestByValue((url) => {
        const relay = known.get(url);
        return relay && relay.status !== "checking"
          ? of(relay)
          : loadRelayCopies(url, user.pubkey, METADATA_KINDS);
      }),
      map((relays) => {
        for (const [url, relay] of relays) known.set(url, relay);
        return { relays, hasOutboxes, known: new Map(known) };
      }),
      startWith({ ...checked, known: checked.relays }),
    );
  });
}
