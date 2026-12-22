import type { User } from "applesauce-common/casts";
import type { NostrEvent } from "applesauce-core/helpers";
import { Subject } from "rxjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  NOW,
  PUBKEY,
  signed,
} from "../../../../lib/__tests__/signed-events.ts";
import type { Nip05Result } from "../../../../lib/nip05.ts";
import { eventStore } from "../../../../lib/store.ts";
import { PROFILE_SETTLE_MS } from "../../../../lib/timeouts.ts";
import {
  createLoader,
  parseProfileContent,
  type ProfileMetadataState,
} from "../loader.ts";
import { profileOutcome } from "../outcome.ts";

const address = { name: "bob", domain: "example.com" };
const verified: Nip05Result = { status: "verified", address };
const mismatch: Nip05Result = { status: "mismatch", address };

const outcome = (
  nip05: Nip05Result,
  fields: string[] = [],
  removed: string[] = [],
  queued = false,
) => profileOutcome({ fields, nip05, removed: new Set(removed), queued });

describe("parseProfileContent", () => {
  it("accepts only a JSON object", () => {
    expect(parseProfileContent('{"name":"Bob"}')).toEqual({ name: "Bob" });
    for (const content of ["", "{", "null", "[]", '"Bob"', "1"])
      expect(parseProfileContent(content)).toBeNull();
  });
});

describe("profileOutcome", () => {
  it("stays clean when the address is fine, absent or could not be checked", () => {
    expect(outcome({ status: "none" })).toEqual({
      status: "clean",
      summary: "No non-standard fields",
    });
    expect(outcome(verified).summary).toBe(
      "No non-standard fields, address verified",
    );
    expect(
      outcome({ status: "unavailable", address, reason: "unreachable" }),
    ).toEqual({
      status: "skipped",
      summary: "No non-standard fields, address not checked",
    });
  });

  it.each<Nip05Result>([
    mismatch,
    { status: "missing", address },
    { status: "bad-entry", address },
    { status: "malformed" },
  ])("warns about an address that is $status", (result) => {
    expect(outcome(result).status).toBe("warning");
    expect(outcome(result, [], ["nip05"])).toEqual({
      status: "fixed",
      summary: "Address removed",
      detail: ["nip05"],
    });
  });

  it("does not call a field cleanup fixed while the address is wrong", () => {
    expect(outcome(mismatch, ["old"], ["old"])).toMatchObject({
      status: "warning",
      summary: "1 non-standard field removed, address needs attention",
    });
    expect(outcome(mismatch, ["old"], ["old", "nip05"], true)).toMatchObject({
      status: "fixed",
      summary:
        "1 non-standard field queued for removal, address removal queued",
    });
  });

  it("is skipped when fields are left untouched", () => {
    expect(outcome(verified, ["old", "x"])).toMatchObject({
      status: "skipped",
      summary: "2 non-standard fields left, address verified",
    });
  });
});

describe("createLoader", () => {
  const profile$ = new Subject<NostrEvent | undefined>();
  const fetchMock = vi.fn<typeof fetch>();
  let states: ProfileMetadataState[];
  let complete: boolean;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(eventStore, "replaceable").mockReturnValue(profile$ as never);
    states = [];
    complete = false;
    createLoader({ pubkey: PUBKEY } as User).subscribe({
      next: (state) => states.push(state),
      complete: () => (complete = true),
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("uses a newer profile that arrives shortly after the first", async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(Response.json({ names: { bob: PUBKEY } })),
    );
    profile$.next(undefined);
    expect(states.at(-1)!.event).toBeNull();
    profile$.next(signed(0, NOW - 9, { content: '{"nip05":"example.org"}' }));
    const newer = signed(0, NOW, {
      content: '{"nip05":"bob@example.com","old":1}',
    });
    profile$.next(newer);
    await vi.advanceTimersByTimeAsync(PROFILE_SETTLE_MS);
    expect(complete).toBe(true);
    expect(states.at(-1)).toEqual({
      event: newer,
      content: { nip05: "bob@example.com", old: 1 },
      nonStandardFields: [["old", 1]],
      nip05: verified,
    });
  });

  it.each(["not json", "[]"])("reports unreadable content %j", (content) => {
    const event = signed(0, NOW, { content });
    profile$.next(event);
    expect(states.at(-1)).toMatchObject({ event, content: null });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
