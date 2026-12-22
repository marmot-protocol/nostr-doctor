import type { NostrEvent } from "applesauce-core/helpers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NOW, signed } from "../../../../lib/__tests__/signed-events.ts";
import {
  addCopy,
  newestCopies,
  NO_COPIES,
  type RelayCopies,
  type SendOutcome,
} from "../../../../lib/relay-copies.ts";
import {
  copiesOutcome,
  currentResults,
  followUpOutcome,
  isRetry,
  judgeCopies,
  sendOutcome,
  settleRelays,
} from "../verdict.ts";

const older = signed(0, NOW - 100);
const newest = signed(0, NOW - 50);

function relay(
  events: NostrEvent[],
  status: RelayCopies["status"] = "checked",
): RelayCopies {
  return { ...events.reduce(addCopy, NO_COPIES), status };
}

function verdictOf(...relays: RelayCopies[]) {
  const map = new Map(relays.map((r, i) => [`wss://${i}.example/`, r]));
  return judgeCopies(map, newestCopies(relays));
}

function judge(...relays: RelayCopies[]) {
  const verdict = verdictOf(...relays);
  return { ...verdict, outcome: copiesOutcome(verdict, true) };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW * 1000);
});
afterEach(() => vi.useRealTimers());

describe("judgeCopies", () => {
  it("does not accept an old copy as good enough", () => {
    expect(judge(relay([newest]), relay([older]))).toMatchObject({
      status: "needs-update",
      plan: [{ url: "wss://1.example/", events: [newest] }],
      outcome: { status: "skipped", summary: "1 relay not updated" },
    });
  });

  it("is clean only when every relay was checked", () => {
    expect(judge(relay([newest]), relay([newest]))).toMatchObject({
      status: "current",
      outcome: { status: "clean", summary: "2 relays up to date" },
    });
    expect(judge(relay([newest]), relay([], "failed"))).toMatchObject({
      status: "partial",
      plan: [],
      outcome: {
        status: "warning",
        summary: "1 up to date, 1 couldn't be checked",
      },
    });
  });

  it("is not clean when the account's relay list was not found", () => {
    const verdict = judgeCopies(
      new Map([["wss://a.example/", relay([newest])]]),
      newestCopies([relay([newest])]),
    );
    expect(copiesOutcome(verdict, false).status).toBe("warning");
  });

  it("tells nothing found from nothing checked", () => {
    expect(judge(relay([]), relay([], "failed")).status).toBe("none");
    expect(judge(relay([], "failed")).status).toBe("unreachable");
    expect(judge().status).toBe("unreachable");
  });

  it("leaves copies dated in the future alone", () => {
    const future = signed(0, NOW + 99_999);
    expect(judge(relay([future])).status).toBe("future");
    expect(judge(relay([future]), relay([newest]))).toMatchObject({
      status: "future",
      plan: [],
      outcome: { status: "warning" },
    });
  });

  it("counts a relay that never finished as unchecked", () => {
    const settled = settleRelays(
      new Map([["wss://a.example/", relay([], "checking")]]),
    );
    expect(settled.get("wss://a.example/")!.status).toBe("failed");
  });
});

describe("sendOutcome", () => {
  const answers = (...relays: SendOutcome[][]) =>
    new Map(
      relays.map((outcomes, i) => [
        `wss://${i}.example/`,
        outcomes.map((outcome) => ({ event: newest, outcome })),
      ]),
    );
  const covered = { unchecked: 0, hasFuture: false };
  const send = (...relays: SendOutcome[][]) =>
    sendOutcome(answers(...relays), covered, true);

  it("stays a warning while something could not be checked", () => {
    const sent = answers(["accepted"]);
    expect(sendOutcome(sent, { ...covered, unchecked: 2 }, true)).toEqual({
      status: "warning",
      summary: "1 relay updated, 2 couldn't be checked",
    });
    expect(
      sendOutcome(sent, { ...covered, hasFuture: true }, true).status,
    ).toBe("warning");
    expect(sendOutcome(sent, covered, false).status).toBe("warning");
  });

  it("ignores answers about replaced versions and relays off the list", () => {
    const relays = new Map([["wss://a.example/", relay([newest])]]);
    const about = (event: NostrEvent) => [
      { event, outcome: "accepted" as const },
    ];
    const results = new Map([
      ["wss://a.example/", [...about(older), ...about(newest)]],
      ["wss://gone.example/", about(newest)],
    ]);
    expect(currentResults(results, relays, new Map([[0, newest]]))).toEqual(
      new Map([["wss://a.example/", about(newest)]]),
    );
  });

  it("is fixed only when every relay accepted everything", () => {
    expect(send(["accepted"], ["accepted", "accepted"])).toEqual({
      status: "fixed",
      summary: "2 relays updated",
    });
  });

  it("reports a partial result as a warning", () => {
    expect(send(["accepted"], ["silent"], ["refused"])).toEqual({
      status: "warning",
      summary: "1 of 3 relays updated",
    });
    expect(send(["accepted", "refused"]).status).toBe("warning");
  });

  it("reports an error when nothing was accepted", () => {
    expect(send(["refused"], ["silent"]).status).toBe("error");
  });
});

describe("after a send", () => {
  const url = "wss://a.example/";
  const answered = new Map([
    [url, [{ event: newest, outcome: "silent" as const }]],
  ]);

  it("tells a retry from a relay or version that was never sent", () => {
    expect(isRetry([{ url, events: [newest] }], answered)).toBe(true);
    expect(isRetry([], answered)).toBe(true);
    expect(isRetry([{ url, events: [older, newest] }], answered)).toBe(false);
    expect(
      isRetry([{ url: "wss://b.example/", events: [newest] }], answered),
    ).toBe(false);
  });

  it("counts only the answers it is given", () => {
    const verdict = verdictOf(relay([newest]), relay([older]));
    const accepted = new Map([
      [url, [{ event: newest, outcome: "accepted" as const }]],
    ]);
    expect(followUpOutcome(verdict, true, accepted, false)).toEqual({
      status: "fixed",
      summary: "1 relay updated",
    });
  });
});

describe("followUpOutcome", () => {
  it("withdraws a good outcome when a relay needs an update", () => {
    const verdict = verdictOf(relay([newest]), relay([]));
    expect(followUpOutcome(verdict, true, null, true)).toEqual({
      status: "warning",
      summary:
        "Something changed since the check, so relays may need an update",
    });
    expect(followUpOutcome(verdict, true, null, false)).toBeNull();
  });

  it("withdraws a good outcome when a new relay cannot be checked", () => {
    const verdict = verdictOf(relay([newest]), relay([], "failed"));
    expect(followUpOutcome(verdict, true, null, true)).toMatchObject({
      status: "warning",
      summary: "1 up to date, 1 couldn't be checked",
    });
    expect(followUpOutcome(verdict, true, null, false)).toBeNull();
  });

  it("reports a clean result only when the relay list was found", () => {
    const verdict = verdictOf(relay([newest]));
    expect(followUpOutcome(verdict, true, null, false)?.status).toBe("clean");
    expect(followUpOutcome(verdict, false, null, false)).toBeNull();
  });
});
