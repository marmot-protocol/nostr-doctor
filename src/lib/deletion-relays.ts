import {
  relaySet,
  type EventTemplate,
  type NostrEvent,
} from "applesauce-core/helpers";
import { isMarmotRelayUrl } from "../pages/reports/marmot-diagnostics.ts";
import { rememberAccepted } from "./accepted-events.ts";
import { DEFAULT_RELAYS, LOOKUP_RELAYS, pool } from "./relay.ts";
import {
  GENERAL_LIST_KIND,
  INBOX_LIST_KIND,
  relayEntries,
  REPLACEMENT_RELAYS,
} from "./relays/lists.ts";
import { relayPolicy } from "./relays/policy.ts";

/** NIP-10 event-reference relay hints route deletion requests to observed copies. */
export function deletionRelayHints(event: EventTemplate): string[] {
  if (event.kind !== 5) return [];
  return relaySet(
    event.tags.flatMap((tag) =>
      tag[0] === "e" &&
      /^[0-9a-f]{64}$/.test(tag[1] ?? "") &&
      isMarmotRelayUrl(tag[2] ?? "")
        ? [tag[2]]
        : [],
    ),
  );
}

/** What a deletion request names: event ids, then the slots of addresses. */
export function deletedItems(event: NostrEvent): string[] {
  if (event.kind !== 5) return [];
  const named = (name: string) =>
    event.tags.filter((tag) => tag[0] === name && tag[1]).map((tag) => tag[1]);
  return [
    ...named("e"),
    ...named("a").map((address) => address.split(":").slice(2).join(":")),
  ].filter(Boolean);
}

/** Retired and unsafe relays are never contacted, even while still listed. */
const usable = (urls: string[]) =>
  urls.filter((url) => relayPolicy(url) === "allowed");

/** Relay lists also go wherever other people's apps look them up. */
function relayListTargets(event: EventTemplate): string[] {
  if (event.kind !== GENERAL_LIST_KIND && event.kind !== INBOX_LIST_KIND)
    return [];
  const own =
    event.kind === GENERAL_LIST_KIND
      ? relayEntries(event.kind, event.tags)
          .filter((entry) => entry.write)
          .map((entry) => entry.url)
      : [];
  return [...LOOKUP_RELAYS, ...REPLACEMENT_RELAYS, ...usable(own)];
}

export async function publishReportEvent(
  event: NostrEvent,
  outboxes: string[] = [],
) {
  const required = deletionRelayHints(event);
  const responses = await pool.publish(
    relaySet(
      usable(outboxes),
      DEFAULT_RELAYS,
      relayListTargets(event),
      required,
    ),
    event,
  );
  const accepted = relaySet(
    responses
      .filter((response) => response.ok)
      .map((response) => response.from),
  );
  rememberAccepted(accepted, event);
  const missing = required.filter((relay) => !accepted.includes(relay));
  if (missing.length)
    throw new Error(
      `Deletion request was not acknowledged by: ${missing.join(", ")}. Retry to reach those relays.`,
    );
  // Marmot apps read invite packages from the account's own write relays, so a
  // removal that only other relays accepted has not reached anyone.
  const own = event.kind === 5 && !required.length ? usable(outboxes) : [];
  if (own.length && !relaySet(own).some((relay) => accepted.includes(relay)))
    throw new Error(
      "None of this account's own relays accepted the removal. Try again.",
    );
  if (accepted.length === 0)
    throw new Error("No relay accepted the change. Try again.");
}
