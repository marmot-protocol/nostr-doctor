import type { NostrEvent } from "applesauce-core/helpers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addCopy,
  copyState,
  isGenuine,
  isNewer,
  MAX_CLOCK_SKEW_SECONDS,
  mergeResults,
  newestCopies,
  NO_COPIES,
  planUpdates,
  relayOutcome,
  sendUpdates,
  withAccepted,
  withoutRefused,
  type RelayCopies,
  type SendOutcome,
  type SendResult,
} from "../relay-copies.ts";
import { NOW, OTHER_SECRET, PUBKEY, signed } from "./signed-events.ts";

const KINDS = [0, 3, 10002];
const oldProfile = signed(0, NOW - 100);
const newProfile = signed(0, NOW - 50);
const follows = signed(3, NOW - 10);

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

describe("choosing the newest copy", () => {
  it("prefers the later date", () => {
    expect(isNewer(newProfile, oldProfile)).toBe(true);
    expect(isNewer(oldProfile, newProfile)).toBe(false);
    expect(isNewer(oldProfile, undefined)).toBe(true);
  });

  it("breaks a tie with the lowest id in any order", () => {
    const [low, high] = [
      signed(0, NOW, { content: "a" }),
      signed(0, NOW, { content: "b" }),
    ].sort((a, b) => (a.id < b.id ? -1 : 1));
    expect(newestCopies([relay([low]), relay([high])]).get(0)).toBe(low);
    expect(newestCopies([relay([high]), relay([low])]).get(0)).toBe(low);
    expect(relay([high, low]).copies.get(0)).toBe(low);
  });

  it("never picks a copy dated in the future", () => {
    const allowed = signed(0, NOW + MAX_CLOCK_SKEW_SECONDS);
    const future = signed(0, NOW + MAX_CLOCK_SKEW_SECONDS + 1);
    const holder = relay([newProfile, future]);
    expect(newestCopies([holder], [future]).get(0)).toBe(newProfile);
    expect(copyState(holder, newProfile)).toBe("future");
    expect(newestCopies([relay([allowed])]).get(0)).toBe(allowed);
  });

  it("takes a newer event from outside the relays into account", () => {
    expect(newestCopies([relay([oldProfile])], [newProfile]).get(0)).toBe(
      newProfile,
    );
  });
});

describe("isGenuine", () => {
  it("accepts only the account's own signed events of the asked kinds", () => {
    expect(isGenuine(newProfile, PUBKEY, KINDS)).toBe(true);
    expect(isGenuine(signed(1, NOW), PUBKEY, KINDS)).toBe(false);
    expect(
      isGenuine(signed(0, NOW, { secret: OTHER_SECRET }), PUBKEY, KINDS),
    ).toBe(false);
  });

  it("rejects altered, unsigned and malformed events", () => {
    expect(isGenuine({ ...newProfile, content: "x" }, PUBKEY, KINDS)).toBe(
      false,
    );
    expect(isGenuine({ ...newProfile, sig: "" }, PUBKEY, KINDS)).toBe(false);
    expect(
      isGenuine(
        { pubkey: PUBKEY, kind: 0 } as unknown as NostrEvent,
        PUBKEY,
        KINDS,
      ),
    ).toBe(false);
  });
});

describe("copy states and the update plan", () => {
  it("tells older, missing and unchecked apart", () => {
    expect(copyState(relay([newProfile]), newProfile)).toBe("current");
    expect(copyState(relay([oldProfile]), newProfile)).toBe("older");
    expect(copyState(relay([]), newProfile)).toBe("missing");
    expect(copyState(relay([], "failed"), newProfile)).toBe("unchecked");
    expect(copyState(relay([], "checking"), newProfile)).toBe("checking");
    // What arrived before the failure still counts.
    expect(copyState(relay([oldProfile], "failed"), newProfile)).toBe("older");
  });

  it("sends only the newest events, only where they are needed", () => {
    const relays = new Map([
      ["wss://current/", relay([newProfile, follows])],
      ["wss://older/", relay([oldProfile, follows])],
      ["wss://empty/", relay([])],
      ["wss://down/", relay([], "failed")],
      ["wss://future/", relay([signed(0, NOW + 9999), follows])],
    ]);
    const newest = newestCopies(relays.values());
    expect(planUpdates(relays, newest)).toEqual([
      { url: "wss://older/", events: [newProfile] },
      { url: "wss://empty/", events: [newProfile, follows] },
    ]);
  });
});

describe("sending", () => {
  const results = (...outcomes: SendOutcome[]): SendResult[] =>
    outcomes.map((outcome, i) => ({
      event: [newProfile, follows][i],
      outcome,
    }));

  it("sums up what one relay answered", () => {
    expect(relayOutcome(results("accepted", "accepted"))).toBe("accepted");
    expect(relayOutcome(results("accepted", "refused"))).toBe("partial");
    expect(relayOutcome(results("accepted", "silent"))).toBe("partial");
    expect(relayOutcome(results("refused", "silent"))).toBe("refused");
    expect(relayOutcome(results("silent"))).toBe("silent");
  });

  it("reports every relay even when some sends fail", async () => {
    const plan = [
      { url: "wss://a/", events: [newProfile, follows] },
      { url: "wss://b/", events: [newProfile] },
    ];
    const seen = new Map<string, SendResult[]>();
    await sendUpdates(
      plan,
      async (url, event) => {
        if (url === "wss://b/") throw new Error("connection lost");
        return event.kind === 0 ? "accepted" : "refused";
      },
      (url, r) => seen.set(url, r),
    );
    expect(relayOutcome(seen.get("wss://a/")!)).toBe("partial");
    expect(relayOutcome(seen.get("wss://b/")!)).toBe("silent");

    // Only the silent relay is worth another try.
    const relays = new Map([
      ["wss://a/", relay([])],
      ["wss://b/", relay([oldProfile, follows])],
    ]);
    const after = withAccepted(relays, seen);
    expect(copyState(after.get("wss://a/")!, newProfile)).toBe("current");
    const newest = newestCopies(after.values());
    expect(withoutRefused(planUpdates(after, newest), seen)).toEqual([
      { url: "wss://b/", events: [newProfile] },
    ]);
  });

  it("keeps earlier answers when only some events are sent again", () => {
    expect(
      mergeResults(results("silent", "accepted"), results("accepted")).map(
        ({ outcome }) => outcome,
      ),
    ).toEqual(["accepted", "accepted"]);
  });
});
