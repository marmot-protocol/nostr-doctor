import {
  getDeleteAddressStrings,
  getDeleteIds,
} from "applesauce-core/helpers/delete";
import {
  getReplaceableAddress,
  getReplaceableIdentifier,
  type NostrEvent,
} from "applesauce-core/helpers/event";
import { getExpirationTimestamp } from "applesauce-core/helpers/expiration";
import type { KeyPackageValidation } from "../../lib/marmot/key-package-validation.ts";
import { deriveSuiteSlot } from "../../lib/marmot/publication-slot.ts";
import {
  CLASSICAL_SUITE,
  isMarmotSuite,
  POST_QUANTUM_SUITE,
  referenceHexLength,
} from "../../lib/marmot/suites.ts";

export const CURRENT_KEY_PACKAGE_KIND = 30443;
export const CURRENT_INBOX_RELAYS_KIND = 10050;
export const NIP65_RELAY_LIST_KIND = 10002;
export const GIFT_WRAP_KIND = 1059;
export const DELETE_EVENT_KIND = 5;
export const LEGACY_KEY_PACKAGE_KIND = 443;
export const LEGACY_KEY_PACKAGE_RELAYS_KIND = 10051;

/** A package published longer ago than this no longer counts as fresh. */
export const KEY_PACKAGE_FRESHNESS_SECONDS = 2_592_000;
/** Most devices of one account that a single invite can add. */
export const MAX_INVITED_DEVICES = 20;

export type RelayFetch = {
  relayUrl: string;
  events: NostrEvent[];
  error: boolean;
  complete: boolean;
  invalidEvents?: number;
  authRequired?: boolean;
};

export type CurrentPackageStatus =
  | "valid"
  | "invalid-mls"
  | "expired"
  | "deletion-requested"
  | "relay-expired"
  | "malformed"
  | "unsupported-mls"
  | "relay-unverified"
  | "partial-relay"
  | "unvalidated-mls";

export type CurrentKeyPackage = {
  id: string;
  event: NostrEvent;
  publicationSlot: string;
  client: string | null;
  createdAt: number;
  foundOnRelays: string[];
  missingFromRelays: string[];
  uncheckedRelays: string[];
  status: CurrentPackageStatus;
  detail: string;
  mls?: KeyPackageValidation;
  selected: boolean;
  /** Another publication in the same slot is newer, and this one is not used. */
  superseded: boolean;
};

/** One logical device: its primary slot and any suite slots paired with it,
 * or a single slot that pairs with nothing. */
export type KeyPackageDevice = {
  slot: string;
  packages: CurrentKeyPackage[];
  createdAt: number;
  fresh: boolean;
  /** Among the devices an invite may add at once. */
  withinInviteLimit: boolean;
  /** A fresh classical package, which every existing classical group needs. */
  standard: boolean;
  postQuantum: boolean;
};

function latestFirst(a: NostrEvent, b: NostrEvent): number {
  if (a.created_at !== b.created_at) return b.created_at - a.created_at;
  return a.id.localeCompare(b.id);
}

function tagValue(event: NostrEvent, name: string): string | null {
  return event.tags.find((tag) => tag[0] === name)?.[1] ?? null;
}

/** Self-reported display text. Out-of-profile tags count as no tag at all. */
function clientName(event: NostrEvent): string | null {
  const tags = event.tags.filter((tag) => tag[0] === "client");
  const name = tags[0]?.[1];
  if (tags.length !== 1 || !name || /\p{Surrogate}/u.test(name)) return null;
  return new TextEncoder().encode(name).length <= 64 ? name : null;
}

function hasCanonicalBase64(value: string): boolean {
  if (value.length === 0 || value.length % 4 === 1) return false;
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(value)) return false;
  try {
    const decoded = atob(value);
    return decoded.length > 0 && btoa(decoded) === value;
  } catch {
    return false;
  }
}

export function collapseCurrentReplacements(
  events: NostrEvent[],
): NostrEvent[] {
  const byAddress = new Map<string, NostrEvent>();

  for (const event of events) {
    const address = getReplaceableAddress(event);
    if (!address) continue;
    const existing = byAddress.get(address);
    if (!existing || latestFirst(event, existing) < 0) {
      byAddress.set(address, event);
    }
  }

  return [...byAddress.values()].sort(latestFirst);
}

const exactTargets = new WeakMap<NostrEvent, Set<string>>();

/** Event ids and addresses a request names, read once however often it is used. */
function deletionTargets(deletion: NostrEvent): Set<string> {
  let targets = exactTargets.get(deletion);
  if (!targets) {
    targets = new Set([
      ...getDeleteIds(deletion),
      ...getDeleteAddressStrings(deletion),
    ]);
    exactTargets.set(deletion, targets);
  }
  return targets;
}

const derivedTargets = new WeakMap<NostrEvent, Map<number, Set<string>>>();

/** Slots derived from every slot a request names. Requests are untrusted and
 * can name thousands, so each is hashed once per suite, not once per check. */
function derivedDeletionTargets(deletion: NostrEvent, suite: number) {
  const bySuite = derivedTargets.get(deletion) ?? new Map();
  derivedTargets.set(deletion, bySuite);
  let slots: Set<string> | undefined = bySuite.get(suite);
  if (!slots) {
    const prefix = `${CURRENT_KEY_PACKAGE_KIND}:${deletion.pubkey}:`;
    slots = new Set();
    for (const target of deletionTargets(deletion)) {
      if (!target.startsWith(prefix)) continue;
      const slot = deriveSuiteSlot(target.slice(prefix.length), suite);
      if (slot) slots.add(slot);
    }
    bySuite.set(suite, slots);
  }
  return slots;
}

/**
 * An address request for a primary slot also covers the slots derived from it,
 * so pass the decoded ciphersuite when it is known. Derivation is limited to
 * suites Doctor recognizes; others are covered when a request names their slot.
 */
export function deletionTargetsEvent(
  deletion: NostrEvent,
  event: NostrEvent,
  ciphersuite?: number,
): boolean {
  if (deletion.kind !== DELETE_EVENT_KIND || deletion.pubkey !== event.pubkey) {
    return false;
  }

  if (deletionTargets(deletion).has(event.id)) return true;
  const address = getReplaceableAddress(event);
  if (address === null || deletion.created_at < event.created_at) return false;
  if (deletionTargets(deletion).has(address)) return true;
  return (
    ciphersuite !== undefined &&
    ciphersuite !== CLASSICAL_SUITE &&
    referenceHexLength(ciphersuite) !== undefined &&
    derivedDeletionTargets(deletion, ciphersuite).has(
      getReplaceableIdentifier(event),
    )
  );
}

function validateCurrentMetadata(
  event: NostrEvent,
  expectedPubkey: string,
): {
  status: "malformed" | "unsupported-mls" | "unvalidated-mls";
  detail: string;
} {
  if (event.pubkey !== expectedPubkey) {
    return {
      status: "malformed",
      detail: "author does not match the diagnosed account",
    };
  }

  // Unlisted tags, including obsolete `encoding` and `relays`, are ignored.
  // https://github.com/marmot-protocol/marmot/blob/master/transports/nostr.md
  if (!hasCanonicalBase64(event.content)) {
    return {
      status: "malformed",
      detail: "content is not canonical padded base64",
    };
  }

  for (const name of ["d", "i", "mls_protocol_version"]) {
    const tags = event.tags.filter((tag) => tag[0] === name);
    if (tags.length !== 1 || tags[0].length !== 2 || !tags[0][1]) {
      return {
        status: "malformed",
        detail: `expected exactly one ${name} tag with one value`,
      };
    }
  }
  if (!/^[0-9a-f]{64}$/.test(getReplaceableIdentifier(event))) {
    return {
      status: "malformed",
      detail: "d must be a 32-byte lowercase hex publication slot",
    };
  }
  const idLists = new Map<string, string[]>();
  for (const name of [
    "mls_ciphersuite",
    "mls_extensions",
    "mls_proposals",
    "app_components",
  ]) {
    const tags = event.tags.filter((tag) => tag[0] === name);
    const ids = tags[0]?.slice(1) ?? [];
    if (
      tags.length !== 1 ||
      ids.length === 0 ||
      ids.some((id) => !/^0x[0-9a-f]{4}$/.test(id)) ||
      new Set(ids).size !== ids.length
    ) {
      return {
        status: "malformed",
        detail: `${name} must be one non-empty list of distinct canonical 16-bit ids`,
      };
    }
    idLists.set(name, ids);
  }
  if (!idLists.get("app_components")!.includes("0x8009")) {
    return {
      status: "malformed",
      detail:
        "missing required account-identity-proof.v2 component advertisement (0x8009)",
    };
  }
  const reference = tagValue(event, "i")!;
  const referenceLength = referenceHexLength(
    parseInt(idLists.get("mls_ciphersuite")![0], 16),
  );
  if (
    !/^(?:[0-9a-f]{2}){1,64}$/.test(reference) ||
    (referenceLength && reference.length !== referenceLength)
  ) {
    return {
      status: "malformed",
      detail: "i must be a lowercase hex KeyPackageRef of its suite's length",
    };
  }
  const protocolVersion = tagValue(event, "mls_protocol_version");
  if (
    protocolVersion !== "1.0" ||
    !idLists.get("mls_extensions")!.includes("0x0006") ||
    !idLists.get("mls_proposals")!.includes("0x0008")
  ) {
    return {
      status: "unsupported-mls",
      detail: "declarations do not support the current Marmot MLS baseline",
    };
  }

  return {
    status: "unvalidated-mls",
    detail:
      "public transport metadata is well formed; decoded MLS validation has not completed",
  };
}

export function summarizeCurrentPackages(
  fetches: RelayFetch[],
  expectedRelays: string[],
  expectedPubkey: string,
  now: number,
  validations: Map<string, KeyPackageValidation | undefined> = new Map(),
): CurrentKeyPackage[] {
  const currentEvents = fetches.flatMap((fetch) =>
    fetch.events.filter((event) => event.kind === CURRENT_KEY_PACKAGE_KIND),
  );
  const deletions = fetches.flatMap((fetch) =>
    fetch.events.filter((event) => event.kind === DELETE_EVENT_KIND),
  );

  const inventory = [
    ...new Map(currentEvents.map((event) => [event.id, event])).values(),
  ].sort(latestFirst);
  const packages: CurrentKeyPackage[] = inventory.map((event) => {
    const foundOnRelays = fetches
      .filter((fetch) =>
        fetch.events.some((candidate) => candidate.id === event.id),
      )
      .map((fetch) => fetch.relayUrl);
    const absentRelays = expectedRelays.filter(
      (relay) => !foundOnRelays.includes(relay),
    );
    const missingFromRelays = absentRelays.filter((relay) =>
      fetches.some(
        (fetch) =>
          fetch.relayUrl === relay &&
          fetch.complete &&
          !fetch.error &&
          !fetch.invalidEvents,
      ),
    );
    const uncheckedRelays = absentRelays.filter(
      (relay) => !missingFromRelays.includes(relay),
    );
    const validation = validateCurrentMetadata(event, expectedPubkey);
    const mls = validations.get(event.id);
    const expiration = getExpirationTimestamp(event);

    let status: CurrentPackageStatus = validation.status;
    let detail = validation.detail;
    if (validation.status === "unvalidated-mls" && mls) {
      status =
        mls.status === "invalid"
          ? mls.expired &&
            mls.checks.every(
              (check) => check.status !== "fail" || check.id === "lifetime",
            )
            ? "expired"
            : "invalid-mls"
          : mls.status === "valid"
            ? "valid"
            : "unvalidated-mls";
      detail =
        mls.status === "valid"
          ? "Public MLS package checks passed; private-key possession and Welcome processing still require the recipient's client."
          : (mls.checks.find(
              (check) =>
                check.status === "fail" || check.status === "unverified",
            )?.detail ?? detail);
      if (status === "valid" && !isMarmotSuite(mls.ciphersuite)) {
        status = "unsupported-mls";
        detail =
          "a valid MLS package, but Marmot groups do not use its ciphersuite";
      }
    }
    if (
      deletions.some((deletion) =>
        deletionTargetsEvent(deletion, event, mls?.ciphersuite),
      )
    ) {
      status = "deletion-requested";
      detail =
        "a signed kind 5 deletion request targets this publication; it is still retrievable on the listed relays";
    } else if (expiration !== undefined && expiration <= now) {
      status = "relay-expired";
      detail = `NIP-40 relay expiration ${expiration} has passed; the internal MLS lifetime is not validated`;
    } else if (
      (status === "valid" || status === "unvalidated-mls") &&
      missingFromRelays.length > 0
    ) {
      status = "partial-relay";
      detail = `missing from ${missingFromRelays.length} expected NIP-65 relay${missingFromRelays.length === 1 ? "" : "s"}`;
    } else if (
      (status === "valid" || status === "unvalidated-mls") &&
      uncheckedRelays.length > 0
    ) {
      status = "relay-unverified";
      detail = `retrieval could not be verified on ${uncheckedRelays.length} expected relay(s)`;
    }

    return {
      id: event.id,
      event,
      publicationSlot: getReplaceableIdentifier(event),
      client: clientName(event),
      createdAt: event.created_at,
      foundOnRelays,
      missingFromRelays,
      uncheckedRelays,
      status,
      detail,
      mls,
      selected: false,
      superseded: false,
    };
  });
  // Select the freshest VALID publication within a slot. Retain broken newer
  // revisions in the report instead of hiding them or letting them mask a usable one.
  const selectedSlots = new Set<string>();
  for (const pkg of packages) {
    if (
      pkg.mls?.status !== "valid" ||
      !["valid", "partial-relay", "relay-unverified"].includes(pkg.status)
    )
      continue;
    const address = getReplaceableAddress(pkg.event)!;
    if (!selectedSlots.has(address)) {
      pkg.selected = true;
      selectedSlots.add(address);
    }
  }
  const seenSlots = new Set<string>();
  for (const pkg of packages) {
    pkg.superseded = !pkg.selected && seenSlots.has(pkg.publicationSlot);
    seenSlots.add(pkg.publicationSlot);
  }
  return packages;
}

/** Invite ranking: single-use first, then newest, then lower KeyPackageRef. */
function byInviteRank(a: CurrentKeyPackage, b: CurrentKeyPackage): number {
  return (
    Number(a.mls?.lastResort ?? false) - Number(b.mls?.lastResort ?? false) ||
    b.createdAt - a.createdAt ||
    (a.mls?.keyPackageRef ?? "").localeCompare(b.mls?.keyPackageRef ?? "")
  );
}

/** Published recently enough for an invite to pick it. */
export const isFreshPackage = (pkg: CurrentKeyPackage, now: number) =>
  now - pkg.createdAt <= KEY_PACKAGE_FRESHNESS_SECONDS;

/** Group each slot's selected package into the devices an inviter would see. */
export function groupKeyPackageDevices(
  packages: CurrentKeyPackage[],
  now: number,
): KeyPackageDevice[] {
  const candidates = packages.filter((pkg) => pkg.selected);
  const groups = new Map<string, CurrentKeyPackage[]>();
  for (const pkg of candidates)
    if (pkg.mls?.ciphersuite === CLASSICAL_SUITE)
      groups.set(pkg.publicationSlot, [pkg]);
  const primaries = [...groups.values()].map(([primary]) => primary);
  const secondaries = candidates.filter(
    (pkg) => pkg.mls?.ciphersuite !== CLASSICAL_SUITE,
  );
  const primaryOf = new Map<string, string>();
  for (const suite of new Set(secondaries.map((pkg) => pkg.mls!.ciphersuite!)))
    for (const { mls, publicationSlot } of primaries)
      if (mls?.supportedCiphersuites?.includes(suite))
        primaryOf.set(
          `${suite}:${deriveSuiteSlot(publicationSlot, suite)}`,
          publicationSlot,
        );
  for (const pkg of secondaries) {
    const primary = primaryOf.get(
      `${pkg.mls!.ciphersuite}:${pkg.publicationSlot}`,
    );
    if (primary) groups.get(primary)!.push(pkg);
    else groups.set(pkg.publicationSlot, [pkg]);
  }

  return [...groups]
    .map(([slot, members]) => {
      const fresh = members.filter((pkg) => isFreshPackage(pkg, now));
      return {
        slot,
        members,
        fresh,
        standard: fresh.some((pkg) => pkg.mls?.ciphersuite === CLASSICAL_SUITE),
        best: [...(fresh.length ? fresh : members)].sort(byInviteRank)[0],
      };
    })
    .sort(
      (a, b) =>
        Number(b.fresh.length > 0) - Number(a.fresh.length > 0) ||
        // Standard chats skip the rest, which must not use up their places.
        Number(b.standard) - Number(a.standard) ||
        byInviteRank(a.best, b.best),
    )
    .map(({ slot, members, fresh, standard }, index) => ({
      slot,
      packages: members,
      createdAt: Math.max(...members.map((pkg) => pkg.createdAt)),
      fresh: fresh.length > 0,
      withinInviteLimit: index < MAX_INVITED_DEVICES,
      standard,
      postQuantum: fresh.some(
        (pkg) => pkg.mls?.ciphersuite === POST_QUANTUM_SUITE,
      ),
    }));
}

/**
 * Slots to delete with a device's slot. Requests that name only a primary slot
 * leave derived slots on relays, so each known derived slot is listed as well,
 * and so is one its primary package supports but no relay has shown us.
 */
export function slotsRemovedWith(
  slot: string,
  packages: CurrentKeyPackage[],
): string[] {
  const suites = new Set<number>();
  for (const { mls } of packages)
    if (mls?.ciphersuite !== undefined && mls.ciphersuite !== CLASSICAL_SUITE)
      suites.add(mls.ciphersuite);
  const bySuite = new Map(
    [...suites].map((suite) => [suite, deriveSuiteSlot(slot, suite)]),
  );
  const derived = packages
    .filter(
      ({ mls, publicationSlot }) =>
        mls?.ciphersuite !== undefined &&
        bySuite.get(mls.ciphersuite) === publicationSlot,
    )
    .map((pkg) => pkg.publicationSlot);
  const supported = packages.some(
    ({ mls, publicationSlot }) =>
      publicationSlot === slot &&
      mls?.ciphersuite === CLASSICAL_SUITE &&
      mls.supportedCiphersuites?.includes(POST_QUANTUM_SUITE),
  );
  const expected = supported && deriveSuiteSlot(slot, POST_QUANTUM_SUITE);
  return [...new Set([slot, ...derived, ...(expected ? [expected] : [])])];
}

/**
 * Turns chosen devices and single packages into one request per slot, plus
 * exact requests for packages no slot request covers. A slot request only
 * reaches packages dated up to `now`, so later-dated ones are named exactly.
 */
export function planRemovals(
  deviceSlots: Iterable<string>,
  packageIds: ReadonlySet<string>,
  packages: CurrentKeyPackage[],
  now: number,
): { slots: string[]; ids: string[] } {
  const slots = new Set(
    [...deviceSlots].flatMap((slot) => slotsRemovedWith(slot, packages)),
  );
  const ids = packages
    .filter((pkg) =>
      slots.has(pkg.publicationSlot)
        ? pkg.createdAt > now
        : packageIds.has(pkg.id),
    )
    .map((pkg) => pkg.id);
  return { slots: [...slots], ids };
}

/** Validate before connection normalization; signed relay metadata is never rewritten. */
export function isMarmotRelayUrl(value: string): boolean {
  if (
    new TextEncoder().encode(value).length > 512 ||
    value !== value.trim() ||
    [...value].some((char) => {
      const code = char.codePointAt(0)!;
      return code <= 32 || code === 127 || (code >= 0xd800 && code <= 0xdfff);
    }) ||
    value.includes("\\")
  )
    return false;
  try {
    const url = new URL(value);
    return (
      /^wss?:\/\//i.test(value) &&
      (url.protocol === "wss:" || url.protocol === "ws:") &&
      !!url.hostname &&
      !url.username &&
      !url.password &&
      !value.includes("#")
    );
  } catch {
    return false;
  }
}

export function readRelayList(event: NostrEvent) {
  const urls: string[] = [];
  const invalidUrls: string[] = [];
  for (const tag of event.tags) {
    if (tag[0] !== (event.kind === NIP65_RELAY_LIST_KIND ? "r" : "relay"))
      continue;
    const url = tag[1] ?? "";
    if (!isMarmotRelayUrl(url)) {
      invalidUrls.push(url);
      continue;
    }
    if (
      event.kind === NIP65_RELAY_LIST_KIND &&
      tag[2] !== undefined &&
      tag[2] !== "write"
    )
      continue;
    if (!urls.includes(url)) urls.push(url);
  }
  return { urls, invalidUrls };
}
