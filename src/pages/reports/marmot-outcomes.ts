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
      summary:
        "No invite packages found. Open White Noise or your Marmot app to publish one.",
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
        summary:
          "Couldn't verify the recent invite packages. The verified ones are over 30 days old.",
      };
    if (devices.length)
      return {
        status: "warning",
        summary:
          "No device was refreshed in the last 30 days. Open White Noise or your Marmot app to refresh.",
      };
    if (unverified.length)
      return {
        status: "warning",
        summary: "We could not verify the invite packages.",
      };
    if (expired.length)
      return {
        status: unusableStatus,
        summary:
          "Invite packages have expired. Open White Noise or your Marmot app to refresh.",
      };
    if (unusable.length)
      return {
        status: unusableStatus,
        summary:
          "No usable invite packages found. Update and open White Noise or your Marmot app.",
      };
    return {
      status: "warning",
      summary:
        "Invite packages were removed. Open White Noise or your Marmot app so people can invite this account again.",
    };
  }

  const ready = usable.filter((device) => device.standard);
  if (!ready.length)
    return {
      status: "warning",
      summary:
        "Post-quantum chats only. Open White Noise or your Marmot app to refresh.",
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
      usable.some((device) => device.postQuantum) ? ", post-quantum ready" : "",
      old ? `; ${old} more not refreshed recently` : "",
      attention ? "; some items need a look" : "",
    ].join(""),
  };
}
