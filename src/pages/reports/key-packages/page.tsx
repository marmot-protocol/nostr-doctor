import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  DraftNote,
  ErrorText,
  Fold,
  Loading,
  Status,
} from "../SectionParts.tsx";
import { displayRelay } from "../relay-lists/display.ts";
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
        <Fold
          label={`${passed.length === 1 ? "1 check" : `${passed.length} checks`} passed`}
        >
          <CheckList checks={passed} />
        </Fold>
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
  ];
  for (const [name, relays] of [
    ["Found on", pkg.foundOnRelays],
    ["Missing on", pkg.missingFromRelays],
    ["Not checked", pkg.uncheckedRelays],
  ] as const)
    if (relays.length > 0)
      facts.push([name, relays.map(displayRelay).join(", ")]);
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

function Details({ packages }: { packages: CurrentKeyPackage[] }) {
  return (
    <Fold label="Details">
      <div className="mt-1 flex flex-col gap-4">
        {packages.map((pkg) => (
          <PackageDetails key={pkg.id} pkg={pkg} />
        ))}
      </div>
    </Fold>
  );
}

function formatDate(seconds: number): string {
  return new Date(seconds * 1000).toLocaleDateString();
}

/** The app name is whatever the publisher wrote, so it stays isolated text. */
function Published({
  seconds,
  packages,
}: {
  seconds: number;
  packages: CurrentKeyPackage[];
}) {
  const name = packages.find((pkg) => pkg.client)?.client;
  return (
    <span className="text-xs text-base-content/60 break-words min-w-0">
      {formatDate(seconds)}
      {name && (
        <>
          {" · "}
          <bdi>{name}</bdi>
        </>
      )}
    </span>
  );
}

/** One device or invite package. */
function Row({
  title,
  badges,
  seconds,
  note,
  packages,
  queued = false,
  locked = false,
  queuedNote,
  onToggle,
}: {
  title?: string;
  badges: { label: string; style: string }[];
  seconds: number;
  note?: string;
  packages: CurrentKeyPackage[];
  queued?: boolean;
  /** Sending, or already sent, so the choice can no longer change. */
  locked?: boolean;
  queuedNote?: ReactNode;
  /** Absent when removal is not offered. */
  onToggle?: () => void;
}) {
  return (
    <li className="flex flex-col gap-1.5 py-3">
      <div className="flex flex-wrap items-center gap-2">
        {title && <h4 className="text-sm font-semibold">{title}</h4>}
        {badges.map(({ label, style }) => (
          <span key={label} className={`badge badge-sm ${style}`}>
            {label}
          </span>
        ))}
        <Published seconds={seconds} packages={packages} />
        {onToggle && (
          <button
            className={`btn btn-xs ml-auto ${queued ? "btn-warning" : "btn-ghost"}`}
            aria-pressed={queued}
            aria-label={
              title &&
              (queued
                ? `Cancel request for ${title}`
                : `Request removal of ${title}`)
            }
            disabled={locked}
            onClick={onToggle}
          >
            {queued ? "Cancel request" : "Request removal"}
          </button>
        )}
      </div>
      {note && <p className="text-xs text-base-content/70">{note}</p>}
      {queued && queuedNote}
      <Details packages={packages} />
    </li>
  );
}

/** The one thing most worth knowing about a device. */
function deviceNote(device: KeyPackageDevice): string | undefined {
  const { packages, fresh, withinInviteLimit, standard } = device;
  const warns = (id: string) =>
    packages.some((pkg) =>
      pkg.mls?.checks.some(
        (check) => check.id === id && check.status === "warning",
      ),
    );
  if (!fresh) return "Open your chat app on this device to refresh it.";
  if (!withinInviteLimit)
    return "Invites reach 20 devices. Remove ones you don't use.";
  if (!standard)
    return "Most chats can't add this device. Open its app to refresh.";
  if (warns("renewal"))
    return "Expires within a week. Open this device's chat app to renew.";
  if (warns("group-support"))
    return "Some groups can't add this device. Update its chat app.";
  if (packages.some((pkg) => pkg.missingFromRelays.length > 0))
    return "Missing on some relays, but people can still find it.";
  if (packages.some((pkg) => pkg.uncheckedRelays.length > 0))
    return "Some of its relays couldn't be checked.";
}

function DeviceRow({
  device,
  number,
  linkedCount,
  ...removal
}: {
  device: KeyPackageDevice;
  number: number;
  /** Other packages that removing this device also covers. */
  linkedCount: number;
  queued: boolean;
  locked: boolean;
  onToggle?: () => void;
}) {
  const { packages, fresh, withinInviteLimit, standard, postQuantum } = device;
  const badges = [
    !fresh
      ? { label: "Not refreshed recently", style: "badge-ghost" }
      : !withinInviteLimit
        ? { label: "Over 20-device limit", style: "badge-warning" }
        : !standard
          ? { label: "Post-quantum chats only", style: "badge-warning" }
          : { label: "Ready for invites", style: "badge-success" },
  ];
  if (postQuantum && standard)
    badges.push({ label: "Post-quantum ready", style: "badge-info" });
  if (fresh && packages.some(keyPackageNeedsAttention))
    badges.push({ label: "Needs a look", style: "badge-warning" });
  return (
    <Row
      title={`Device ${number}`}
      badges={badges}
      seconds={device.createdAt}
      note={deviceNote(device)}
      packages={packages}
      queuedNote={
        <p className="text-xs text-base-content/70">
          New invites should stop. Opening the app there may re-add it.
          {linkedCount > 0 &&
            ` Also asks relays to remove ${linkedCount} linked invite ${linkedCount === 1 ? "package" : "packages"}.`}
        </p>
      }
      {...removal}
    />
  );
}

function removalSummary(count: number, isDraft: boolean): string {
  const requests =
    count === 1 ? "1 removal request" : `${count} removal requests`;
  return `${requests} ${isDraft ? "waiting to be sent" : "sent"}`;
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
        note: "Some relays still have it. That's normal.",
      };
    case "expired":
    case "relay-expired":
      return {
        label: "Expired",
        style: "badge-ghost",
        note: "Open the chat app on that device to refresh it.",
      };
    case "malformed":
    case "unsupported-mls":
    case "invalid-mls":
      return {
        label: "Can't be used",
        style: "badge-error",
        note: "Update the app that made it, or remove it.",
      };
    default:
      return pkg.mls
        ? {
            label: "Couldn't verify",
            style: "badge-warning",
            note: "It may use a newer format. Nothing is necessarily wrong.",
          }
        : {
            label: "Check not finished",
            style: "badge-warning",
            note: "Run the report again.",
          };
  }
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
      finish(done.size);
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
    setQueuedSlots(wasSent(queuedSlots));
    setQueuedIds(wasSent(queuedIds));
    setFailed(false);
    finish(sent.size);
  }

  return (
    <div className="flex flex-col gap-4 py-2">
      {isLoading && <Loading text="Looking for your devices…" />}
      {!isLoading && currentPackages.length === 0 && (
        <Status
          tone="warning"
          title="No devices found. Open White Noise or another Marmot app."
        />
      )}
      {!isLoading && currentPackages.length > 0 && devices.length === 0 && (
        <Status tone="warning" title="No devices confirmed ready for invites">
          <p>Open White Noise or another Marmot app.</p>
        </Status>
      )}
      {!isLoading && incomplete && (
        <p className="text-xs text-base-content/60">
          Some relays didn't answer, so devices may be missing.
        </p>
      )}
      {!isLoading && !state?.nip65WriteRelays.length && (
        <p className="text-xs text-base-content/60">
          No list of relays found, so only common ones were searched.
        </p>
      )}
      {!isLoading && devices.length > 0 && (
        <ul className="flex flex-col divide-y divide-base-200">
          {devices.map((device, index) => {
            const slots = slotsRemovedWith(device.slot, currentPackages);
            const own = device.packages.map((pkg) => pkg.publicationSlot);
            return (
              <DeviceRow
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
        </ul>
      )}
      {!isLoading && others.length > 0 && (
        <section>
          <h3 className="text-sm font-semibold">Other invite packages</h3>
          <ul className="flex flex-col divide-y divide-base-200">
            {others.map((pkg) => {
              const { label, style, note } = describeOther(pkg);
              return (
                <Row
                  key={pkg.id}
                  badges={[{ label, style }]}
                  seconds={pkg.createdAt}
                  note={note}
                  packages={[pkg]}
                  queued={queuedIds.has(pkg.id)}
                  locked={publishing || sent.has(pkg.id)}
                  onToggle={
                    pkg.status === "deletion-requested"
                      ? undefined
                      : toggle(setQueuedIds, pkg.id)
                  }
                />
              );
            })}
          </ul>
        </section>
      )}
      {!isLoading && older.length > 0 && (
        <Fold label={`${older.length} replaced`}>
          <div className="mt-1 flex flex-col gap-4">
            {older.map((pkg) => (
              <PackageDetails key={pkg.id} pkg={pkg} />
            ))}
          </div>
        </Fold>
      )}
      {!isLoading && devices.length > 0 && (
        <p className="text-xs text-base-content/60">
          Only public data is checked, so an invite can still fail.
        </p>
      )}

      {account === null && queuedCount > 0 && !isDoneSection && <DraftNote />}
      {failed && (
        <ErrorText>
          {sent.size > 0
            ? "Only some requests went through. Try again for the rest."
            : "The request couldn't be sent. Try again."}
        </ErrorText>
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
              ? "Sending…"
              : queuedCount
                ? `Request ${queuedCount} ${queuedCount === 1 ? "removal" : "removals"}`
                : "Continue"}
        </button>
      )}
      {!isDoneSection && !isLoading && queuedCount > 0 && (
        <button
          className="btn btn-ghost btn-sm w-full"
          disabled={publishing}
          onClick={continueWithoutRest}
        >
          {sent.size > 0 ? "Skip the rest" : "Skip"}
        </button>
      )}
    </div>
  );
}

export default ReportContent;
