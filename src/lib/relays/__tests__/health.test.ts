import {
  BehaviorSubject,
  lastValueFrom,
  NEVER,
  of,
  Subject,
  throwError,
  toArray,
} from "rxjs";
import { describe, expect, it, vi } from "vitest";
import {
  checkRelays,
  monitorReport,
  relayState,
  type RelayProbes,
} from "../health.ts";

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
    ["no monitor knows it", { lastSeen: null, newestAny: NOW }],
    [
      "the monitors themselves stopped",
      { lastSeen: NOW - 48 * HOUR, newestAny: NOW - 24 * HOUR },
    ],
    ["no monitor answered", { lastSeen: null, newestAny: null }],
  ])("stays unverified when %s", (_name, monitor) =>
    expect(relayState(false, monitor, NOW)).toEqual({ state: "unverified" }),
  );
  it("says when monitors still reach a relay this browser cannot", () => {
    const recent = { lastSeen: NOW - HOUR, newestAny: NOW };
    expect(relayState(false, recent, NOW)).toEqual({
      state: "unverified",
      monitoredAt: NOW - HOUR,
    });
  });
  it("keeps checking until both sources answer", () => {
    expect(relayState(undefined, lost, NOW)).toEqual({ state: "checking" });
    expect(relayState(false, undefined, NOW)).toEqual({ state: "checking" });
  });
});

describe("monitorReport", () => {
  const url = "wss://a.example";
  const report = (created_at: number) => ({
    created_at,
    tags: [["d", `${url}/`]],
  });
  it("does not judge an outdated copy by the age of another source", () => {
    const stale = { events: [report(100)], newest: 120, full: true };
    const current = { events: [], newest: NOW, full: true };
    expect(monitorReport(url, [stale, current])).toEqual({
      lastSeen: 100,
      newestAny: 120,
    });
  });
  it("uses the source that saw the relay last", () => {
    expect(
      monitorReport(url, [
        { events: [report(100)], newest: NOW, full: true },
        { events: [report(200)], newest: NOW - 1, full: true },
      ]),
    ).toEqual({ lastSeen: 200, newestAny: NOW - 1 });
    expect(monitorReport(url, [])).toEqual({ lastSeen: null, newestAny: null });
  });
  it("draws no outage from an answer that was cut off", () => {
    const cutOff = { events: [report(100)], newest: NOW, full: false };
    expect(monitorReport(url, [cutOff])).toEqual({
      lastSeen: 100,
      newestAny: null,
    });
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

  it("checks relays a source names at once and stays open", () => {
    const used = probes();
    const source = new BehaviorSubject(["wss://a.example"]);
    const seen: unknown[] = [];
    const subscription = checkRelays(source, used).subscribe((checks) =>
      seen.push(checks["wss://a.example"]?.state),
    );
    expect(seen.at(-1)).toBe("healthy");
    subscription.unsubscribe();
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
