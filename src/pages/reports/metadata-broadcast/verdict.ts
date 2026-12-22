import type { NostrEvent } from "applesauce-core/helpers";
import {
  copyState,
  planUpdates,
  relayOutcome,
  type CopyState,
  type RelayCopies,
  type RelayOutcome,
  type RelayUpdate,
  type SendResult,
} from "../../../lib/relay-copies.ts";
import type { SectionOutcome } from "../accordion-types.ts";

export type CopiesVerdict = {
  /**
   * - `needs-update`: at least one relay has an older or missing copy
   * - `future`: nothing to send, but some copies are dated in the future
   * - `partial`: every relay that answered is up to date, others are unknown
   * - `unreachable`: no relay answered
   * - `none`: relays answered but hold nothing to compare
   */
  status:
    "needs-update" | "future" | "partial" | "current" | "unreachable" | "none";
  /** What to send where. Empty unless the status is `needs-update`. */
  plan: RelayUpdate[];
  /** Relays whose every copy is the newest one. */
  current: number;
  /** Relays with at least one kind that could not be checked. */
  unchecked: number;
  hasFuture: boolean;
};

/** A relay the loader never heard from in time counts as failed. */
export function settleRelays(
  relays: ReadonlyMap<string, RelayCopies>,
): Map<string, RelayCopies> {
  return new Map(
    [...relays].map(([url, relay]) => [
      url,
      relay.status === "checking" ? { ...relay, status: "failed" } : relay,
    ]),
  );
}

/** What one relay holds for each kind that exists anywhere. */
export function relayStates(
  relay: RelayCopies,
  newest: ReadonlyMap<number, NostrEvent>,
): Map<number, CopyState> {
  const states = new Map<number, CopyState>();
  for (const [kind, event] of newest) states.set(kind, copyState(relay, event));
  for (const kind of relay.future.keys()) states.set(kind, "future");
  return states;
}

export function judgeCopies(
  relays: ReadonlyMap<string, RelayCopies>,
  newest: ReadonlyMap<number, NostrEvent>,
): CopiesVerdict {
  const states = [...relays.values()].map((relay) => [
    ...relayStates(relay, newest).values(),
  ]);
  const plan = planUpdates(relays, newest);
  const current = states.filter(
    (relay) => relay.length > 0 && relay.every((state) => state === "current"),
  ).length;
  const failed = [...relays.values()].filter(
    (relay) => relay.status === "failed",
  ).length;
  const unchecked = states.filter((relay) =>
    relay.includes("unchecked"),
  ).length;
  const hasFuture = states.some((relay) => relay.includes("future"));

  function status(): CopiesVerdict["status"] {
    if (plan.length > 0) return "needs-update";
    if (hasFuture) return "future";
    if (states.some((relay) => relay.includes("current")))
      return unchecked > 0 ? "partial" : "current";
    return failed === relays.size || newest.size > 0 ? "unreachable" : "none";
  }
  return { status: status(), plan, current, unchecked, hasFuture };
}

/** The outcome when the user leaves the section without sending anything. */
export function copiesOutcome(
  verdict: CopiesVerdict,
  hasOutboxes: boolean,
): SectionOutcome {
  const { current, unchecked, plan } = verdict;
  switch (verdict.status) {
    case "needs-update":
      return {
        status: "skipped",
        summary: `${plan.length} relay${plan.length === 1 ? "" : "s"} not updated`,
      };
    case "future":
      return { status: "warning", summary: "Some future-dated copies" };
    case "partial":
      return {
        status: "warning",
        summary: `${current} up to date, ${unchecked} couldn't be checked`,
      };
    case "current":
      // Without a relay list, the relays that matter most were not checked.
      return {
        status: hasOutboxes ? "clean" : "warning",
        summary: `${current} relay${current === 1 ? "" : "s"} up to date`,
      };
    case "unreachable":
      return { status: "warning", summary: "Could not check relays" };
    case "none":
      return { status: "notfound", summary: "Nothing found to compare" };
  }
}

/** Answers from relays still on the list about versions that are still newest. */
export function currentResults(
  results: ReadonlyMap<string, readonly SendResult[]>,
  relays: ReadonlyMap<string, RelayCopies>,
  newest: ReadonlyMap<number, NostrEvent>,
): Map<string, SendResult[]> {
  return new Map(
    [...results]
      .filter(([url]) => relays.has(url))
      .map(
        ([url, answers]) =>
          [
            url,
            answers.filter(
              ({ event }) => newest.get(event.kind)?.id === event.id,
            ),
          ] as const,
      )
      .filter(([, answers]) => answers.length > 0),
  );
}

/** Relays by how they answered the last events sent to them. */
export function countOutcomes(
  results: ReadonlyMap<string, readonly SendResult[]>,
): Record<RelayOutcome | "total", number> {
  const counts = { accepted: 0, partial: 0, refused: 0, silent: 0, total: 0 };
  for (const relay of results.values()) {
    counts[relayOutcome(relay)] += 1;
    counts.total += 1;
  }
  return counts;
}

/** Only relays that confirmed every event count as updated. */
export function sendOutcome(
  results: ReadonlyMap<string, readonly SendResult[]>,
  { unchecked, hasFuture }: Pick<CopiesVerdict, "unchecked" | "hasFuture">,
  hasOutboxes: boolean,
): SectionOutcome {
  const { accepted: ok, partial, total } = countOutcomes(results);
  if (ok === total) {
    const updated = `${total} relay${total === 1 ? "" : "s"} updated`;
    if (unchecked > 0)
      return {
        status: "warning",
        summary: `${updated}, ${unchecked} couldn't be checked`,
      };
    if (hasFuture)
      return {
        status: "warning",
        summary: `${updated}, some future-dated copies`,
      };
    // Without a relay list, the relays that matter most were not checked.
    return { status: hasOutboxes ? "fixed" : "warning", summary: updated };
  }
  if (ok + partial > 0)
    return { status: "warning", summary: `${ok} of ${total} relays updated` };
  return { status: "error", summary: "No relays updated" };
}

/**
 * True when every planned event was already sent to its relay, so sending again
 * is only a retry. False once a relay joins the list or a newer version exists.
 */
export function isRetry(
  plan: readonly RelayUpdate[],
  results: ReadonlyMap<string, readonly SendResult[]>,
): boolean {
  return plan.every(({ url, events }) => {
    const sent = new Set(results.get(url)?.map(({ event }) => event.id));
    return events.every(({ id }) => sent.has(id));
  });
}

/**
 * The outcome to report without the user doing anything, or null to leave the
 * last one in place.
 *
 * @param results - Answers to the last send, once nothing new is left to send
 * @param settled - Whether the last outcome said that nothing is left to do
 */
export function followUpOutcome(
  verdict: CopiesVerdict,
  hasOutboxes: boolean,
  results: ReadonlyMap<string, readonly SendResult[]> | null,
  settled: boolean,
): SectionOutcome | null {
  if (results) return sendOutcome(results, verdict, hasOutboxes);
  if (verdict.status === "needs-update")
    return settled
      ? {
          status: "warning",
          summary:
            "Something changed since the check, so relays may need an update",
        }
      : null;
  return settled || (verdict.status === "current" && hasOutboxes)
    ? copiesOutcome(verdict, hasOutboxes)
    : null;
}
