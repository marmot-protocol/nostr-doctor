import { useCallback, useState } from "react";
import type { User } from "applesauce-common/casts";
import type { NostrEvent } from "applesauce-core/helpers";
import { lastValueFrom } from "rxjs";
import {
  discoverLists,
  isListMissing,
  type ListDiscovery,
} from "../../../lib/relays/lists.ts";
import {
  proposalTemplate,
  type ListProposal,
} from "../../../lib/relays/repair.ts";
import { eventStore } from "../../../lib/store.ts";
import type { SectionProps } from "../accordion-types.ts";

/**
 * True when relays hold a list this edit was not based on. Older copies are
 * expected: relays keep stale ones, and our own update takes time to spread.
 */
export function changedElsewhere(
  latest: NostrEvent | undefined,
  seen: NostrEvent | undefined,
  own: NostrEvent[],
): boolean {
  if (!latest || latest.id === seen?.id) return false;
  if (own.some((event) => event.id === latest.id)) return false;
  return !seen || latest.created_at >= seen.created_at;
}

/** Saves list edits and keeps showing the saved list instead of the old one. */
export function useListEdits(
  subject: User,
  publish: SectionProps["publish"],
  discovery: ListDiscovery | undefined,
) {
  const [own, setOwn] = useState<NostrEvent[]>([]);

  const current = useCallback(
    (kind: number): NostrEvent | null =>
      own.filter((event) => event.kind === kind).at(-1) ??
      discovery?.events[kind] ??
      null,
    [own, discovery],
  );

  /** Replacing a list erases the old one, so check for a newer copy first. */
  async function save(proposal: ListProposal) {
    const { kind, base } = proposal;
    const latest = await lastValueFrom(discoverLists(subject.pubkey, [kind]));
    if (latest.answered === 0)
      throw new Error("No relays answered. Check your connection and retry.");
    if (changedElsewhere(latest.events[kind], discovery?.events[kind], own))
      throw new Error(
        "This list changed since the check. Run the check again to see the latest.",
      );
    if (!base && !latest.events[kind] && !isListMissing(latest, kind))
      throw new Error(
        "Couldn't tell if you already have a list. Try again later.",
      );
    await publish(proposalTemplate(proposal, Math.floor(Date.now() / 1000)));
    const saved = eventStore.getReplaceable(kind, subject.pubkey);
    if (saved) setOwn((events) => [...events, saved]);
  }

  return { current, save, edited: own.length > 0 };
}
