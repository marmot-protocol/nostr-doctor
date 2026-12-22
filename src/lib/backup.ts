// ---------------------------------------------------------------------------
// Backup of an account's public signed events
//
// The file is a plain JSON array of signed Nostr events, so any tool that can
// publish events can restore it. Only events with a valid signature by the
// account are included. The private key is never available to this code, and
// encrypted list content is copied as it is.
// ---------------------------------------------------------------------------

import { npubEncode, type NostrEvent } from "applesauce-core/helpers";
import {
  isFutureDated,
  isGenuine,
  isNewer,
  signedFields,
  type RelayCopies,
} from "./relay-copies.ts";

/** Replaceable kinds in the backup, with plain labels. */
export const BACKUP_KINDS: ReadonlyMap<number, string> = new Map([
  [0, "profile"],
  [3, "follow list"],
  [10000, "mute list"],
  [10001, "pinned posts"],
  [10002, "relay list"],
  [10003, "bookmarks"],
  [10004, "communities"],
  [10005, "public chats"],
  [10006, "blocked relays"],
  [10007, "search relays"],
  [10009, "groups"],
  [10012, "favorite relays"],
  [10013, "draft relays"],
  [10015, "interests"],
  [10030, "emoji list"],
  [10050, "message relays"],
  [10051, "key package relays"],
  [10063, "media servers"],
]);

export type Backup = {
  /**
   * Newest genuine copy of each kind that was found, in kind order, followed by
   * a later one if it is dated in the future.
   */
  events: NostrEvent[];
  /** Kinds no relay returned. They may not exist or may not have loaded. */
  notFound: number[];
  /** Relays that were not asked or did not finish answering. */
  failedRelays: number;
  totalRelays: number;
};

export function buildBackup(
  pubkey: string,
  relays: ReadonlyMap<string, RelayCopies>,
  stored: Iterable<NostrEvent> = [],
  /** Relays the account writes to that were not asked at all. */
  unasked = 0,
): Backup {
  const kinds = [...BACKUP_KINDS.keys()];
  const genuine = [
    ...[...relays.values()].flatMap(({ copies, future }) => [
      ...copies.values(),
      ...future.values(),
    ]),
    ...stored,
  ].filter((event) => isGenuine(event, pubkey, kinds));

  const newest = new Map<number, NostrEvent>();
  const future = new Map<number, NostrEvent>();
  for (const event of genuine) {
    const best = isFutureDated(event) ? future : newest;
    if (isNewer(event, best.get(event.kind))) best.set(event.kind, event);
  }

  return {
    events: kinds.flatMap((kind) => {
      // Apps may already show a copy dated in the future, so both are kept.
      const found = [newest.get(kind), future.get(kind)];
      return found.flatMap((event) => (event ? [signedFields(event)] : []));
    }),
    notFound: kinds.filter((kind) => !newest.has(kind) && !future.has(kind)),
    failedRelays:
      unasked +
      [...relays.values()].filter(({ status }) => status !== "checked").length,
    totalRelays: relays.size + unasked,
  };
}

export function backupLabels(kinds: Iterable<number>): string {
  return [...new Set(kinds)]
    .map((kind) => BACKUP_KINDS.get(kind) ?? kind)
    .join(", ");
}

export function backupFilename(pubkey: string, date: Date): string {
  const day = date.toISOString().slice(0, 10);
  return `nostr-backup-${npubEncode(pubkey).slice(0, 12)}-${day}.json`;
}
