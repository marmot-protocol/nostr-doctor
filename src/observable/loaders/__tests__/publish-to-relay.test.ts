import { BehaviorSubject } from "rxjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NOW, signed } from "../../../lib/__tests__/signed-events.ts";
import { pool } from "../../../lib/relay.ts";
import { publishToRelay } from "../publish-to-relay.ts";

const event = signed(0, NOW);

function relayWith(publish: () => Promise<unknown>, authRequired = false) {
  const spy = vi.fn(publish);
  vi.spyOn(pool, "relay").mockReturnValue({
    authenticated: false,
    authRequiredForPublish$: new BehaviorSubject(authRequired),
    publish: spy,
  } as never);
  return spy;
}

afterEach(() => vi.restoreAllMocks());

describe("publishToRelay", () => {
  it.each([
    [{ ok: true }, "accepted"],
    [{ ok: false, message: "duplicate: have it" }, "accepted"],
    [{ ok: false, message: "blocked: members only" }, "refused"],
    [{ ok: false }, "refused"],
    [{ ok: false, message: "Timeout" }, "silent"],
    [{ ok: false, message: "rate-limited: slow down" }, "silent"],
    [{ ok: false, message: "error: could not save" }, "silent"],
  ])("maps %j to %s", async (response, outcome) => {
    relayWith(() => Promise.resolve(response));
    expect(await publishToRelay("wss://a.example/", event)).toBe(outcome);
  });

  it("tells a sign-in request from a lost connection", async () => {
    relayWith(() => Promise.reject(new Error("auth-required: sign in")));
    expect(await publishToRelay("wss://a.example/", event)).toBe("refused");
    relayWith(() => Promise.reject(new Error("offline")));
    expect(await publishToRelay("wss://a.example/", event)).toBe("silent");
  });

  it("does not wait on a relay that already asked for a sign-in", async () => {
    const publish = relayWith(() => new Promise(() => {}), true);
    expect(await publishToRelay("wss://a.example/", event)).toBe("refused");
    expect(publish).not.toHaveBeenCalled();
  });
});
