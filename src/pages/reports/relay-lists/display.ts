import type { RelayCheck } from "../../../lib/relays/health.ts";
import { formatDuration } from "../../../lib/relays/warnings.ts";

export const displayRelay = (url: string) => url.replace(/^wss:\/\//, "");

export function stateBadge(check: RelayCheck | undefined): {
  label: string;
  color: string;
} {
  switch (check?.state) {
    case "healthy":
      return { label: "Working", color: "badge-success" };
    case "offline":
      return { label: "Offline", color: "badge-error" };
    case "not-allowed":
      return { label: "Can't be used", color: "badge-error" };
    case "unverified":
      return { label: "Couldn't check", color: "badge-ghost" };
    default:
      return { label: "Checking", color: "badge-ghost" };
  }
}

/** Why the badge says so, when the badge alone is not enough. */
export function stateNote(
  check: RelayCheck | undefined,
  now: number,
): string | null {
  if (check?.state === "offline")
    return `Relay monitors last reached it ${formatDuration(now - (check.offlineSince ?? now))} ago.`;
  if (check?.monitoredAt !== undefined)
    return `Your browser couldn't connect. Relay monitors reached it ${formatDuration(now - check.monitoredAt)} ago.`;
  if (check?.state === "unverified")
    return "Your browser couldn't connect. The relay may still be fine.";
  return null;
}
