import { describe, expect, it, vi } from "vitest";
vi.mock("../../relay.ts", () => ({
  LOOKUP_RELAYS: [],
  DEFAULT_RELAYS: [],
  pool: {},
}));
vi.mock("../../store.ts", () => ({ eventLoader: vi.fn() }));
import type { RelayCheck, RelayChecks } from "../health.ts";
import { formatDuration, relayWarnings } from "../warnings.ts";

const NOW = 1_800_000_000;
const DAY = 86_400;
const url = (name: string) => `wss://${name}.example`;
const list = (...names: string[]) =>
  names.map((name) => ({ url: url(name), read: true, write: true }));
const checks = (entries: Record<string, Partial<RelayCheck>>): RelayChecks =>
  Object.fromEntries(
    Object.entries(entries).map(([name, check]) => [
      url(name),
      { url: url(name), policy: "allowed", state: "healthy", ...check },
    ]),
  );
const limits = (values: Partial<NonNullable<RelayCheck["limits"]>>) => ({
  limits: {
    authRequired: false,
    paymentRequired: false,
    restrictedWrites: false,
    ...values,
  },
});
const offline = (days: number) => ({
  state: "offline" as const,
  offlineSince: NOW - days * DAY,
});
const run = (
  inbox: ReturnType<typeof list> | null,
  general: ReturnType<typeof list> | null,
  known: RelayChecks = {},
) => relayWarnings({ inbox, general, checks: known });
const titles = (...args: Parameters<typeof run>) =>
  run(...args).map((warning) => `${warning.severity}: ${warning.title}`);

it.each([
  [600, "less than an hour"],
  [5400, "1 hour"],
  [7200, "2 hours"],
  [172_800, "2 days"],
])("describes %i seconds as %s", (seconds, text) =>
  expect(formatDuration(seconds)).toBe(text),
);

describe("relayWarnings", () => {
  it("says nothing about a healthy setup or unknown facts", () => {
    expect(titles(list("a", "b"), list("a", "c"))).toEqual([]);
    expect(titles(null, null)).toEqual([]);
    expect(
      titles(
        list("a", "b"),
        null,
        checks({ a: { state: "unverified", limits: null }, b: {} }),
      ),
    ).toEqual([]);
  });

  it("raises one critical warning when no inbox relay works", () => {
    expect(titles([], null)).toEqual(["critical: No inbox relays"]);
    const refused = { policy: "unsafe", state: "not-allowed" } as const;
    expect(titles(list("a"), null, checks({ a: refused }))).toEqual([
      "critical: No working inbox relays",
    ]);
    const [mixed, ...rest] = run(
      list("a", "b", "c"),
      null,
      checks({ a: refused, b: offline(90), c: offline(3) }),
    );
    expect(rest).toEqual([]);
    expect(mixed.title).toBe("No working inbox relays");
  });

  it("reports an offline relay in both lists once, under the inbox", () => {
    expect(
      titles(
        list("a", "b", "c"),
        list("a", "d"),
        checks({ a: offline(2), d: offline(2) }),
      ),
    ).toEqual([
      "warning: Offline inbox relays",
      "warning: Offline general relays",
    ]);
  });

  it("checks sender restrictions only for inbox relays", () => {
    const known = checks({ a: limits({ paymentRequired: true }) });
    expect(titles(list("a", "b"), null, known)).toEqual([
      "warning: Inbox relays that restrict senders",
    ]);
    expect(titles(null, list("a", "b"), known)).toEqual([]);
  });

  it("separates size and spam-protection limits by severity", () => {
    expect(
      titles(
        null,
        list("a", "b", "c", "d"),
        checks({
          a: limits({ maxEventBytes: 131_071 }),
          b: limits({ maxEventBytes: 131_072 }),
          c: limits({ minPow: 23 }),
          d: limits({ minPow: 22 }),
        }),
      ),
    ).toEqual([
      "warning: Relays with a low size limit",
      "warning: Relays that need too many spam checks",
      "notice: Relays that may not fit large updates",
      "notice: Relays with extra spam checks",
    ]);
  });

  it("applies the relay count limits at their edges", () => {
    const many = (count: number, prefix = "r") =>
      list(...Array.from({ length: count }, (_, i) => `${prefix}${i}`));
    expect(titles(many(4), null)).toEqual([]);
    expect(titles(many(5), null)).toEqual(["notice: Too many inbox relays"]);
    expect(titles(many(11), null)).toContain("warning: Too many inbox relays");
    expect(titles(null, many(8))).toEqual([]);
    expect(titles(null, many(9))).toEqual(["notice: Too many relays"]);
    expect(titles(null, many(17))).toEqual(["warning: Too many relays"]);
    expect(titles(list("a"), null)).toEqual(["notice: Only one inbox relay"]);
  });
});
