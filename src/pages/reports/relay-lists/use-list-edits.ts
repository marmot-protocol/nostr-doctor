import { useCallback, useState } from "react";
import type { User } from "applesauce-common/casts";
import type { NostrEvent } from "applesauce-core/helpers";
import { lastValueFrom } from "rxjs";
import {
  discoverLists,
  isListMissing,
  type ListDiscovery,
} from "../../../lib/relays/lists.ts";
import type { RelayChecks } from "../../../lib/relays/health.ts";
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

/**
 * True when a relay that answered the first check is silent now, so it may hold
 * a newer list. Relays that never answered are named in the review instead.
 */
export function stoppedAnswering(
  before: Pick<ListDiscovery, "unanswered"> | undefined,
  latest: Pick<ListDiscovery, "unanswered">,
): boolean {
  return latest.unanswered.some((url) => !before?.unanswered.includes(url));
}

/** Saves list edits and keeps showing the saved list instead of the old one. */
export function useListEdits(
  subject: User,
  publish: SectionProps["publish"],
  discovery: ListDiscovery | undefined,
  checks?: RelayChecks,
) {
  const [own, setOwn] = useState<NostrEvent[]>([]);
  const [saving, setSaving] = useState(false);

  const current = useCallback(
    (kind: number): NostrEvent | null =>
      own.filter((event) => event.kind === kind).at(-1) ??
      discovery?.events[kind] ??
      null,
    [own, discovery],
  );

  /** Replacing a list erases the old one, so check for a newer copy first. */
  async function save(proposal: ListProposal) {
    setSaving(true);
    try {
      const { kind, base } = proposal;
      const latest = await lastValueFrom(
        discoverLists(subject.pubkey, [kind], discovery?.own),
      );
      if (latest.answered === 0)
        throw new Error("No relays answered. Check your connection and retry.");
      if (changedElsewhere(latest.events[kind], base ?? undefined, own))
        throw new Error(
          "This list changed since the check. Run the check again to see the latest.",
        );
      if (stoppedAnswering(discovery, latest))
        throw new Error(
          "A relay stopped answering, so nothing was saved. Run the check again.",
        );
      if (base && !latest.events[kind])
        throw new Error(
          "Couldn't find your current list on any relay, so nothing was saved. Try again later.",
        );
      if (!base && !latest.events[kind] && !isListMissing(latest, kind, checks))
        throw new Error(
          "Couldn't tell if you already have a list. Try again later.",
        );
      await publish(proposalTemplate(proposal, Math.floor(Date.now() / 1000)));
      const saved = eventStore.getReplaceable(kind, subject.pubkey);
      if (saved) setOwn((events) => [...events, saved]);
    } finally {
      setSaving(false);
    }
  }

  /** The account's relays that may hold a newer list than the one shown. */
  const unanswered = (discovery?.unanswered ?? []).filter(
    (url) => checks?.[url]?.state !== "offline",
  );

  return { current, save, saving, edited: own.length > 0, unanswered };
}
