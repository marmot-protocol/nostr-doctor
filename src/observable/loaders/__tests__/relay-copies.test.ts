import type { NostrEvent } from "applesauce-core/helpers";
import { ReqCloseError } from "applesauce-relay";
import {
  concat,
  firstValueFrom,
  NEVER,
  of,
  throwError,
  toArray,
  type Observable,
} from "rxjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  NOW,
  OTHER_SECRET,
  PUBKEY,
  signed,
} from "../../../lib/__tests__/signed-events.ts";
import type { RelayCopies } from "../../../lib/relay-copies.ts";
import { pool } from "../../../lib/relay.ts";
import { RELAY_REQUEST_TIMEOUT_MS } from "../../../lib/timeouts.ts";
import { loadRelayCopies } from "../relay-copies.ts";

const profile = signed(0, NOW - 5);

function answerWith(response: Observable<NostrEvent | "EOSE">) {
  const req = vi.fn(() => response);
  vi.spyOn(pool, "relay").mockReturnValue({ req } as never);
  return req;
}

const load = (): Promise<RelayCopies[]> =>
  firstValueFrom(
    loadRelayCopies("wss://a.example/", PUBKEY, [0, 3]).pipe(toArray()),
  );

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW * 1000);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("loadRelayCopies", () => {
  it("finishes as checked, so an absent kind is really missing", async () => {
    answerWith(concat(of(signed(0, NOW - 9), profile, "EOSE" as const), NEVER));
    const states = await load();
    expect(states[0].status).toBe("checking");
    expect(states.at(-1)).toMatchObject({ status: "checked" });
    expect([...states.at(-1)!.copies.values()]).toEqual([profile]);
  });

  it("ignores events the relay should not have sent", async () => {
    answerWith(
      of(
        { ...profile, content: "forged" },
        signed(0, NOW, { secret: OTHER_SECRET }),
        signed(1, NOW),
        "EOSE" as const,
      ),
    );
    expect((await load()).at(-1)!.copies.size).toBe(0);
  });

  it("keeps copies received before an error and reports the failure", async () => {
    const req = answerWith(
      concat(
        of(profile),
        throwError(() => new ReqCloseError("error: too many requests")),
      ),
    );
    const last = (await load()).at(-1)!;
    expect(last.status).toBe("failed");
    expect(last.copies.get(0)).toEqual(profile);
    expect(req).toHaveBeenCalledTimes(1);
  });

  it("does not report a dropped connection as an empty relay", async () => {
    answerWith(throwError(() => new Error("offline")));
    const result = load();
    await vi.advanceTimersByTimeAsync(2000);
    expect((await result).at(-1)).toMatchObject({ status: "failed" });

    answerWith(of(profile));
    expect((await load()).at(-1)).toMatchObject({ status: "failed" });
  });

  it("gives up on a silent relay", async () => {
    answerWith(concat(of(profile), NEVER));
    const result = load();
    await vi.advanceTimersByTimeAsync(RELAY_REQUEST_TIMEOUT_MS);
    const last = (await result).at(-1)!;
    expect(last.status).toBe("failed");
    expect(last.copies.size).toBe(1);
  });
});
