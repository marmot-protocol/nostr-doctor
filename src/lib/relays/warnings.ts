// ---------------------------------------------------------------------------
// Relay list warnings, using the same rules and order as Marmot clients. An
// unknown fact never raises a warning.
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
  /** Only for problems with the whole list. The rest show beside each relay. */
  text?: string;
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

const sizeLimit = (check: RelayCheck | undefined) =>
  check?.limits?.maxEventBytes ?? Infinity;
const powOf = (check: RelayCheck | undefined) => check?.limits?.minPow ?? 0;
const isTooSmall = (check: RelayCheck | undefined) =>
  sizeLimit(check) < MIN_EVENT_BYTES;
export const isTight = (check: RelayCheck | undefined) =>
  !isTooSmall(check) && sizeLimit(check) < ROOMY_EVENT_BYTES;
export const hasHighPow = (check: RelayCheck | undefined) =>
  powOf(check) >= HIGH_POW_BITS && powOf(check) <= MAX_POW_BITS;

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

const SEVERITY_ORDER: WarningSeverity[] = ["critical", "warning", "notice"];

export function relayWarnings({
  inbox,
  general,
  checks,
}: {
  /** null when no signed list is known. */
  inbox: RelayEntry[] | null;
  general: RelayEntry[] | null;
  checks: RelayChecks;
}): RelayWarning[] {
  const warnings: RelayWarning[] = [];
  const add = (
    severity: WarningSeverity,
    title: string,
    relays: string[],
    text?: string,
  ) => warnings.push({ severity, title, relays, text });

  const inboxUrls = (inbox ?? []).map((entry) => entry.url);
  const generalUrls = (general ?? []).map((entry) => entry.url);
  const allUrls = [...new Set([...inboxUrls, ...generalUrls])];
  const withState = (urls: string[], state: RelayCheck["state"]) =>
    urls.filter((url) => checks[url]?.state === state);
  const allowed = (urls: string[]) =>
    urls.filter((url) => checks[url]?.state !== "not-allowed");

  const inboxOffline = withState(inboxUrls, "offline");
  const inboxRefused = withState(inboxUrls, "not-allowed");
  const usableInbox = inboxUrls.filter(
    (url) => !inboxOffline.includes(url) && !inboxRefused.includes(url),
  );

  if (inbox && inboxUrls.length === 0) {
    add("critical", "No inbox relays", []);
  } else if (inbox && usableInbox.length === 0) {
    add(
      "critical",
      "No working inbox relays",
      inboxUrls,
      "People can't invite you to chats right now.",
    );
  } else if (inbox) {
    if (inboxRefused.length > 0)
      add("warning", "Inbox relays that can't be used", inboxRefused);
    if (inboxOffline.length > 0)
      add("warning", "Offline inbox relays", inboxOffline);
    const restricted = usableInbox.filter((url) =>
      restrictsSenders(checks[url]),
    );
    if (restricted.length > 0)
      add("warning", "Inbox relays that restrict senders", restricted);
  }

  const inboxSet = new Set(inboxUrls);
  const usable = allowed(allUrls);
  const matching = (test: (check: RelayCheck | undefined) => boolean) =>
    usable.filter((url) => test(checks[url]));
  const tooSmall = matching(isTooSmall);
  const tight = matching(isTight);
  if (tooSmall.length > 0)
    add("warning", "Relays with a low size limit", tooSmall);
  if (tight.length > 0)
    add("notice", "Relays that may not fit large updates", tight);

  const generalOffline = withState(generalUrls, "offline").filter(
    (url) => !inboxSet.has(url),
  );
  if (generalOffline.length > 0)
    add("warning", "Offline general relays", generalOffline);
  const generalRefused = withState(generalUrls, "not-allowed");
  if (generalRefused.length > 0)
    add("warning", "General relays that can't be used", generalRefused);

  const powTooHigh = matching((check) => powOf(check) > MAX_POW_BITS);
  const powHigh = matching(hasHighPow);
  if (powTooHigh.length > 0)
    add("warning", "Relays that need too many spam checks", powTooHigh);
  if (powHigh.length > 0)
    add("notice", "Relays with extra spam checks", powHigh);

  const inboxCount = allowed(inboxUrls).length;
  if (inboxCount > INBOX_RELAY_TARGET)
    add(
      inboxCount > 10 ? "warning" : "notice",
      "Too many inbox relays",
      [],
      `${inboxCount} inbox relays. ${INBOX_RELAY_TARGET} or fewer works best.`,
    );
  if (allUrls.length > TOTAL_RELAY_TARGET)
    add(
      allUrls.length > 16 ? "warning" : "notice",
      "Too many relays",
      [],
      `${allUrls.length} relays in total. ${TOTAL_RELAY_TARGET} or fewer works best.`,
    );
  if (inbox && usableInbox.length === 1)
    add(
      "notice",
      "Only one inbox relay",
      [],
      "Only one inbox relay. A second is a good backup.",
    );

  return warnings.sort(
    (a, b) =>
      SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity),
  );
}
