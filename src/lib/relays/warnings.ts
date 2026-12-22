// ---------------------------------------------------------------------------
// Relay list warnings, using the same rules, order and wording as Marmot
// clients. An unknown fact never raises a warning.
//
// Not covered: "an invitation relay refused access". Clients learn that by
// signing in to the relay, which this read-only check does not do.
// ---------------------------------------------------------------------------

import type { RelayCheck, RelayChecks } from "./health.ts";
import type { RelayEntry } from "./lists.ts";

export type WarningSeverity = "critical" | "warning" | "notice";
export type RelayWarning = {
  severity: WarningSeverity;
  title: string;
  text: string;
  relays: string[];
};

const KIB = 1024;
export const MIN_EVENT_BYTES = 128 * KIB;
export const ROOMY_EVENT_BYTES = 512 * KIB;
export const MAX_POW_BITS = 22;
export const HIGH_POW_BITS = 16;
export const INBOX_RELAY_TARGET = 4;
export const TOTAL_RELAY_TARGET = 8;
export const MIN_INBOX_RELAYS = 2;

export function restrictsSenders(check: RelayCheck | undefined): boolean {
  const limits = check?.limits;
  return Boolean(
    limits?.authRequired || limits?.paymentRequired || limits?.restrictedWrites,
  );
}

/** Rounds down, so a limit just under a threshold never reads as meeting it. */
export function formatBytes(bytes: number): string {
  const floor = (value: number) => Math.floor(value * 10) / 10;
  if (bytes < KIB) return `${bytes} bytes`;
  if (bytes < KIB * KIB) return `${floor(bytes / KIB)} KB`;
  return `${floor(bytes / KIB / KIB)} MB`;
}

export function formatDuration(seconds: number): string {
  const days = Math.floor(seconds / 86_400);
  if (days >= 60) return `${Math.floor(days / 30)} months`;
  if (days >= 2) return `${days} days`;
  const hours = Math.floor(seconds / 3600);
  if (hours < 1) return "less than an hour";
  return hours === 1 ? "1 hour" : `${hours} hours`;
}

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;
const SEVERITY_ORDER: WarningSeverity[] = ["critical", "warning", "notice"];

export function relayWarnings({
  inbox,
  general,
  checks,
  now,
}: {
  /** null when no signed list is known. */
  inbox: RelayEntry[] | null;
  general: RelayEntry[] | null;
  checks: RelayChecks;
  now: number;
}): RelayWarning[] {
  const warnings: RelayWarning[] = [];
  const add = (
    severity: WarningSeverity,
    title: string,
    text: string,
    relays: string[] = [],
  ) => warnings.push({ severity, title, text, relays });

  const inboxUrls = (inbox ?? []).map((entry) => entry.url);
  const generalUrls = (general ?? []).map((entry) => entry.url);
  const allUrls = [...new Set([...inboxUrls, ...generalUrls])];
  const withState = (urls: string[], state: RelayCheck["state"]) =>
    urls.filter((url) => checks[url]?.state === state);
  /** The shortest outage, so the claim holds for every relay counted. */
  const offlineFor = (urls: string[]) =>
    formatDuration(
      now - Math.max(...urls.map((url) => checks[url].offlineSince ?? now)),
    );
  const allowed = (urls: string[]) =>
    urls.filter((url) => checks[url]?.state !== "not-allowed");

  const inboxOffline = withState(inboxUrls, "offline");
  const inboxRefused = withState(inboxUrls, "not-allowed");
  const usableInbox = inboxUrls.filter(
    (url) => !inboxOffline.includes(url) && !inboxRefused.includes(url),
  );

  if (inbox && inboxUrls.length === 0) {
    add(
      "critical",
      "No invitation relays configured.",
      "Other people cannot send you chat invitations until you add at least one inbox relay.",
    );
  } else if (inbox && usableInbox.length === 0) {
    if (inboxOffline.length > 0)
      add(
        "critical",
        "No working invitation relays.",
        `None of your invitation relays are currently available (${inboxOffline.length} unreachable for over ${offlineFor(inboxOffline)}). Replace or add working relays so you don't miss invitations.`,
        inboxOffline,
      );
    else
      add(
        "critical",
        "Your invitation relays aren't working.",
        "None of your listed inbox relays can receive invitations right now. Replace them so people can reach you.",
        inboxUrls,
      );
  } else if (inbox) {
    if (inboxRefused.length > 0)
      add(
        "warning",
        "Unsupported invitation relay listed.",
        `${plural(inboxRefused.length, "inbox relay", "inbox relays")} cannot be used. Remove them so senders don't deliver invitations to dead addresses.`,
        inboxRefused,
      );
    if (inboxOffline.length > 0)
      add(
        "warning",
        "An invitation relay has been offline.",
        `${plural(inboxOffline.length, "inbox relay hasn't", "inbox relays haven't")} responded for ${offlineFor(inboxOffline)}. Consider removing them.`,
        inboxOffline,
      );
    const restricted = usableInbox.filter((url) =>
      restrictsSenders(checks[url]),
    );
    if (restricted.length > 0)
      add(
        "warning",
        "An invitation relay restricts senders.",
        `${plural(restricted.length, "inbox relay requires", "inbox relays require")} authentication, payment, or restricted access, which can block new people from inviting you.`,
        restricted,
      );
  }

  const inboxSet = new Set(inboxUrls);
  const byLimit = allowed(allUrls).filter(
    (url) => checks[url]?.limits?.maxEventBytes !== undefined,
  );
  const limitOf = (url: string) => checks[url].limits!.maxEventBytes!;
  const tooSmall = byLimit.filter((url) => limitOf(url) < MIN_EVENT_BYTES);
  const tight = byLimit.filter(
    (url) =>
      limitOf(url) >= MIN_EVENT_BYTES && limitOf(url) < ROOMY_EVENT_BYTES,
  );
  if (tooSmall.length > 0)
    add(
      "warning",
      "Relay size limit is too small.",
      `${plural(tooSmall.length, "relay limits", "relays limit")} events to ${formatBytes(Math.min(...tooSmall.map(limitOf)))} (at least ${formatBytes(MIN_EVENT_BYTES)} is recommended).${tooSmall.some((url) => inboxSet.has(url)) ? " Large chat invitations may not arrive." : ""}`,
      tooSmall,
    );
  if (tight.length > 0)
    add(
      "notice",
      "Limited relay size headroom.",
      `${plural(tight.length, "relay caps", "relays cap")} events at ${formatBytes(Math.min(...tight.map(limitOf)))} (${formatBytes(ROOMY_EVENT_BYTES)} or more is recommended for large updates).`,
      tight,
    );

  const generalOffline = withState(generalUrls, "offline").filter(
    (url) => !inboxSet.has(url),
  );
  if (generalOffline.length > 0)
    add(
      "warning",
      "A general relay has been offline.",
      `${plural(generalOffline.length, "relay in your general relay list hasn't", "relays in your general relay list haven't")} responded for ${offlineFor(generalOffline)}.`,
      generalOffline,
    );
  const generalRefused = withState(generalUrls, "not-allowed");
  if (generalRefused.length > 0)
    add(
      "warning",
      "Unsupported general relay listed.",
      `${plural(generalRefused.length, "relay", "relays")} in your general relay list cannot be used and slow down discovery.`,
      generalRefused,
    );

  const powOf = (url: string) => checks[url]?.limits?.minPow ?? 0;
  const powTooHigh = allowed(allUrls).filter(
    (url) => powOf(url) > MAX_POW_BITS,
  );
  const powHigh = allowed(allUrls).filter(
    (url) => powOf(url) >= HIGH_POW_BITS && powOf(url) <= MAX_POW_BITS,
  );
  if (powTooHigh.length > 0)
    add(
      "warning",
      "Relay requires unsupported spam protection.",
      `${plural(powTooHigh.length, "relay requires", "relays require")} more computational work (${Math.max(...powTooHigh.map(powOf))} bits, max supported ${MAX_POW_BITS}) than clients support.${powTooHigh.some((url) => inboxSet.has(url)) ? " Chat invitations sent there are blocked." : ""}`,
      powTooHigh,
    );
  if (powHigh.length > 0)
    add(
      "notice",
      "Relay requires high spam protection.",
      `${plural(powHigh.length, "relay requires", "relays require")} extra spam-protection work (${Math.max(...powHigh.map(powOf))} bits), which can slow down publishing on mobile devices.`,
      powHigh,
    );

  const inboxCount = allowed(inboxUrls).length;
  if (inboxCount > 10)
    add(
      "warning",
      "Too many invitation relays.",
      `You have ${inboxCount} inbox relays (recommended: ${INBOX_RELAY_TARGET} or fewer). Extra relays slow down sync and may be skipped by senders.`,
    );
  else if (inboxCount > INBOX_RELAY_TARGET)
    add(
      "notice",
      "Many invitation relays configured.",
      `You have ${inboxCount} inbox relays; keeping ${INBOX_RELAY_TARGET} or fewer improves battery life and reliability.`,
    );
  if (allUrls.length > 16)
    add(
      "warning",
      "Too many relays configured.",
      `Your account lists ${allUrls.length} relays (recommended: ${TOTAL_RELAY_TARGET} or fewer). Trimming unused relays improves startup speed and battery life.`,
    );
  else if (allUrls.length > TOTAL_RELAY_TARGET)
    add(
      "notice",
      "Large relay list.",
      `Your account lists ${allUrls.length} relays; keeping ${TOTAL_RELAY_TARGET} or fewer keeps connections fast and reliable.`,
    );
  if (inbox && usableInbox.length === 1)
    add(
      "notice",
      "Only one invitation relay configured.",
      "Adding a second inbox relay helps ensure you still receive invitations if one relay goes offline.",
      usableInbox,
    );

  return warnings.sort(
    (a, b) =>
      SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity),
  );
}
