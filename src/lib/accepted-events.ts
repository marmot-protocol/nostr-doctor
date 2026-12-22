import type { NostrEvent } from "applesauce-core/helpers";
import { BehaviorSubject } from "rxjs";
import { mergeResults, type SendResult } from "./relay-copies.ts";

/** Events relays confirmed this visit, by relay URL. */
export const acceptedEvents$ = new BehaviorSubject<
  ReadonlyMap<string, readonly SendResult[]>
>(new Map());

export function rememberAccepted(urls: readonly string[], event: NostrEvent) {
  const next = new Map(acceptedEvents$.value);
  for (const url of urls) {
    // Another account may have been checked earlier in this visit.
    const own = next.get(url)?.filter((r) => r.event.pubkey === event.pubkey);
    next.set(url, mergeResults(own, [{ event, outcome: "accepted" }]));
  }
  acceptedEvents$.next(next);
}
