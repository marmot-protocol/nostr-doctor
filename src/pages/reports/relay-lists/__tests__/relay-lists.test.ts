import type { NostrEvent } from "applesauce-core/helpers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RelayCheck, RelayChecks } from "../../../../lib/relays/health.ts";
import type { RelayWarning } from "../../../../lib/relays/warnings.ts";
import { relayListsOutcome } from "../outcome.ts";
import { changedElsewhere, stoppedAnswering } from "../use-list-edits.ts";

const publish = vi.hoisted(() => vi.fn());
vi.mock("../../../../lib/relay.ts", () => ({
  DEFAULT_RELAYS: ["wss://default.example/"],
  LOOKUP_RELAYS: ["wss://lookup.example/"],
  pool: { publish },
}));
const { publishReportEvent } =
  await import("../../../../lib/deletion-relays.ts");

const event = (
  id: string,
  created_at: number,
  extra: Partial<NostrEvent> = {},
) =>
  ({
    id,
    created_at,
    kind: 10050,
    tags: [],
    content: "",
    pubkey: "a".repeat(64),
    sig: "",
    ...extra,
  }) as NostrEvent;

describe("changedElsewhere", () => {
  const seen = event("seen", 100);

  it("accepts the list the edit was based on, or an older leftover copy", () => {
    expect(changedElsewhere(undefined, seen, [])).toBe(false);
    expect(changedElsewhere(seen, seen, [])).toBe(false);
    expect(changedElsewhere(event("old", 90), seen, [])).toBe(false);
  });

  it("stops when another device saved a list", () => {
    expect(changedElsewhere(event("new", 101), seen, [])).toBe(true);
    expect(changedElsewhere(event("tie", 100), seen, [])).toBe(true);
    expect(changedElsewhere(event("first", 1), undefined, [])).toBe(true);
  });

  it("recognizes an edit saved during this visit", () => {
    const own = event("own", 110);
    expect(changedElsewhere(own, seen, [own])).toBe(false);
    expect(changedElsewhere(event("new", 120), seen, [own])).toBe(true);
  });
});

describe("stoppedAnswering", () => {
  const url = "wss://own.example/";

  it("stops a save when a relay that answered the check goes silent", () => {
    expect(stoppedAnswering({ unanswered: [] }, { unanswered: [url] })).toBe(
      true,
    );
  });

  it("allows a save when only relays that never answered are silent", () => {
    expect(stoppedAnswering({ unanswered: [url] }, { unanswered: [url] })).toBe(
      false,
    );
    expect(stoppedAnswering({ unanswered: [url] }, { unanswered: [] })).toBe(
      false,
    );
  });
});

describe("relayListsOutcome", () => {
  const url = "wss://one.example";
  const healthy = { [url]: { state: "healthy" } as RelayCheck } as RelayChecks;
  const warning = (severity: RelayWarning["severity"], title: string) => ({
    severity,
    title,
    text: "",
    relays: [],
  });
  const outcome = (
    overrides: Partial<Parameters<typeof relayListsOutcome>[0]> = {},
  ) =>
    relayListsOutcome({
      warnings: [],
      checks: healthy,
      urls: [url],
      hasInbox: true,
      hasGeneral: true,
      canPublish: true,
      edited: false,
      isDraft: false,
      ...overrides,
    });

  it("is clean only when both lists exist and every relay was checked", () => {
    expect(outcome().status).toBe("clean");
    expect(outcome({ hasInbox: false }).status).toBe("warning");
    expect(outcome({ hasGeneral: false }).status).toBe("warning");
    expect(outcome({ canPublish: false }).summary).toContain("reading only");
    expect(outcome({ checks: {} }).summary).toContain("couldn't be checked");
  });

  it("does not call a list missing when too few relays answered", () => {
    expect(outcome({ hasInbox: null }).summary).toContain("Couldn't load");
  });

  it("counts a problem with the whole list next to a problem relay", () => {
    const tooMany = warning("warning", "Too many relays");
    const offline = { ...warning("warning", "Offline"), relays: [url] };
    expect(outcome({ warnings: [tooMany] }).summary).toBe("Too many relays");
    expect(outcome({ warnings: [offline] }).summary).toBe(
      "1 relay needs attention",
    );
    expect(outcome({ warnings: [offline, tooMany] }).summary).toBe(
      "2 relay problems found",
    );
  });

  it("puts problems before a saved edit and ignores suggestions", () => {
    const critical = warning("critical", "Nothing works");
    expect(outcome({ edited: true, warnings: [critical] })).toMatchObject({
      status: "error",
      summary: "Nothing works",
    });
    expect(outcome({ warnings: [warning("notice", "Tip.")] }).status).toBe(
      "clean",
    );
  });

  it("says waiting, not updated, while signed out", () => {
    expect(outcome({ edited: true }).summary).toContain("updated");
    expect(outcome({ edited: true, isDraft: true }).summary).toContain(
      "waiting",
    );
  });
});

describe("publishing a relay list", () => {
  beforeEach(() => {
    publish.mockReset();
    publish.mockImplementation(async (relays: string[]) =>
      relays.map((from) => ({ from, ok: true })),
    );
  });
  const targets = () => publish.mock.calls[0][0] as string[];

  it("also sends it to lookup relays and its own write relays", async () => {
    await publishReportEvent(
      event("list", 1, {
        kind: 10002,
        tags: [
          ["r", "wss://write.example", "write"],
          ["r", "wss://read.example", "read"],
          ["r", "wss://relay.nostr.band"],
        ],
      }),
      [
        "wss://old-outbox.example/",
        "wss://relay.nostr.band/",
        "ws://192.168.1.5/",
      ],
    );
    expect(targets()).toEqual(
      expect.arrayContaining([
        "wss://old-outbox.example/",
        "wss://default.example/",
        "wss://lookup.example/",
        "wss://write.example/",
      ]),
    );
    expect(targets().join()).not.toMatch(/read\.example|nostr\.band|192\.168/);
  });

  it("does not widen where other events go", async () => {
    await publishReportEvent(event("profile", 1, { kind: 0 }), []);
    expect(targets()).toEqual(["wss://default.example/"]);
  });

  it("fails when no relay accepts the change", async () => {
    publish.mockResolvedValue([
      { from: "wss://default.example/", ok: false, message: "blocked" },
    ]);
    await expect(publishReportEvent(event("list", 1))).rejects.toThrow(
      "No relay accepted",
    );
  });
});
