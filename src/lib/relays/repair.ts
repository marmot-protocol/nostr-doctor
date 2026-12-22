// ---------------------------------------------------------------------------
// Relay list edits. Every edit, suggested or manual, is a proposal the user
// reviews before anything is signed.
//
// Kept tags are copied untouched: order, spelling, markers, tags from other
// apps and the event content all survive.
// ---------------------------------------------------------------------------

import type { EventTemplate, NostrEvent } from "applesauce-core/helpers";
import type { RelayCheck, RelayChecks } from "./health.ts";
import {
  GENERAL_LIST_KIND,
  INBOX_LIST_KIND,
  parseRelayTag,
  relayEntries,
  type RelayEntry,
} from "./lists.ts";
import {
  formatBytes,
  HIGH_POW_BITS,
  INBOX_RELAY_TARGET,
  MAX_POW_BITS,
  MIN_EVENT_BYTES,
  MIN_INBOX_RELAYS,
  restrictsSenders,
  ROOMY_EVENT_BYTES,
  TOTAL_RELAY_TARGET,
} from "./warnings.ts";

export type ProposalEntry = { url: string; reason: string };
export type ListProposal = {
  kind: number;
  /** The signed event this was computed from; null when creating a list. */
  base: NostrEvent | null;
  tags: string[][];
  removing: ProposalEntry[];
  adding: ProposalEntry[];
  keeping: string[];
};

type Fault = { reason: string; tier: number; rank: number };

/** Why this relay should leave this list, or null when it can stay. */
export function relayFault(
  kind: number,
  check: RelayCheck | undefined,
): Fault | null {
  if (!check) return null;
  if (check.policy === "retired")
    return { reason: "Shut down", tier: 0, rank: 0 };
  if (check.policy === "invalid")
    return { reason: "Not a valid relay address", tier: 1, rank: 0 };
  if (check.policy === "unsafe")
    return { reason: "Not a secure public address", tier: 2, rank: 0 };
  if (check.state === "offline")
    return { reason: "Offline", tier: 3, rank: check.offlineSince ?? 0 };
  const limits = check.limits;
  if (
    limits?.maxEventBytes !== undefined &&
    limits.maxEventBytes < MIN_EVENT_BYTES
  )
    return {
      reason: `Only accepts items up to ${formatBytes(limits.maxEventBytes)}`,
      tier: 4,
      rank: limits.maxEventBytes,
    };
  if (kind === INBOX_LIST_KIND && limits && restrictsSenders(check)) {
    if (limits.paymentRequired)
      return { reason: "Senders have to pay", tier: 5, rank: 0 };
    if (limits.restrictedWrites)
      return { reason: "Only accepts some senders", tier: 5, rank: 1 };
    return { reason: "Senders have to sign in", tier: 5, rank: 2 };
  }
  if ((limits?.minPow ?? 0) > MAX_POW_BITS)
    return {
      reason: "Requires more spam protection than apps support",
      tier: 6,
      rank: -limits!.minPow!,
    };
  return null;
}

/** Sorts the relays that should be trimmed first to the front. */
function trimOrder(checks: RelayChecks) {
  const key = (url: string) => {
    const check = checks[url];
    const bytes = check?.limits?.maxEventBytes ?? Infinity;
    const pow = check?.limits?.minPow ?? 0;
    return [
      bytes < ROOMY_EVENT_BYTES ? bytes : Infinity,
      pow >= HIGH_POW_BITS ? -pow : 0,
      check?.state === "healthy" ? 1 : 0,
    ];
  };
  return (a: string, b: string) => {
    const [left, right] = [key(a), key(b)];
    const index = left.findIndex((value, i) => value !== right[i]);
    if (index >= 0) return left[index] < right[index] ? -1 : 1;
    return a < b ? 1 : a > b ? -1 : 0;
  };
}

/** Build the edited list. Removals match every spelling of the same relay. */
export function editList(
  kind: number,
  base: NostrEvent | null,
  removing: ProposalEntry[],
  adding: (ProposalEntry & { marker?: "read" | "write" })[],
): ListProposal {
  const removed = new Set(removing.map((entry) => entry.url));
  const kept = (base?.tags ?? []).filter((tag) => {
    const entry = parseRelayTag(kind, tag);
    return !entry || !removed.has(entry.url);
  });
  const added = adding.map(({ url, marker }) =>
    kind !== GENERAL_LIST_KIND
      ? ["relay", url]
      : marker
        ? ["r", url, marker]
        : ["r", url],
  );
  return {
    kind,
    base,
    tags: [...kept, ...added],
    removing,
    adding: adding.map(({ url, reason }) => ({ url, reason })),
    keeping: relayEntries(kind, kept).map((entry) => entry.url),
  };
}

function planList({
  kind,
  base,
  checks,
  replacements,
  max,
  protectedUrls = [],
}: {
  kind: number;
  base: NostrEvent | null;
  checks: RelayChecks;
  replacements: string[];
  max: number;
  /** Relays another list keeps anyway, so trimming them saves nothing. */
  protectedUrls?: string[];
}): ListProposal | "manual" {
  const entries = relayEntries(kind, base?.tags ?? []);
  const faults = new Map(
    entries.flatMap((entry) => {
      const fault = relayFault(kind, checks[entry.url]);
      return fault ? [[entry.url, fault] as const] : [];
    }),
  );
  const available = replacements.filter(
    (url) => checks[url]?.state === "healthy" && !relayFault(kind, checks[url]),
  );
  const removing: ProposalEntry[] = [...faults]
    .sort(([, a], [, b]) => a.tier - b.tier || a.rank - b.rank)
    .map(([url, fault]) => ({ url, reason: fault.reason }));
  let kept = entries.filter((entry) => !faults.has(entry.url));

  const lastWith = (role: "read" | "write", entry: RelayEntry) =>
    entry[role] && kept.filter((other) => other[role]).length === 1;
  const order = trimOrder(checks);
  for (const entry of [...kept].sort((a, b) => order(a.url, b.url))) {
    if (kept.length <= max) break;
    if (
      protectedUrls.includes(entry.url) ||
      lastWith("read", entry) ||
      lastWith("write", entry)
    )
      continue;
    kept = kept.filter((other) => other !== entry);
    removing.push({ url: entry.url, reason: "More relays than recommended" });
  }

  const adding: (ProposalEntry & { marker?: "read" | "write" })[] = [];
  const reason = removing.length > 0 ? "Replacement" : "Backup relay";
  const fresh = available.filter(
    (url) => !kept.some((entry) => entry.url === url),
  );
  const min = kind === INBOX_LIST_KIND ? MIN_INBOX_RELAYS : 1;
  // A list that only reads must not start publishing, and the other way round.
  const marker =
    kind !== GENERAL_LIST_KIND || entries.length === 0
      ? undefined
      : !entries.some((entry) => entry.write)
        ? "read"
        : !entries.some((entry) => entry.read)
          ? "write"
          : undefined;
  while (kept.length + adding.length < min && fresh.length > 0)
    adding.push({
      url: fresh.shift()!,
      reason: marker === "read" ? "Replacement, for reading only" : reason,
      marker,
    });
  if (kept.length + adding.length < min) return "manual";

  if (kind === GENERAL_LIST_KIND && adding.length === 0) {
    const missing = (["read", "write"] as const).filter(
      (role) =>
        entries.some((entry) => entry[role]) &&
        !kept.some((entry) => entry[role]),
    );
    if (missing.length > 0) {
      const url = fresh.shift();
      if (!url) return "manual";
      adding.push({ url, reason, marker: missing[0] });
    }
  }
  return editList(kind, base, removing, adding);
}

export type RepairPlan = {
  /** Changed lists only. */
  proposals: ListProposal[];
  /** Lists with problems that need a person to pick relays. */
  manual: number[];
};

const FUTURE_SKEW_SECONDS = 300;

export function planRepair({
  inbox,
  general,
  createInbox,
  checks,
  replacements,
  trim,
  now,
}: {
  inbox: NostrEvent | null;
  general: NostrEvent | null;
  /** Relays were asked and none has an inbox list. */
  createInbox: boolean;
  checks: RelayChecks;
  replacements: string[];
  /** Also cut healthy relays down to the recommended count. */
  trim: boolean;
  now: number;
}): RepairPlan {
  const plan: RepairPlan = { proposals: [], manual: [] };
  let inboxUrls = inbox
    ? relayEntries(INBOX_LIST_KIND, inbox.tags).map((entry) => entry.url)
    : [];

  const record = (kind: number, result: ListProposal | "manual") => {
    if (result === "manual") plan.manual.push(kind);
    else if (result.removing.length + result.adding.length > 0)
      plan.proposals.push(result);
    return result;
  };
  // A list dated in the future cannot be replaced reliably.
  const editable = (event: NostrEvent) =>
    event.created_at <= now + FUTURE_SKEW_SECONDS;

  if (inbox || createInbox) {
    const result = record(
      INBOX_LIST_KIND,
      inbox && !editable(inbox)
        ? "manual"
        : planList({
            kind: INBOX_LIST_KIND,
            base: inbox,
            checks,
            replacements,
            max: trim ? INBOX_RELAY_TARGET : Infinity,
          }),
    );
    if (result !== "manual")
      inboxUrls = [
        ...result.keeping,
        ...result.adding.map((entry) => entry.url),
      ];
  }
  if (general && relayEntries(GENERAL_LIST_KIND, general.tags).length > 0) {
    const entries = relayEntries(GENERAL_LIST_KIND, general.tags);
    const shared = entries.filter((entry) => inboxUrls.includes(entry.url));
    // The target counts each relay once across both lists.
    const max = trim
      ? Math.max(1, TOTAL_RELAY_TARGET - inboxUrls.length + shared.length)
      : Infinity;
    record(
      GENERAL_LIST_KIND,
      editable(general)
        ? planList({
            kind: GENERAL_LIST_KIND,
            base: general,
            checks,
            replacements,
            max,
            protectedUrls: shared.map((entry) => entry.url),
          })
        : "manual",
    );
  }
  return plan;
}

export function proposalTemplate(
  proposal: ListProposal,
  now: number,
): EventTemplate {
  return {
    kind: proposal.kind,
    content: proposal.base?.content ?? "",
    tags: proposal.tags,
    created_at: Math.max(now, (proposal.base?.created_at ?? 0) + 1),
  };
}
