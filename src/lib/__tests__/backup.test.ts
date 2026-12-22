import type { NostrEvent } from "applesauce-core/helpers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BACKUP_KINDS,
  backupFilename,
  backupLabels,
  buildBackup,
} from "../backup.ts";
import { addCopy, NO_COPIES, type RelayCopies } from "../relay-copies.ts";
import { NOW, OTHER_SECRET, PUBKEY, signed } from "./signed-events.ts";

function relay(
  events: NostrEvent[],
  status: RelayCopies["status"] = "checked",
): RelayCopies {
  return { ...events.reduce(addCopy, NO_COPIES), status };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW * 1000);
});
afterEach(() => vi.useRealTimers());

describe("buildBackup", () => {
  it("keeps the newest signed copy of each kind from relays and the store", () => {
    const mutes = signed(10000, NOW - 5, { content: "encrypted?iv=x" });
    const profile = signed(0, NOW - 1);
    const backup = buildBackup(
      PUBKEY,
      new Map([
        ["wss://a/", relay([signed(0, NOW - 9), mutes])],
        ["wss://b/", relay([], "failed")],
      ]),
      [profile],
    );
    expect(backup.events).toEqual([profile, mutes]);
    expect(backup.notFound).toHaveLength(BACKUP_KINDS.size - 2);
    expect(backup.notFound).toContain(3);
    expect(backup).toMatchObject({ failedRelays: 1, totalRelays: 2 });
  });

  it("writes only the signed event fields", () => {
    const extra = { ...signed(3, NOW), note: "added by a relay" };
    const [event] = buildBackup(PUBKEY, new Map(), [extra]).events;
    expect(Object.keys(JSON.parse(JSON.stringify(event))).sort()).toEqual([
      "content",
      "created_at",
      "id",
      "kind",
      "pubkey",
      "sig",
      "tags",
    ]);
  });

  it("leaves out unsigned drafts, other authors and other kinds", () => {
    const backup = buildBackup(PUBKEY, new Map(), [
      { ...signed(0, NOW), sig: "" },
      signed(0, NOW, { secret: OTHER_SECRET }),
      signed(1, NOW),
      signed(4, NOW),
    ]);
    expect(backup.events).toEqual([]);
  });

  it("keeps a copy dated in the future beside the newest present one", () => {
    const future = signed(0, NOW + 99_999);
    const present = signed(0, NOW - 9);
    expect(buildBackup(PUBKEY, new Map(), [future]).events).toEqual([future]);
    const both = buildBackup(PUBKEY, new Map(), [future, present]);
    expect(both.events).toEqual([present, future]);
    expect(both.notFound).not.toContain(0);
    expect(backupLabels([0, 0, 3])).toBe("profile, follow list");
  });
});

it("names the file after a short id and the date", () => {
  expect(backupFilename(PUBKEY, new Date("2026-03-04T05:06:07Z"))).toMatch(
    /^nostr-backup-npub1[a-z0-9]{7}-2026-03-04\.json$/,
  );
});
