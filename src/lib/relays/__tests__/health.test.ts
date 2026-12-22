import { lastValueFrom, NEVER, of, Subject, throwError, toArray } from "rxjs";
import { describe, expect, it, vi } from "vitest";
import { checkRelays, relayState, type RelayProbes } from "../health.ts";

const NOW = 1_800_000_000;
const HOUR = 3600;

describe("relayState", () => {
  const lost = { lastSeen: NOW - 30 * HOUR, newestAny: NOW - HOUR };
  it("needs both our failure and lost monitors to call a relay offline", () => {
    expect(relayState(false, lost, NOW)).toEqual({
      state: "offline",
      offlineSince: lost.lastSeen,
    });
    expect(relayState(true, lost, NOW)).toEqual({ state: "healthy" });
  });
  it.each([
    ["monitors saw it recently", { lastSeen: NOW - HOUR, newestAny: NOW }],
    ["no monitor knows it", { lastSeen: null, newestAny: NOW }],
    [
      "the monitors themselves stopped",
      { lastSeen: NOW - 48 * HOUR, newestAny: NOW - 24 * HOUR },
    ],
    ["no monitor answered", { lastSeen: null, newestAny: null }],
  ])("stays unverified when %s", (_name, monitor) =>
    expect(relayState(false, monitor, NOW)).toEqual({ state: "unverified" }),
  );
  it("keeps checking until both sources answer", () => {
    expect(relayState(undefined, lost, NOW)).toEqual({ state: "checking" });
    expect(relayState(false, undefined, NOW)).toEqual({ state: "checking" });
  });
});

describe("checkRelays", () => {
  const probes = (overrides: Partial<RelayProbes> = {}): RelayProbes => ({
    connection: vi.fn(() => of(true)),
    limits: vi.fn(() => of(null)),
    monitors: vi.fn(() => of(new Map())),
    ...overrides,
  });

  it("never contacts a relay clients refuse to use", async () => {
    const used = probes();
    const checks = await lastValueFrom(
      checkRelays(of(["ws://192.168.1.1", "wss://ok.example/"]), used),
    );
    expect(checks["ws://192.168.1.1"].state).toBe("not-allowed");
    expect(checks["wss://ok.example"].state).toBe("healthy");
    expect(used.connection).toHaveBeenCalledExactlyOnceWith("wss://ok.example");
    expect(used.monitors).toHaveBeenCalledExactlyOnceWith(["wss://ok.example"]);
  });

  it("checks a repeated relay once", async () => {
    const used = probes();
    await lastValueFrom(
      checkRelays(of(["wss://a.example"], ["wss://A.example/"]), used),
    );
    expect(used.connection).toHaveBeenCalledOnce();
  });

  it("falls back to unverified when monitors fail", async () => {
    const checks = await lastValueFrom(
      checkRelays(
        of(["wss://a.example"]),
        probes({
          connection: () => of(false),
          monitors: () => throwError(() => new Error("down")),
          limits: () => throwError(() => new Error("blocked")),
        }),
      ),
    );
    expect(checks["wss://a.example"]).toMatchObject({
      state: "unverified",
      limits: null,
    });
  });

  it("shows finished relays while a slow one is still pending", () => {
    const seen: string[] = [];
    const slow = new Subject<boolean>();
    const subscription = checkRelays(
      of(["wss://fast.example", "wss://slow.example"]),
      probes({
        connection: (url) => (url.includes("slow") ? slow : of(true)),
        monitors: () => NEVER,
      }),
    ).subscribe((checks) =>
      seen.push(
        Object.values(checks)
          .map((check) => check.state)
          .join(),
      ),
    );
    expect(seen.at(-1)).toBe("healthy,checking");
    subscription.unsubscribe();
  });

  it("starts with an empty map so the page can render at once", async () => {
    const [first] = await lastValueFrom(
      checkRelays(of([]), probes()).pipe(toArray()),
    );
    expect(first).toEqual({});
  });
});
