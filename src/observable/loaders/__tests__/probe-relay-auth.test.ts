import { afterEach, describe, expect, it, vi } from "vitest";
import { firstValueFrom, NEVER, of, throwError, type Observable } from "rxjs";
import { ReqCloseError } from "applesauce-relay";
import { pool } from "../../../lib/relay.ts";
import { probeRelayAuth } from "../probe-relay-auth.ts";

const PUBKEY = "f".repeat(64);
const URL = "wss://relay.example";

function answerWith(response: Observable<unknown>) {
  const req = vi.fn((filters: unknown) => {
    void filters;
    return response;
  });
  vi.spyOn(pool, "relay").mockReturnValue({ req } as never);
  return req;
}

const probe = () => firstValueFrom(probeRelayAuth(URL, PUBKEY));

describe("probeRelayAuth", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("asks only for the subject's own gift wraps", async () => {
    const req = answerWith(of("EOSE"));
    await probe();
    expect(req).toHaveBeenCalledWith({
      kinds: [1059],
      "#p": [PUBKEY],
      limit: 1,
    });
  });

  it("reports a relay that demands authentication as protected", async () => {
    answerWith(
      throwError(() => new ReqCloseError("auth-required: sign in first")),
    );
    expect(await probe()).toBe("protected");
  });

  it("reports a relay that answers without authentication as unprotected", async () => {
    answerWith(of("EOSE"));
    expect(await probe()).toBe("unprotected");
  });

  it("does not guess when the relay closes for another reason or fails", async () => {
    answerWith(throwError(() => new ReqCloseError("restricted: members only")));
    expect(await probe()).toBe("unknown");
    answerWith(throwError(() => new Error("connection refused")));
    expect(await probe()).toBe("unknown");
  });

  it("does not guess when the relay never answers", async () => {
    vi.useFakeTimers();
    answerWith(NEVER);
    const result = probe();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await result).toBe("unknown");
  });
});
