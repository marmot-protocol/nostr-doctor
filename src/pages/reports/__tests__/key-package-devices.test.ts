import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { User } from "applesauce-common/casts";
import { describe, expect, it } from "vitest";
import { getEventHash, type NostrEvent } from "applesauce-core/helpers/event";
import type { KeyPackageValidation } from "../../../lib/marmot/key-package-validation.ts";
import { validatePublicKeyPackage } from "../../../lib/marmot/key-package-validation.ts";
import {
  buildKeyPackageDeletion,
  buildSlotDeletion,
} from "../../../lib/marmot/key-package-deletion.ts";
import { deriveSuiteSlot } from "../../../lib/marmot/publication-slot.ts";
import {
  ACCOUNT,
  NOW as FIXTURE_NOW,
  fixture,
} from "../../../lib/marmot/__tests__/fixtures.ts";
import {
  groupKeyPackageDevices,
  KEY_PACKAGE_FRESHNESS_SECONDS,
  planRemovals,
  slotsRemovedWith,
  summarizeCurrentPackages,
} from "../marmot-diagnostics.ts";
import { keyPackageOutcome } from "../marmot-outcomes.ts";
import { ReportContent } from "../key-packages/page.tsx";

const PUBKEY = "a".repeat(64);
const RELAY = "wss://a.example";
const NOW = 1_800_000_000;
const PQ = 0x20;
const slotOf = (n: number) => n.toString(16).padStart(64, "0");
const PRIMARY = "11".repeat(32);
const DERIVED = deriveSuiteSlot(PRIMARY, PQ)!;

type Spec = {
  slot: string;
  suite?: number;
  supports?: number[];
  createdAt?: number;
  /** undefined leaves the check unfinished. */
  result?: Partial<KeyPackageValidation> | null;
  tags?: string[][];
};

function signed(kind: number, createdAt: number, tags: string[][]): NostrEvent {
  const unsigned = {
    kind,
    created_at: createdAt,
    tags,
    content: kind === 5 ? "" : "AQIDBA==",
    pubkey: PUBKEY,
  };
  return { ...unsigned, id: getEventHash(unsigned), sig: "0".repeat(128) };
}

/** Builds report state from already validated packages. */
function report(
  specs: Spec[],
  deletions: NostrEvent[] = [],
  incompleteRelays: string[] = [],
) {
  const validations = new Map<string, KeyPackageValidation | undefined>();
  const events = specs.map((spec, index) => {
    const suite = spec.suite ?? 1;
    const event = signed(30443, spec.createdAt ?? NOW - 100, [
      ["d", spec.slot],
      ["mls_protocol_version", "1.0"],
      ["mls_ciphersuite", `0x${suite.toString(16).padStart(4, "0")}`],
      ["i", index.toString(16).padStart(suite === PQ ? 96 : 64, "0")],
      ["mls_extensions", "0x0006"],
      ["mls_proposals", "0x0008"],
      ["app_components", "0x8009"],
      ...(spec.tags ?? []),
    ]);
    if (spec.result !== null)
      validations.set(event.id, {
        status: "valid",
        checks: [],
        ciphersuite: suite,
        supportedCiphersuites: spec.supports ?? [suite],
        ...spec.result,
      });
    return event;
  });
  const currentPackages = summarizeCurrentPackages(
    [
      {
        relayUrl: RELAY,
        events: [...events, ...deletions],
        error: false,
        complete: true,
      },
    ],
    [RELAY],
    PUBKEY,
    NOW,
    validations,
  );
  return {
    events,
    nip65WriteRelays: [RELAY],
    currentQueryRelays: [RELAY],
    incompleteRelays,
    currentPackages,
    devices: groupKeyPackageDevices(currentPackages, NOW),
  };
}
const primary = (more: Partial<Spec> = {}): Spec => ({
  slot: PRIMARY,
  supports: [1, PQ],
  ...more,
});
const secondary = (more: Partial<Spec> = {}): Spec => ({
  slot: DERIVED,
  suite: PQ,
  ...more,
});
const invalid = (id = "components", expired = false) =>
  ({
    status: "invalid",
    expired,
    checks: [{ id, label: "", status: "fail", detail: "" }],
  }) satisfies Partial<KeyPackageValidation>;
const deleteSlot = (slot: string, createdAt: number) =>
  signed(5, createdAt, [["a", `30443:${PUBKEY}:${slot}`]]);

describe("device pairing", () => {
  it("joins a derived slot to its primary as one post-quantum ready device", () => {
    const { devices } = report([secondary(), primary()]);
    expect(devices).toHaveLength(1);
    expect(devices[0].slot).toBe(PRIMARY);
    expect(devices[0].postQuantum).toBe(true);
    expect(devices[0].packages.map((p) => p.publicationSlot)).toEqual([
      PRIMARY,
      DERIVED,
    ]);
  });
  it("needs the primary leaf to list the suite", () => {
    const { devices } = report([primary({ supports: [1] }), secondary()]);
    expect(devices).toHaveLength(2);
  });
  it("needs the exact derived slot", () => {
    const { devices } = report([primary(), secondary({ slot: slotOf(5) })]);
    expect(devices).toHaveLength(2);
  });
  it("does not pair with an invalid, unverified or deleted primary", () => {
    for (const result of [invalid(), { status: "unverified" } as const, null]) {
      const { devices } = report([primary({ result }), secondary()]);
      expect(devices.map((d) => d.slot)).toEqual([DERIVED]);
    }
  });
  it("uses the newest valid package of each slot", () => {
    const { devices, events } = report([
      primary({ createdAt: NOW - 300, supports: [1] }),
      primary({ createdAt: NOW - 200 }),
      primary({ createdAt: NOW - 100, result: invalid() }),
      secondary(),
    ]);
    expect(devices).toHaveLength(1);
    expect(devices[0].packages[0].id).toBe(events[1].id);
  });
  it("pairs real packages from their signed data", async () => {
    const made = await Promise.all([
      fixture({ slot: PRIMARY, supportedSuites: [1, PQ], lastResort: true }),
      fixture({ slot: DERIVED, suite: PQ, supportedSuites: [1, PQ] }),
    ]);
    const validations = new Map<string, KeyPackageValidation>();
    for (const { event } of made)
      validations.set(
        event.id,
        await validatePublicKeyPackage(event, ACCOUNT, FIXTURE_NOW),
      );
    const currentPackages = summarizeCurrentPackages(
      [
        {
          relayUrl: RELAY,
          events: made.map(({ event }) => event),
          error: false,
          complete: true,
        },
      ],
      [RELAY],
      ACCOUNT,
      FIXTURE_NOW,
      validations,
    );
    const devices = groupKeyPackageDevices(currentPackages, FIXTURE_NOW);
    expect(devices).toHaveLength(1);
    expect(
      keyPackageOutcome({
        nip65WriteRelays: [RELAY],
        currentQueryRelays: [RELAY],
        incompleteRelays: [],
        currentPackages,
        devices,
      }),
    ).toEqual({
      status: "clean",
      summary: "1 device ready for invites",
    });
  });
});

describe("freshness and the device limit", () => {
  const edge = NOW - KEY_PACKAGE_FRESHNESS_SECONDS;
  it("counts a package as fresh through exactly 30 days", () => {
    expect(report([primary({ createdAt: edge })]).devices[0].fresh).toBe(true);
    expect(report([primary({ createdAt: edge - 1 })]).devices[0].fresh).toBe(
      false,
    );
  });
  it("stays fresh through either package, but is post-quantum ready only with a fresh one", () => {
    const [device] = report([
      primary(),
      secondary({ createdAt: edge - 1 }),
    ]).devices;
    expect(device.fresh).toBe(true);
    expect(device.standard).toBe(true);
    expect(device.postQuantum).toBe(false);
  });
  it("does not call a device ready without a fresh classical package", () => {
    for (const specs of [
      [secondary()],
      [primary({ createdAt: edge - 1 }), secondary()],
    ]) {
      const state = report(specs);
      expect(state.devices[0]).toMatchObject({ fresh: true, standard: false });
      const { status, summary } = keyPackageOutcome(state, NOW);
      expect(status).toBe("warning");
      expect(summary).toContain("Post-quantum chats only");
    }
  });
  it("does not offer suites that Marmot groups never use", () => {
    const state = report([{ slot: PRIMARY, suite: 2 }]);
    expect(state.devices).toEqual([]);
    expect(state.currentPackages[0].status).toBe("unsupported-mls");
  });
  it("keeps post-quantum-only devices from using up the invite limit", () => {
    const state = report([
      ...Array.from({ length: 20 }, (_, i) => ({
        slot: slotOf(i + 1),
        suite: PQ,
        createdAt: NOW - 1,
      })),
      primary({ createdAt: NOW - 1000 }),
    ]);
    expect(state.devices[0]).toMatchObject({
      slot: PRIMARY,
      withinInviteLimit: true,
    });
    expect(keyPackageOutcome(state, NOW).summary).toContain("1 device ready");
  });
  it("limits an invite to 20 devices, newest first, counting pairs once", () => {
    const specs = Array.from({ length: 20 }, (_, i) => ({
      slot: slotOf(i + 1),
      createdAt: NOW - 1000 - i,
    }));
    const full = report([...specs, primary({ createdAt: NOW - 1 })]);
    expect(full.devices[0].slot).toBe(PRIMARY);
    expect(full.devices.filter((d) => d.withinInviteLimit)).toHaveLength(20);
    expect(full.devices.at(-1)?.slot).toBe(slotOf(20));
    expect(keyPackageOutcome(full).status).toBe("warning");
    const paired = report([...specs.slice(1), primary(), secondary()]);
    expect(paired.devices.every((d) => d.withinInviteLimit)).toBe(true);
  });
});

describe("deletion coverage", () => {
  const statuses = (deletedAt: number, slot = PRIMARY) =>
    report([primary(), secondary()], [deleteSlot(slot, deletedAt)])
      .currentPackages.filter((p) => p.status === "deletion-requested")
      .map((p) => p.publicationSlot)
      .sort();

  it("extends a primary slot request to its derived slot, up to the request time", () => {
    expect(statuses(NOW - 100)).toEqual([DERIVED, PRIMARY].sort());
    expect(statuses(NOW - 101)).toEqual([]);
  });
  it("does not extend a derived slot request to the primary", () => {
    expect(statuses(NOW, DERIVED)).toEqual([DERIVED]);
  });
  it("covers only what was published by then", () => {
    const { currentPackages, devices } = report(
      [primary({ createdAt: NOW - 300 }), secondary({ createdAt: NOW - 50 })],
      [deleteSlot(PRIMARY, NOW - 100)],
    );
    expect(
      currentPackages.find((p) => p.publicationSlot === PRIMARY)?.status,
    ).toBe("deletion-requested");
    expect(devices.map((d) => d.slot)).toEqual([DERIVED]);
  });
  it("does not treat a classical package in the derived slot as covered", () => {
    const { currentPackages } = report(
      [{ slot: DERIVED }],
      [deleteSlot(PRIMARY, NOW)],
    );
    expect(currentPackages[0].status).toBe("valid");
  });
});

describe("removing packages", () => {
  it("removes every derived slot with its device, even one that did not pair", () => {
    const { currentPackages } = report([
      primary({ supports: [1] }),
      secondary(),
      { slot: slotOf(7) },
    ]);
    expect(slotsRemovedWith(PRIMARY, currentPackages)).toEqual([
      PRIMARY,
      DERIVED,
    ]);
    expect(slotsRemovedWith(DERIVED, currentPackages)).toEqual([DERIVED]);
  });
  it("includes the derived slot a package supports when it was not found", () => {
    const { currentPackages } = report([primary()]);
    expect(slotsRemovedWith(PRIMARY, currentPackages)).toEqual([
      PRIMARY,
      DERIVED,
    ]);
  });
  it("stays quick when requests name many packages", () => {
    const deletions = Array.from({ length: 60 }, (_, n) =>
      signed(
        5,
        NOW - n,
        Array.from({ length: 200 }, (_, i) => [
          "e",
          slotOf(n * 200 + i + 1_000),
        ]),
      ),
    );
    const start = performance.now();
    report(
      Array.from({ length: 60 }, (_, n) => ({ slot: slotOf(n + 1) })),
      deletions,
    );
    expect(performance.now() - start).toBeLessThan(5_000);
  });
  it("does not repeat packages a slot request already covers", () => {
    const { currentPackages, events } = report([
      primary(),
      secondary({ createdAt: NOW + 60 }),
      { slot: slotOf(7) },
      { slot: slotOf(8) },
    ]);
    const plan = planRemovals(
      [PRIMARY],
      new Set([events[0].id, events[2].id]),
      currentPackages,
      NOW,
    );
    expect(plan.slots).toEqual([PRIMARY, DERIVED]);
    // The later-dated derived package is beyond the reach of a slot request.
    expect(plan.ids.sort()).toEqual([events[1].id, events[2].id].sort());
  });
  it("names one slot per request", async () => {
    const { tags, kind } = await buildSlotDeletion(PUBKEY, PRIMARY);
    expect(kind).toBe(5);
    expect(tags.filter((t) => t[0] !== "client")).toEqual([
      ["a", `30443:${PUBKEY}:${PRIMARY}`],
      ["k", "30443"],
    ]);
  });
  it("names one exact package without deleting its slot", async () => {
    const id = "c".repeat(64);
    const { tags } = await buildKeyPackageDeletion(id);
    expect(tags.filter((t) => t[0] !== "client")).toEqual([
      ["e", id],
      ["k", "30443"],
    ]);
  });
});

describe("KeyPackage outcome", () => {
  const old = NOW - KEY_PACKAGE_FRESHNESS_SECONDS - 1;
  const outcome = (...args: Parameters<typeof report>) =>
    keyPackageOutcome(report(...args));

  it("is clean for a healthy last-resort package", () => {
    expect(
      outcome([
        primary({
          result: {
            lastResort: true,
            checks: [
              { id: "last-resort", label: "", status: "info", detail: "" },
            ],
          },
        }),
      ]),
    ).toEqual({ status: "clean", summary: "1 device ready for invites" });
  });
  it("mentions old extra devices without raising a warning", () => {
    expect(
      outcome([
        primary(),
        { slot: slotOf(2), createdAt: old },
        { slot: slotOf(3), result: invalid("lifetime", true) },
      ]),
    ).toEqual({
      status: "clean",
      summary: "1 device ready for invites, 2 not refreshed recently",
    });
  });
  it("tells stale packages from expired ones", () => {
    const stale = outcome([primary({ createdAt: old })]);
    expect(stale.status).toBe("warning");
    expect(stale.summary).toBe("No device refreshed in 30 days");
    const expired = outcome([primary({ result: invalid("lifetime", true) })]);
    expect(expired.status).toBe("error");
    expect(expired.summary).toContain("have expired");
  });
  it("does not call a package expired when something else is wrong too", () => {
    const { currentPackages } = report([
      primary({
        result: {
          ...invalid("lifetime", true),
          checks: [
            ...invalid("lifetime").checks,
            ...invalid("package-signature").checks,
          ],
        },
      }),
    ]);
    expect(currentPackages[0].status).toBe("invalid-mls");
  });
  it("says an unknown package could not be verified, not that it is broken", () => {
    const result = outcome([
      primary({
        suite: 0x21,
        result: {
          status: "unverified",
          checks: [
            { id: "cryptography", label: "", status: "unverified", detail: "" },
          ],
        },
      }),
    ]);
    expect(result.status).toBe("warning");
    expect(result.summary).toBe("Couldn't verify any device");
  });
  it("mentions recent packages it could not verify before old ones", () => {
    const state = report([
      primary({ createdAt: old }),
      { slot: slotOf(2), result: { status: "unverified" } },
    ]);
    expect(keyPackageOutcome(state, NOW).summary).toBe(
      "Couldn't verify the most recent devices",
    );
  });
  it("reports an unusable package as an error only when the search finished", () => {
    expect(outcome([primary({ result: invalid() })]).status).toBe("error");
    expect(outcome([primary({ result: invalid() })], [], [RELAY]).status).toBe(
      "warning",
    );
  });
  it("ignores older versions of a slot that works", () => {
    expect(
      outcome([primary(), primary({ createdAt: NOW - 200, result: invalid() })])
        .status,
    ).toBe("clean");
  });
  it("warns after everything was removed", () => {
    const result = outcome([primary()], [deleteSlot(PRIMARY, NOW)]);
    expect(result.status).toBe("warning");
    expect(result.summary).toContain("were removed");
  });
});

describe("KeyPackage page", () => {
  const render = (specs: Spec[], complete = true) =>
    renderState(report(specs), complete);
  const renderState = (data: ReturnType<typeof report>, complete = true) =>
    renderToStaticMarkup(
      createElement(ReportContent, {
        loaderState: { data, complete },
        subject: { pubkey: PUBKEY } as User,
        account: null,
        publish: async () => {},
        onDone: () => {},
        onContinue: () => {},
        isActive: true,
        isDoneSection: false,
      }),
    );

  it("shows a pair as one post-quantum ready device", () => {
    const html = render([primary(), secondary()]);
    expect(html).toContain("Device 1");
    expect(html).not.toContain("Device 2");
    expect(html).toContain("Post-quantum ready");
    expect(html).not.toContain("Other invite packages");
  });
  it("shows the publisher's app name as isolated plain text", () => {
    const html = render([
      primary({ tags: [["client", "<img src=x onerror=alert(1)>"]] }),
    ]);
    expect(html).toContain("<bdi>&lt;img src=x onerror=alert(1)&gt;</bdi>");
    expect(html).not.toContain("<img");
  });
  it("names the package a relay is missing", () => {
    const state = report([primary(), secondary()]);
    const pq = state.devices[0].packages.find(
      (pkg) => pkg.mls?.ciphersuite === PQ,
    )!;
    pq.missingFromRelays = ["wss://b.example"];
    const html = renderState(state);
    expect(html).toContain("Missing on some relays");
    expect(html.match(/>Missing on</g)).toHaveLength(1);
    expect(html).toContain("b.example");
  });
  it("separates packages that could not be verified from unusable ones", () => {
    const unknown = render([primary({ result: { status: "unverified" } })]);
    expect(unknown).toContain("Couldn&#x27;t verify");
    expect(unknown).not.toContain("Can&#x27;t be used");
    expect(render([primary({ result: invalid() })])).toContain(
      "Can&#x27;t be used",
    );
  });
  it("suggests opening the app when no device can be invited", () => {
    const next = "Open White Noise or another Marmot app.";
    expect(render([primary({ result: invalid() })])).toContain(next);
    expect(render([])).toContain(next);
    expect(render([primary()])).not.toContain(next);
  });
  it("waits for the search to end before judging unfinished checks", () => {
    const pending = [primary({ result: null })];
    expect(render(pending, false)).not.toContain("Check not finished");
    expect(render(pending)).toContain("Check not finished");
  });
});
