import { User } from "applesauce-common/casts";
import { EventStore } from "applesauce-core";
import { fakeVerifyEvent, type NostrEvent } from "applesauce-core/helpers";
import { concat, NEVER, of, type Subscription } from "rxjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  NOW,
  PUBKEY,
  signed,
} from "../../../../lib/__tests__/signed-events.ts";
import {
  addCopy,
  newestCopies,
  NO_COPIES,
  type RelayCopies,
} from "../../../../lib/relay-copies.ts";
import { LOOKUP_RELAYS, pool } from "../../../../lib/relay.ts";
import {
  EVENT_LOAD_TIMEOUT_MS,
  RELAY_REQUEST_TIMEOUT_MS,
} from "../../../../lib/timeouts.ts";
import { followRelays, type FollowedState } from "../follow-relays.ts";
import { judgeCopies } from "../verdict.ts";

const OLD = "wss://old.test/";
const KEPT = "wss://kept.test/";
const ADDED = "wss://added.test/";
const profile = signed(0, NOW - 50);

const relayList = (age: number, ...urls: string[]) =>
  signed(10002, NOW - age, { tags: urls.map((url) => ["r", url]) });
const holding = (...events: NostrEvent[]): RelayCopies => ({
  ...events.reduce(addCopy, NO_COPIES),
  status: "checked",
});

let store: EventStore;
let asked: string[];
let silent: boolean;
let latest: FollowedState;
let subscription: Subscription | undefined;

function follow(relays: Map<string, RelayCopies>, hasOutboxes = true) {
  for (const url of LOOKUP_RELAYS) relays.set(url, holding(profile));
  subscription = followRelays(new User(PUBKEY, store), {
    relays,
    hasOutboxes,
  }).subscribe((state) => (latest = state));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW * 1000);
  store = new EventStore();
  asked = [];
  silent = false;
  vi.spyOn(pool, "relay").mockImplementation(((url: string) => ({
    req: () => {
      asked.push(url);
      return silent ? NEVER : concat(of("EOSE" as const), NEVER);
    },
  })) as never);
});
afterEach(() => {
  subscription?.unsubscribe();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("followRelays", () => {
  it("asks nobody again while the relay list stays the same", () => {
    store.add(relayList(100, OLD, KEPT));
    follow(new Map([OLD, KEPT].map((url) => [url, holding(profile)])));
    store.add(relayList(50, KEPT, OLD));
    expect(asked).toEqual([]);
    expect(latest.relays.size).toBe(2 + LOOKUP_RELAYS.length);
  });

  it("checks a relay added long after the section's own timeout", () => {
    store.add(relayList(100, KEPT));
    follow(new Map([[KEPT, holding(profile)]]));
    vi.advanceTimersByTime(EVENT_LOAD_TIMEOUT_MS * 10);

    store.add(relayList(50, KEPT, ADDED));
    expect(asked).toEqual([ADDED]);
    const { plan } = judgeCopies(
      latest.relays,
      newestCopies(latest.known.values()),
    );
    expect(plan).toEqual([{ url: ADDED, events: [profile] }]);
  });

  it("follows an unsigned draft of the relay list", () => {
    store.add(relayList(100, KEPT));
    follow(new Map([[KEPT, holding(profile)]]));
    const draft = { ...relayList(50, ADDED), sig: "" };
    fakeVerifyEvent(draft);
    store.add(draft);
    expect(asked).toEqual([ADDED]);
    expect(latest.relays.has(KEPT)).toBe(false);
  });

  it("shows an added relay as checking until it answers or times out", () => {
    store.add(relayList(100, KEPT));
    follow(new Map([[KEPT, holding(profile)]]));
    silent = true;
    store.add(relayList(50, KEPT, ADDED));
    expect(latest.relays.get(ADDED)!.status).toBe("checking");
    expect(latest.relays.get(KEPT)!.status).toBe("checked");

    vi.advanceTimersByTime(RELAY_REQUEST_TIMEOUT_MS);
    expect(latest.relays.get(ADDED)!.status).toBe("failed");
  });

  it("drops removed relays but remembers what they held", () => {
    const newer = signed(0, NOW - 10);
    store.add(relayList(100, OLD, KEPT, LOOKUP_RELAYS[0]));
    follow(
      new Map([
        [OLD, holding(newer)],
        [KEPT, holding(profile)],
      ]),
    );
    store.add(relayList(50, KEPT));
    expect([...latest.relays.keys()]).toEqual([KEPT, ...LOOKUP_RELAYS]);
    expect(newestCopies(latest.known.values()).get(0)).toEqual(newer);

    store.add(relayList(40, KEPT, OLD));
    expect(latest.relays.get(OLD)!.copies.get(0)).toEqual(newer);
    expect(asked).toEqual([]);
  });

  it("checks the outboxes when the relay list turns up late", () => {
    follow(new Map(), false);
    expect(latest.hasOutboxes).toBe(false);
    store.add(relayList(50, ADDED));
    expect(asked).toEqual([ADDED]);
    expect(latest.hasOutboxes).toBe(true);
  });
});
