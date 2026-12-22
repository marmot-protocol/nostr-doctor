import type { NostrEvent } from "applesauce-core/helpers";
import { describe, expect, it, vi } from "vitest";
vi.mock("../../relay.ts", () => ({
  LOOKUP_RELAYS: [],
  DEFAULT_RELAYS: [],
  pool: {},
}));
vi.mock("../../store.ts", () => ({ eventLoader: vi.fn() }));
import type { RelayCheck, RelayChecks } from "../health.ts";
import { editList, planRepair, proposalTemplate } from "../repair.ts";

const NOW = 1_800_000_000;
const url = (name: string) => `wss://${name}.example`;
const event = (
  kind: number,
  tags: string[][],
  created_at = NOW - 100,
): NostrEvent => ({
  id: `${kind}`,
  pubkey: "p",
  sig: "s",
  kind,
  tags,
  created_at,
  content: "kept",
});
const inboxOf = (...names: string[]) =>
  event(
    10050,
    names.map((name) => ["relay", url(name)]),
  );
const healthy = { state: "healthy", policy: "allowed" } as const;
const offline = {
  state: "offline",
  policy: "allowed",
  offlineSince: NOW - 90_000,
} as const;
const checks = (entries: Record<string, Partial<RelayCheck>>): RelayChecks =>
  Object.fromEntries(
    Object.entries({ eu: {}, us: {}, ...entries }).map(([name, check]) => [
      url(name),
      { url: url(name), ...healthy, ...check },
    ]),
  );
const plan = (options: Partial<Parameters<typeof planRepair>[0]>) =>
  planRepair({
    inbox: null,
    general: null,
    createInbox: false,
    checks: checks({}),
    replacements: [url("eu"), url("us")],
    trim: false,
    now: NOW,
    ...options,
  });
const urls = (entries: { url: string }[]) => entries.map((entry) => entry.url);

describe("planRepair", () => {
  it("proposes nothing when every relay is fine or simply unverified", () => {
    expect(
      plan({
        inbox: inboxOf("a", "b"),
        checks: checks({ a: { state: "unverified" } }),
      }),
    ).toEqual({ proposals: [], manual: [] });
  });

  it("replaces dead inbox relays up to two working ones", () => {
    const [proposal] = plan({
      inbox: inboxOf("a", "b"),
      checks: checks({ a: offline }),
    }).proposals;
    expect(urls(proposal.removing)).toEqual([url("a")]);
    expect(urls(proposal.adding)).toEqual([url("eu")]);
    expect(proposal.keeping).toEqual([url("b")]);
    expect(proposal.tags).toEqual([
      ["relay", url("b")],
      ["relay", url("eu")],
    ]);
  });

  it("creates a missing inbox list only when asked to", () => {
    expect(plan({}).proposals).toEqual([]);
    const [proposal] = plan({ createInbox: true }).proposals;
    expect(proposal.base).toBeNull();
    expect(urls(proposal.adding)).toEqual([url("eu"), url("us")]);
  });

  it("asks for manual review when the replacements are down too", () => {
    const down = checks({
      a: offline,
      eu: offline,
      us: { state: "unverified" },
    });
    expect(plan({ inbox: inboxOf("a"), checks: down })).toEqual({
      proposals: [],
      manual: [10050],
    });
    expect(plan({ createInbox: true, checks: down }).manual).toEqual([10050]);
  });

  it("never replaces a list dated in the future", () => {
    expect(
      plan({
        inbox: event(10050, [["relay", url("a")]], NOW + 301),
        checks: checks({ a: offline }),
      }),
    ).toEqual({ proposals: [], manual: [10050] });
  });

  it("keeps tags it does not understand, in order", () => {
    const general = event(10002, [
      ["alt", "relays"],
      ["r", "wss://A.example/", "write"],
      ["r", url("dead")],
      ["r", url("b"), "read"],
      ["r", url("c"), "archive"],
    ]);
    const [proposal] = plan({
      general,
      checks: checks({ dead: offline }),
    }).proposals;
    expect(proposal.tags).toEqual([
      ["alt", "relays"],
      ["r", "wss://A.example/", "write"],
      ["r", url("b"), "read"],
      ["r", url("c"), "archive"],
    ]);
    expect(proposal.adding).toEqual([]);
  });

  it("restores a read or write role that a removal would lose", () => {
    const [proposal] = plan({
      general: event(10002, [
        ["r", url("dead"), "write"],
        ["r", url("b"), "read"],
      ]),
      checks: checks({ dead: offline }),
    }).proposals;
    expect(proposal.tags).toEqual([
      ["r", url("b"), "read"],
      ["r", url("eu"), "write"],
    ]);
  });

  it("keeps a read-only list read-only when it replaces a relay", () => {
    const [proposal] = plan({
      inbox: inboxOf("eu", "us"),
      general: event(10002, [["r", url("dead"), "read"]]),
      checks: checks({ dead: offline }),
    }).proposals;
    expect(proposal.tags.length).toBeGreaterThan(0);
    expect(proposal.tags.every((tag) => tag[2] === "read")).toBe(true);
  });

  it("treats sender restrictions as an inbox problem only", () => {
    const paid = checks({
      a: {
        limits: {
          authRequired: false,
          paymentRequired: true,
          restrictedWrites: false,
        },
      },
    });
    const result = plan({
      inbox: inboxOf("a", "b", "c"),
      general: event(10002, [["r", url("a")]]),
      checks: paid,
    });
    expect(result.proposals.map((proposal) => proposal.kind)).toEqual([10050]);
  });

  it("trims only on request, dropping the weakest relays first", () => {
    const inbox = inboxOf("a", "b", "c", "d", "e", "f");
    const known = checks({
      a: { state: "unverified" },
      b: {
        limits: {
          authRequired: false,
          paymentRequired: false,
          restrictedWrites: false,
          maxEventBytes: 200_000,
        },
      },
      c: {},
      d: {},
      e: {},
      f: {},
    });
    expect(plan({ inbox, checks: known }).proposals).toEqual([]);
    const [proposal] = plan({ inbox, checks: known, trim: true }).proposals;
    expect(urls(proposal.removing)).toEqual([url("b"), url("a")]);
  });

  it("counts a relay in both lists once and keeps the last write relay", () => {
    const names = Array.from({ length: 9 }, (_, i) => `r${i}`);
    const general = event(10002, [
      ...names.map((name) => ["r", url(name), "read"]),
      ["r", url("a")],
      ["r", url("z"), "write"],
    ]);
    const [proposal] = plan({
      inbox: inboxOf("a", "b"),
      general,
      trim: true,
    }).proposals;
    // Eight in total: a and b in the inbox list, plus six others here.
    expect(proposal.keeping).toHaveLength(7);
    expect(proposal.keeping).toContain(url("a"));
  });
});

describe("saving", () => {
  it("always produces a newer event and keeps the content", () => {
    const base = event(10050, [["relay", url("a")]], NOW + 60);
    const template = proposalTemplate(
      editList(10050, base, [], [{ url: url("b"), reason: "" }]),
      NOW,
    );
    expect(template).toEqual({
      kind: 10050,
      content: "kept",
      tags: [
        ["relay", url("a")],
        ["relay", url("b")],
      ],
      created_at: NOW + 61,
    });
  });
  it("removes every spelling of a relay", () => {
    const base = event(10002, [
      ["r", "wss://A.example/", "read"],
      ["r", url("a"), "write"],
      ["r", url("b")],
    ]);
    expect(
      editList(10002, base, [{ url: url("a"), reason: "" }], []).tags,
    ).toEqual([["r", url("b")]]);
  });
});
