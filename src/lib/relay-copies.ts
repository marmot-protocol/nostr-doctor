// ---------------------------------------------------------------------------
// Comparing the copies of an account's replaceable events held by relays
//
// Relays are untrusted: an event only counts once its author, kind and
// signature have been checked, and a copy dated in the future never becomes
// the version other relays are compared with.
// ---------------------------------------------------------------------------

import type { NostrEvent } from "applesauce-core/helpers";
import { verifySignedEvent } from "./marmot/verify-signed-event.ts";

/** Allowed clock difference before a copy is treated as dated in the future. */
export const MAX_CLOCK_SKEW_SECONDS = 15 * 60;

export type RelayCopies = {
  /**
   * `checked` means the relay finished answering. `failed` means it errored or
   * timed out, so a kind that is not in `copies` is unknown, not missing.
   */
  status: "checking" | "checked" | "failed";
  /** Newest plausible copy per kind. */
  copies: ReadonlyMap<number, NostrEvent>;
  /** Copies dated in the future, per kind. */
  future: ReadonlyMap<number, NostrEvent>;
};

export type CopyState =
  "current" | "older" | "missing" | "unchecked" | "future" | "checking";

export const NO_COPIES: RelayCopies = {
  status: "checking",
  copies: new Map(),
  future: new Map(),
};

/** NIP-01: the latest `created_at` wins, and the lowest id breaks a tie. */
export function isNewer(a: NostrEvent, b: NostrEvent | undefined): boolean {
  if (!b) return true;
  if (a.created_at !== b.created_at) return a.created_at > b.created_at;
  return a.id < b.id;
}

export function isFutureDated(
  event: NostrEvent,
  now = Math.floor(Date.now() / 1000),
): boolean {
  return event.created_at > now + MAX_CLOCK_SKEW_SECONDS;
}

/** True for a correctly signed event of one of `kinds` by `pubkey`. */
export function isGenuine(
  event: NostrEvent,
  pubkey: string,
  kinds: readonly number[],
): boolean {
  try {
    return (
      event.pubkey === pubkey &&
      kinds.includes(event.kind) &&
      verifySignedEvent(event)
    );
  } catch {
    return false;
  }
}

/** Drops anything a relay added beside the signed fields. */
export function signedFields(event: NostrEvent): NostrEvent {
  const { id, pubkey, created_at, kind, tags, content, sig } = event;
  return { id, pubkey, created_at, kind, tags, content, sig };
}

/** Records one genuine event a relay returned. */
export function addCopy(state: RelayCopies, event: NostrEvent): RelayCopies {
  const field = isFutureDated(event) ? "future" : "copies";
  if (!isNewer(event, state[field].get(event.kind))) return state;
  return { ...state, [field]: new Map(state[field]).set(event.kind, event) };
}

/** Newest copy of each kind across relays and any other genuine events. */
export function newestCopies(
  relays: Iterable<RelayCopies>,
  others: Iterable<NostrEvent> = [],
): Map<number, NostrEvent> {
  const newest = new Map<number, NostrEvent>();
  const consider = (event: NostrEvent) => {
    if (isNewer(event, newest.get(event.kind))) newest.set(event.kind, event);
  };
  for (const { copies } of relays) for (const e of copies.values()) consider(e);
  for (const event of others) if (!isFutureDated(event)) consider(event);
  return newest;
}

export function copyState(relay: RelayCopies, newest: NostrEvent): CopyState {
  // The relay would refuse an update until this date has passed.
  if (relay.future.has(newest.kind)) return "future";
  const copy = relay.copies.get(newest.kind);
  if (copy) return copy.id === newest.id ? "current" : "older";
  if (relay.status === "checking") return "checking";
  return relay.status === "checked" ? "missing" : "unchecked";
}

export type RelayUpdate = { url: string; events: NostrEvent[] };

/** The newest events each relay needs. Relays that need nothing are left out. */
export function planUpdates(
  relays: ReadonlyMap<string, RelayCopies>,
  newest: ReadonlyMap<number, NostrEvent>,
): RelayUpdate[] {
  return [...relays].flatMap(([url, relay]) => {
    const events = [...newest.values()].filter((event) =>
      ["older", "missing"].includes(copyState(relay, event)),
    );
    return events.length > 0 ? [{ url, events }] : [];
  });
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

/** `silent` covers no reply, a lost connection, a timeout and passing trouble. */
export type SendOutcome = "accepted" | "refused" | "silent";
export type SendResult = { event: NostrEvent; outcome: SendOutcome };
export type RelayOutcome = "accepted" | "partial" | "refused" | "silent";

/** Sends every planned event and reports each relay once all its replies are in. */
export async function sendUpdates(
  plan: readonly RelayUpdate[],
  send: (url: string, event: NostrEvent) => Promise<SendOutcome>,
  onRelay: (url: string, results: SendResult[]) => void,
): Promise<void> {
  await Promise.all(
    plan.map(async ({ url, events }) => {
      const results = await Promise.all(
        events.map(async (event) => ({
          event,
          outcome: await send(url, event).catch(() => "silent" as const),
        })),
      );
      onRelay(url, results);
    }),
  );
}

export function relayOutcome(results: readonly SendResult[]): RelayOutcome {
  const has = (outcome: SendOutcome) =>
    results.some((result) => result.outcome === outcome);
  if (has("accepted"))
    return has("refused") || has("silent") ? "partial" : "accepted";
  return has("refused") ? "refused" : "silent";
}

/** The latest answer per event, keeping answers from earlier attempts. */
export function mergeResults(
  earlier: readonly SendResult[] | undefined,
  latest: readonly SendResult[],
): SendResult[] {
  const ids = new Set(latest.map(({ event }) => event.id));
  return [
    ...(earlier ?? []).filter(({ event }) => !ids.has(event.id)),
    ...latest,
  ];
}

/** Leaves out what a relay already declined, because it would decline again. */
export function withoutRefused(
  plan: readonly RelayUpdate[],
  results: ReadonlyMap<string, readonly SendResult[]>,
): RelayUpdate[] {
  return plan.flatMap(({ url, events }) => {
    const refused = new Set(
      (results.get(url) ?? [])
        .filter(({ outcome }) => outcome === "refused")
        .map(({ event }) => event.id),
    );
    const remaining = events.filter(({ id }) => !refused.has(id));
    return remaining.length > 0 ? [{ url, events: remaining }] : [];
  });
}

/** Adds the events a relay confirmed to what we know it holds. */
export function withAccepted(
  relays: ReadonlyMap<string, RelayCopies>,
  results: ReadonlyMap<string, readonly SendResult[]>,
): Map<string, RelayCopies> {
  return new Map(
    [...relays].map(([url, relay]) => [
      url,
      (results.get(url) ?? [])
        .filter(({ outcome }) => outcome === "accepted")
        .reduce((state, { event }) => addCopy(state, event), relay),
    ]),
  );
}
