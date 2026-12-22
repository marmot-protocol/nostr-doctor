import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  buildKeyPackageDeletion,
  buildSlotDeletion,
} from "../../../lib/marmot/key-package-deletion.ts";
import { hexId } from "../../../lib/marmot/encoding.ts";
import {
  keyPackageNeedsAttention,
  keyPackageOutcome,
} from "../marmot-outcomes.ts";
import {
  planRemovals,
  slotsRemovedWith,
  type CurrentKeyPackage,
  type KeyPackageDevice,
} from "../marmot-diagnostics.ts";
import { POST_QUANTUM_SUITE } from "../../../lib/marmot/suites.ts";
import type { SectionProps } from "../accordion-types.ts";
import type { KeyPackagesState } from "./loader.ts";
import type {
  KeyPackageValidation,
  ValidationCheck,
} from "../../../lib/marmot/key-package-validation.ts";

const CHECK_BADGES: Record<ValidationCheck["status"], [string, string]> = {
  pass: ["badge-success", "Passed"],
  info: ["badge-ghost", "Note"],
  warning: ["badge-warning", "Improve"],
  unverified: ["badge-ghost", "Could not verify"],
  fail: ["badge-error", "Failed"],
};

function CheckRow({ check }: { check: ValidationCheck }) {
  const [style, label] = CHECK_BADGES[check.status];
  return (
    <li className="flex flex-col gap-1 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`badge badge-xs ${style}`}>{label}</span>
        <span className="font-medium">{check.label}</span>
      </div>
      <p className="text-base-content/70">{check.detail}</p>
      {check.remedy && <p className="text-base-content/60">{check.remedy}</p>}
    </li>
  );
}

function CheckList({ checks }: { checks: ValidationCheck[] }) {
  return (
    <ul className="divide-y divide-base-200">
      {checks.map((check) => (
        <CheckRow key={check.id} check={check} />
      ))}
    </ul>
  );
}

function ValidationDetails({
  validation,
}: {
  validation: KeyPackageValidation;
}) {
  const passed = validation.checks.filter((check) => check.status === "pass");
  const rest = validation.checks.filter((check) => check.status !== "pass");
  return (
    <>
      <CheckList checks={rest} />
      {passed.length > 0 && (
        <details>
          <summary className="cursor-pointer font-medium">
            {passed.length === 1 ? "1 check" : `${passed.length} checks`} passed
          </summary>
          <CheckList checks={passed} />
        </details>
      )}
    </>
  );
}

function PackageDetails({ pkg }: { pkg: CurrentKeyPackage }) {
  const suite = pkg.mls?.ciphersuite;
  const facts: [string, string][] = [
    ["Status", pkg.detail],
    ["Slot", pkg.publicationSlot],
    ["Event", pkg.id],
    ["Published", formatDate(pkg.createdAt)],
    ["Found on", pkg.foundOnRelays.join(", ")],
  ];
  if (suite !== undefined) facts.splice(1, 0, ["Ciphersuite", hexId(suite)]);
  return (
    <div className="flex flex-col gap-2 text-xs">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {facts.map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="text-base-content/60">{name}</dt>
            <dd className="break-all">{value}</dd>
          </div>
        ))}
      </dl>
      {pkg.mls && <ValidationDetails validation={pkg.mls} />}
    </div>
  );
}

function TechnicalDetails({
  packages,
  open = false,
}: {
  packages: CurrentKeyPackage[];
  open?: boolean;
}) {
  return (
    <details className="text-xs" open={open}>
      <summary className="cursor-pointer text-base-content/60">
        Technical details
      </summary>
      <div className="mt-2 flex flex-col gap-4">
        {packages.map((pkg) => (
          <PackageDetails key={pkg.id} pkg={pkg} />
        ))}
      </div>
    </details>
  );
}

function formatDate(seconds: number): string {
  return new Date(seconds * 1000).toLocaleDateString();
}

/** The app name is whatever the publisher wrote, so it stays isolated text. */
function AppName({ packages }: { packages: CurrentKeyPackage[] }) {
  const name = packages.find((pkg) => pkg.client)?.client;
  if (!name) return null;
  return (
    <p className="text-xs text-base-content/60 break-words">
      App (self-reported): <bdi>{name}</bdi>
    </p>
  );
}

function RelayNotes({ packages }: { packages: CurrentKeyPackage[] }) {
  const unchecked = new Set(packages.flatMap((pkg) => pkg.uncheckedRelays));
  return (
    <>
      {packages
        .filter((pkg) => pkg.missingFromRelays.length > 0)
        .map((pkg) => (
          <p key={pkg.id} className="text-xs text-base-content/70 break-words">
            {pkg.mls?.ciphersuite === POST_QUANTUM_SUITE
              ? "This device's post-quantum invite package"
              : "This invite package"}{" "}
            is not on every relay this account publishes to (not found on{" "}
            {pkg.missingFromRelays.join(", ")}). People can still find it on the
            others.
          </p>
        ))}
      {unchecked.size > 0 && (
        <p className="text-xs text-base-content/70 break-words">
          We could not check these relays: {[...unchecked].join(", ")}.
        </p>
      )}
    </>
  );
}

function RemoveButton({
  label,
  queued,
  disabled,
  onToggle,
}: {
  label: string;
  queued: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      className={`btn btn-xs self-end ${queued ? "btn-warning" : "btn-ghost"}`}
      aria-pressed={queued}
      disabled={disabled}
      onClick={onToggle}
    >
      {queued ? "Will request removal (undo)" : label}
    </button>
  );
}

function Card({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-xl border border-base-200 bg-base-100 p-4 flex flex-col gap-2">
      {children}
    </div>
  );
}

function DeviceCard({
  device,
  number,
  linkedCount,
  queued,
  locked,
  onToggle,
}: {
  device: KeyPackageDevice;
  number: number;
  /** Other packages that removing this device also covers. */
  linkedCount: number;
  queued: boolean;
  /** Sending, or already sent, so the choice can no longer change. */
  locked: boolean;
  /** Absent when the section is only being reviewed. */
  onToggle?: () => void;
}) {
  const { packages, fresh, withinInviteLimit, standard, postQuantum } = device;
  const hasWarnings = packages.some((pkg) =>
    pkg.mls?.checks.some((check) => check.status === "warning"),
  );
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-sm font-semibold mr-auto">Device {number}</h4>
        {!fresh ? (
          <span className="badge badge-sm badge-ghost">
            Not refreshed recently
          </span>
        ) : withinInviteLimit && !standard ? (
          <span className="badge badge-sm badge-warning">
            Post-quantum chats only
          </span>
        ) : withinInviteLimit ? (
          <span className="badge badge-sm badge-success">
            Ready for invites
          </span>
        ) : (
          <span className="badge badge-sm badge-warning">
            Over 20-device limit
          </span>
        )}
        {postQuantum && standard && (
          <span className="badge badge-sm badge-info">Post-quantum ready</span>
        )}
        {fresh && packages.some(keyPackageNeedsAttention) && (
          <span className="badge badge-sm badge-warning">Needs a look</span>
        )}
      </div>
      <p className="text-xs text-base-content/60">
        Last refreshed {formatDate(device.createdAt)}
      </p>
      <AppName packages={packages} />
      {packages.length > 1 && postQuantum && (
        <p className="text-xs text-base-content/70">
          This device also has an invite package for post-quantum encrypted
          chats, and both packages count as one device.
        </p>
      )}
      {!fresh && (
        <p className="text-xs text-base-content/70">
          Last refreshed more than 30 days ago, so invites may skip this device.
          If you still use this device, open White Noise or your Marmot app
          there to refresh its invite package.
        </p>
      )}
      {fresh && !standard && (
        <p className="text-xs text-base-content/70">
          This device has no standard invite package refreshed in the last 30
          days, so most chats may not be able to add it. Opening White Noise or
          your Marmot app on this device should refresh its standard package.
        </p>
      )}
      {fresh && !withinInviteLimit && (
        <p className="text-xs text-base-content/70">
          An invite adds up to 20 devices per account, so this device may be
          left out. Remove devices you no longer use.
        </p>
      )}
      <RelayNotes packages={packages} />
      <TechnicalDetails packages={packages} open={hasWarnings} />
      {onToggle && (
        <RemoveButton
          label="Request device removal"
          queued={queued}
          disabled={locked}
          onToggle={onToggle}
        />
      )}
      {queued && (
        <p className="text-xs text-base-content/70">
          New invites should stop reaching this device. If the app is still
          installed there, it may publish a new invite package when opened.
          {linkedCount > 0 &&
            ` This also asks relays to remove ${linkedCount} other invite ${linkedCount === 1 ? "package" : "packages"} linked to this device.`}
        </p>
      )}
    </Card>
  );
}

function removalSummary(count: number, isDraft: boolean): string {
  const requests =
    count === 1 ? "1 removal request" : `${count} removal requests`;
  return `${requests} ${isDraft ? "queued" : "sent"}`;
}

function describeOther(pkg: CurrentKeyPackage): {
  label: string;
  style: string;
  note: string;
} {
  switch (pkg.status) {
    case "deletion-requested":
      return {
        label: "Removal requested",
        style: "badge-ghost",
        note: "This account asked relays to remove this invite package. Some relays still have it, which is normal.",
      };
    case "expired":
    case "relay-expired":
      return {
        label: "Expired",
        style: "badge-ghost",
        note: "This invite package has expired and can no longer be used for invites. If you still use this device, open White Noise or your Marmot app there to refresh it.",
      };
    case "malformed":
    case "unsupported-mls":
    case "invalid-mls":
      if (pkg.mls?.status === "valid")
        return {
          label: "Cannot be used",
          style: "badge-error",
          note: "Marmot chats cannot use this encryption. If the device still matters, update and open the app that published this package.",
        };
      return {
        label: "Cannot be used",
        style: "badge-error",
        note: "Marmot apps cannot use this invite package. Update and open the app that published it, or remove the package if you no longer use that app.",
      };
    default:
      return pkg.mls
        ? {
            label: "Could not verify",
            style: "badge-warning",
            note: "We could not verify this invite package; it may use a newer format than this tool recognizes. This does not mean anything is wrong with it.",
          }
        : {
            label: "Check not finished",
            style: "badge-warning",
            note: "The check did not finish in time. Run the report again to try once more.",
          };
  }
}

function OtherPackageCard({
  pkg,
  queued,
  locked,
  onToggle,
}: {
  pkg: CurrentKeyPackage;
  queued: boolean;
  locked: boolean;
  onToggle?: () => void;
}) {
  const { label, style, note } = describeOther(pkg);
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`badge badge-sm ${style}`}>{label}</span>
        <span className="text-xs text-base-content/60">
          {formatDate(pkg.createdAt)}
        </span>
      </div>
      <p className="text-xs text-base-content/70">{note}</p>
      <AppName packages={[pkg]} />
      <TechnicalDetails packages={[pkg]} />
      {onToggle && pkg.status !== "deletion-requested" && (
        <RemoveButton
          label="Request package removal"
          queued={queued}
          disabled={locked}
          onToggle={onToggle}
        />
      )}
    </Card>
  );
}

export function ReportContent({
  subject,
  account,
  publish,
  loaderState,
  onDone,
  onContinue,
  isDoneSection,
}: SectionProps<KeyPackagesState>) {
  const isLoading = !loaderState?.complete;
  const state = loaderState?.data;
  const currentPackages = useMemo(
    () => state?.currentPackages ?? [],
    [state?.currentPackages],
  );
  const devices = state?.devices ?? [];
  const others = currentPackages.filter(
    (pkg) => !pkg.selected && !pkg.superseded,
  );
  const older = currentPackages.filter((pkg) => pkg.superseded);
  const observed = new Set(currentPackages.map((pkg) => pkg.publicationSlot));
  const incomplete = (state?.incompleteRelays.length ?? 0) > 0;
  const [queuedSlots, setQueuedSlots] = useState<Set<string>>(new Set());
  const [queuedIds, setQueuedIds] = useState<Set<string>>(new Set());
  const queuedCount = queuedSlots.size + queuedIds.size;
  // Requests already handed over, so a retry does not repeat them.
  const [sent, setSent] = useState<ReadonlySet<string>>(new Set());
  // A retry keeps the first plan's time, so no planned request is dropped.
  const plannedAt = useRef<number>(undefined);
  const [reported, setReported] = useState(false);
  const [failed, setFailed] = useState(false);
  const [publishing, setPublishing] = useState(false);

  useEffect(() => {
    if (isLoading || reported) return;
    setReported(true);
    if (state) onDone(keyPackageOutcome(state));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading]);

  function toggle(
    update: typeof setQueuedIds,
    key: string,
  ): (() => void) | undefined {
    if (isDoneSection || isLoading) return undefined;
    return () =>
      update((previous) => {
        const next = new Set(previous);
        if (!next.delete(key)) next.add(key);
        return next;
      });
  }

  async function handleContinue() {
    setFailed(false);
    setPublishing(true);
    const done = new Set(sent);
    try {
      plannedAt.current ??= Math.floor(Date.now() / 1000);
      const { slots, ids } = planRemovals(
        queuedSlots,
        queuedIds,
        currentPackages,
        plannedAt.current,
      );
      for (const [keys, build] of [
        [slots, (slot: string) => buildSlotDeletion(subject.pubkey, slot)],
        [ids, buildKeyPackageDeletion],
      ] as const)
        for (const key of keys) {
          if (done.has(key)) continue;
          await publish(await build(key));
          done.add(key);
          setSent(new Set(done));
        }
      finish(queuedCount);
    } catch {
      setFailed(true);
    } finally {
      setPublishing(false);
    }
  }

  /** Move on, keeping only what was really requested marked as such. */
  function finish(requested: number) {
    if (requested > 0)
      onDone({
        status: "fixed",
        summary: removalSummary(requested, account === null),
      });
    onContinue();
  }

  function continueWithoutRest() {
    const wasSent = (keys: Set<string>) =>
      new Set([...keys].filter((key) => sent.has(key)));
    const slots = wasSent(queuedSlots);
    const ids = wasSent(queuedIds);
    setQueuedSlots(slots);
    setQueuedIds(ids);
    setFailed(false);
    finish(slots.size + ids.size);
  }

  return (
    <div className="flex flex-col gap-5 py-2">
      <p className="text-sm text-base-content/70">
        Each device publishes its own invite package. Marmot apps like White
        Noise use these packages to add this account to encrypted chats.
      </p>
      {isLoading && (
        <div className="flex items-center gap-3 py-4">
          <span className="loading loading-spinner loading-sm text-primary" />
          <p className="text-sm text-base-content/60">
            Searching for invite packages…
          </p>
        </div>
      )}
      {!isLoading && incomplete && currentPackages.length > 0 && (
        <p className="alert alert-warning text-sm">
          Some relays did not respond. What we found is below, but we may have
          missed some invite packages.
        </p>
      )}
      {!isLoading && !state?.nip65WriteRelays.length && (
        <p className="alert alert-warning text-sm">
          This account does not list the relays it publishes to, so we searched
          common relays. We may have missed some invite packages.
        </p>
      )}
      {!isLoading && currentPackages.length === 0 && (
        <p className="rounded-xl bg-base-200/60 p-4 text-sm text-base-content/60">
          {incomplete
            ? "No invite packages found, but some relays did not respond. There may still be one we did not see."
            : "No invite packages found. Open White Noise or your Marmot app to publish one."}
        </p>
      )}
      {devices.length > 0 && (
        <section className="flex flex-col gap-3">
          <h3 className="font-semibold">Devices</h3>
          {devices.map((device, index) => {
            const slots = slotsRemovedWith(device.slot, currentPackages);
            const own = device.packages.map((pkg) => pkg.publicationSlot);
            return (
              <DeviceCard
                key={device.slot}
                device={device}
                number={index + 1}
                linkedCount={
                  slots.filter(
                    (slot) => !own.includes(slot) && observed.has(slot),
                  ).length
                }
                queued={queuedSlots.has(device.slot)}
                locked={publishing || sent.has(device.slot)}
                onToggle={toggle(setQueuedSlots, device.slot)}
              />
            );
          })}
        </section>
      )}
      {/* Unfinished checks look like problems until the search ends. */}
      {!isLoading && others.length > 0 && (
        <section className="flex flex-col gap-3">
          <h3 className="font-semibold">Other invite packages</h3>
          {others.map((pkg) => (
            <OtherPackageCard
              key={pkg.id}
              pkg={pkg}
              queued={queuedIds.has(pkg.id)}
              locked={publishing || sent.has(pkg.id)}
              onToggle={toggle(setQueuedIds, pkg.id)}
            />
          ))}
        </section>
      )}
      {!isLoading && older.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-base-content/60">
            Older replaced invite packages ({older.length})
          </summary>
          <div className="mt-3 flex flex-col gap-4">
            {older.map((pkg) => (
              <PackageDetails key={pkg.id} pkg={pkg} />
            ))}
          </div>
        </details>
      )}
      {!isLoading && (
        <p className="text-xs text-base-content/60">
          We only check public information. We cannot confirm that a device
          still has its private keys or that an invite will arrive.
        </p>
      )}

      {failed && (
        <p className="text-error text-sm">
          {sent.size > 0
            ? "Some removal requests were sent, but at least one failed. You can try again, and requests already sent will not be repeated."
            : "The removal request could not be sent. Try again."}
        </p>
      )}
      {!isDoneSection && !isLoading && queuedCount > 0 && (
        <button
          className="btn btn-ghost btn-sm"
          disabled={publishing}
          onClick={continueWithoutRest}
        >
          {sent.size > 0
            ? "Continue without sending the rest"
            : "Continue without removing anything"}
        </button>
      )}
      {!isDoneSection && (
        <button
          className="btn btn-primary btn-sm w-full"
          disabled={publishing}
          onClick={() => {
            if (isLoading) {
              setReported(true);
              onDone({ status: "skipped", summary: "Skipped" });
              onContinue();
            } else void handleContinue();
          }}
        >
          {isLoading
            ? "Skip"
            : publishing
              ? "Sending removal requests…"
              : queuedCount
                ? `Request removal (${queuedCount}) and continue`
                : "Continue"}
        </button>
      )}
    </div>
  );
}

export default ReportContent;
