import type { RelayCheck } from "../../../lib/relays/health.ts";
import { relayFault } from "../../../lib/relays/repair.ts";
import {
  formatBytes,
  formatDuration,
  hasHighPow,
  isTight,
} from "../../../lib/relays/warnings.ts";

export const displayRelay = (url: string) =>
  url.replace(/^wss:\/\//, "").replace(/^([^/]+)\/$/, "$1");

/** A badge, and why it says so when the badge alone is not enough. */
export function describeRelay(
  kind: number,
  check: RelayCheck | undefined,
  now: number,
): { label: string; color: string; note?: string } {
  const fault = relayFault(kind, check)?.reason;
  switch (check?.state) {
    case "offline":
      return {
        label: "Offline",
        color: "badge-error",
        note:
          check.offlineSince === undefined
            ? undefined
            : `Last seen ${formatDuration(now - check.offlineSince)} ago`,
      };
    case "not-allowed":
      return { label: "Can't be used", color: "badge-error", note: fault };
    case "unverified":
      return {
        label: "Couldn't check",
        color: "badge-ghost",
        note:
          check.monitoredAt === undefined
            ? "Your browser couldn't reach it. It may still work."
            : `Your browser couldn't reach it. Others reached it ${formatDuration(now - check.monitoredAt)} ago.`,
      };
    case "healthy": {
      if (fault)
        return { label: "Limited", color: "badge-warning", note: fault };
      const notes = [
        isTight(check) &&
          `Large updates may not fit (limit ${formatBytes(check.limits!.maxEventBytes!)})`,
        hasHighPow(check) && "Extra spam checks can slow sending",
      ].filter(Boolean);
      return notes.length > 0
        ? { label: "Limited", color: "badge-ghost", note: notes.join(". ") }
        : { label: "Working", color: "badge-success" };
    }
    default:
      return { label: "Checking", color: "badge-ghost" };
  }
}
