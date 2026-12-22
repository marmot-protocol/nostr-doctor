import type { SectionOutcome } from "./accordion-types.ts";
import type { KeyPackagesState } from "./key-packages/loader.ts";
import {
  isFreshPackage,
  type CurrentKeyPackage,
} from "./marmot-diagnostics.ts";

/** A usable package that still has something worth improving or rechecking. */
export function keyPackageNeedsAttention(pkg: CurrentKeyPackage): boolean {
  return (
    pkg.status !== "valid" ||
    !!pkg.mls?.checks.some((check) => check.status === "warning")
  );
}

const UNUSABLE = ["malformed", "unsupported-mls", "invalid-mls"];
const EXPIRED = ["expired", "relay-expired"];

export function keyPackageOutcome(
  state: KeyPackagesState,
  now = Math.floor(Date.now() / 1000),
): SectionOutcome {
  const { currentPackages, devices } = state;
  const incomplete = state.incompleteRelays.length > 0;
  if (!currentPackages.length)
    return {
      status: incomplete ? "warning" : "notfound",
      summary: "No devices found",
    };

  // Older versions of a slot are history, and the rest did not become a device.
  const others = currentPackages.filter(
    (pkg) => !pkg.selected && !pkg.superseded,
  );
  const unusable = others.filter((pkg) => UNUSABLE.includes(pkg.status));
  const expired = others.filter((pkg) => EXPIRED.includes(pkg.status));
  const unverified = others.filter(
    (pkg) =>
      pkg.status !== "deletion-requested" &&
      !unusable.includes(pkg) &&
      !expired.includes(pkg),
  );
  const fresh = devices.filter((device) => device.fresh);
  const usable = fresh.filter((device) => device.withinInviteLimit);

  if (!usable.length) {
    // More packages may exist on relays that did not answer.
    const unusableStatus = incomplete ? "warning" : "error";
    if (devices.length && unverified.some((pkg) => isFreshPackage(pkg, now)))
      return {
        status: "warning",
        summary: "Couldn't verify the most recent devices",
      };
    if (devices.length)
      return {
        status: "warning",
        summary: "No device refreshed in 30 days",
      };
    if (unverified.length)
      return {
        status: "warning",
        summary: "Couldn't verify any device",
      };
    if (expired.length)
      return {
        status: unusableStatus,
        summary: "Device invites have expired",
      };
    if (unusable.length)
      return {
        status: unusableStatus,
        summary: "No usable device invites",
      };
    return {
      status: "warning",
      summary: "Device invites were removed",
    };
  }

  const ready = usable.filter((device) => device.standard);
  if (!ready.length)
    return {
      status: "warning",
      summary: "Post-quantum chats only",
    };

  const attention =
    incomplete ||
    !state.nip65WriteRelays.length ||
    unusable.length > 0 ||
    unverified.length > 0 ||
    fresh.length > ready.length ||
    usable.some((device) => device.packages.some(keyPackageNeedsAttention));
  const old = devices.length - fresh.length + expired.length;
  return {
    status: attention ? "warning" : "clean",
    summary: [
      ready.length === 1
        ? "1 device ready for invites"
        : `${ready.length} devices ready for invites`,
      old ? `, ${old} not refreshed recently` : "",
    ].join(""),
  };
}
