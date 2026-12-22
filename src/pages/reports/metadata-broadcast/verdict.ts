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
        summary: `${current} up to date, ${unchecked} not checked`,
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
): SectionOutcome {
  const { accepted: ok, partial, total } = countOutcomes(results);
  if (ok === total)
    return {
      status: "fixed",
      summary: `${total} relay${total === 1 ? "" : "s"} updated`,
    };
  if (ok + partial > 0)
    return { status: "warning", summary: `${ok} of ${total} relays updated` };
  return { status: "error", summary: "No relays updated" };
}
