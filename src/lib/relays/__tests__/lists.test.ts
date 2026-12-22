import { finalizeEvent, getPublicKey } from "applesauce-core/helpers";
import { lastValueFrom, of, throwError } from "rxjs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ relay: vi.fn() }));
vi.mock("../../relay.ts", () => ({
  LOOKUP_RELAYS: ["wss://lookup.example/"],
  DEFAULT_RELAYS: ["wss://default.example/"],
  pool: { relay: mocks.relay },
}));
vi.mock("../../store.ts", () => ({ eventLoader: vi.fn() }));

import { discoverLists, isListMissing, relayEntries } from "../lists.ts";

const SECRET = new Uint8Array(32).fill(7);
const PUBKEY = getPublicKey(SECRET);
const signed = (kind: number, tags: string[][], created_at: number) =>
  finalizeEvent({ kind, tags, created_at, content: "" }, SECRET);

describe("relayEntries", () => {
  it("combines the roles of every tag for the same relay", () => {
    expect(
      relayEntries(10002, [
        ["r", "wss://a.example", "read"],
        ["r", "wss://A.example/", "WRITE"],
        ["r", "wss://b.example"],
        ["r", "wss://c.example", "archive"],
        ["r", ""],
        ["relay", "wss://d.example"],
      ]),
    ).toEqual([
      { url: "wss://a.example", read: true, write: true },
      { url: "wss://b.example", read: true, write: true },
    ]);
  });
  it("reads only relay tags from an inbox list", () => {
    expect(
      relayEntries(10050, [
        ["relay", "wss://a.example"],
        ["r", "wss://b.example"],
      ]).map((entry) => entry.url),
    ).toEqual(["wss://a.example"]);
  });
});

describe("discoverLists", () => {
  let answers: Record<string, ReturnType<typeof signed>[] | "error">;
  beforeEach(() => {
    answers = {};
    mocks.relay.mockReset();
    mocks.relay.mockImplementation((url: string) => ({
      authRequiredForRead$: of(false),
      request: () => {
        const answer = answers[new URL(url).hostname] ?? [];
        return answer === "error"
          ? throwError(() => new Error("down"))
          : of(...answer);
      },
    }));
  });

  it("finds a newer list on the account's own write relay", async () => {
    const stale = signed(10050, [["relay", "wss://old.example"]], 100);
    const fresh = signed(10050, [["relay", "wss://new.example"]], 200);
    answers["lookup.example"] = [
      stale,
      signed(10002, [["r", "wss://mine.example"]], 100),
    ];
    answers["mine.example"] = [fresh];
    const result = await lastValueFrom(discoverLists(PUBKEY, [10050]));
    expect(result.events[10050]?.id).toBe(fresh.id);
    expect(result.settled).toBe(true);
  });

  it("never contacts a private address named in a list", async () => {
    answers["lookup.example"] = [
      signed(10002, [["r", "ws://192.168.0.1"]], 100),
    ];
    await lastValueFrom(discoverLists(PUBKEY, [10050]));
    expect(mocks.relay).not.toHaveBeenCalledWith(
      expect.stringContaining("192.168"),
    );
  });

  it("calls a list missing only when enough relays answered", async () => {
    const all = await lastValueFrom(discoverLists(PUBKEY, [10050]));
    expect(isListMissing(all, 10050)).toBe(true);
    answers["lookup.example"] = "error";
    answers["default.example"] = "error";
    const few = await lastValueFrom(discoverLists(PUBKEY, [10050]));
    expect(few.answered).toBe(2);
    expect(isListMissing(few, 10050)).toBe(false);
  });

  it("ignores lists signed by someone else", async () => {
    answers["lookup.example"] = [
      finalizeEvent(
        { kind: 10050, tags: [], created_at: 1, content: "" },
        new Uint8Array(32).fill(9),
      ),
    ];
    const result = await lastValueFrom(discoverLists(PUBKEY, [10050]));
    expect(result.events[10050]).toBeUndefined();
  });
});
