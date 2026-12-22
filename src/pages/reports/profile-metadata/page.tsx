import { useEffect, useState } from "react";
import { setContent } from "applesauce-core/operations";
import { eventStore } from "../../../lib/store.ts";
import { factory } from "../../../lib/factory.ts";
import type { SectionProps } from "../accordion-types.ts";
import { AddressCheck } from "./address-check.tsx";
import { parseProfileContent, type ProfileMetadataState } from "./loader.ts";
import {
  addressNeedsAttention,
  profileOutcome,
  type ProfileProgress,
} from "./outcome.ts";

// ---------------------------------------------------------------------------
// Standard fields
// ---------------------------------------------------------------------------

const STANDARD_FIELDS = new Set([
  "name",
  "about",
  "picture",
  "display_name",
  "website",
  "banner",
  "bot",
  "birthday",
  "nip05",
  "lud06",
  "lud16",
  "languages",
]);

/** How much of an unreadable profile is shown. */
const MAX_RAW_SHOWN = 500;

const FIELD_LABELS: Record<string, string> = {
  name: "Name",
  display_name: "Display name",
  about: "About",
  picture: "Picture",
  banner: "Banner",
  website: "Website",
  nip05: "NIP-05",
  lud06: "LNURL",
  lud16: "Lightning address",
  bot: "Bot",
  birthday: "Birthday",
  languages: "Languages",
};

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function ReadOnlyBanner() {
  return (
    <div className="bg-info/10 border border-info/30 rounded-xl p-3 text-xs text-info">
      You're viewing someone else's account. This fix will be queued as a draft.
      Sign in as this account to publish it.
    </div>
  );
}

function QueuedBanner() {
  return (
    <div className="bg-info/10 border border-info/30 rounded-xl p-3 text-xs text-info">
      Fix queued as a draft. Sign in as this account to publish it.
    </div>
  );
}

function ProfileFieldRow({
  label,
  value,
  isNonStandard,
  willRemove,
}: {
  label: string;
  value: unknown;
  isNonStandard: boolean;
  willRemove: boolean;
}) {
  function truncate(v: unknown, max = 100): string {
    const str = typeof v === "object" ? JSON.stringify(v) : String(v);
    return str.length > max ? str.slice(0, max) + "…" : str;
  }
  return (
    <div
      className={[
        "flex gap-3 py-2 border-b border-base-200 last:border-0",
        willRemove ? "opacity-50" : "",
      ].join(" ")}
    >
      <div className="w-28 shrink-0 pt-0.5">
        <span
          className={[
            "text-xs font-medium",
            isNonStandard ? "text-error font-mono" : "text-base-content/40",
          ].join(" ")}
        >
          {label}
        </span>
        {isNonStandard && (
          <span className="block text-[10px] text-error/60 mt-0.5">
            non-standard
          </span>
        )}
      </div>
      <span
        className={[
          "text-sm break-words min-w-0 flex-1",
          willRemove
            ? "line-through text-base-content/40"
            : "text-base-content/80",
        ].join(" ")}
      >
        {truncate(value)}
      </span>
      {willRemove && (
        <span className="text-[10px] text-error shrink-0 self-start pt-0.5">
          removed
        </span>
      )}
    </div>
  );
}

function FieldSelectRow({
  fieldKey,
  value,
  checked,
  onChange,
}: {
  fieldKey: string;
  value: unknown;
  checked: boolean;
  onChange: (key: string, checked: boolean) => void;
}) {
  function truncate(v: unknown, max = 100): string {
    const str = typeof v === "object" ? JSON.stringify(v) : String(v);
    return str.length > max ? str.slice(0, max) + "…" : str;
  }
  return (
    <label className="flex items-start gap-3 rounded-xl border border-error/20 bg-error/5 p-3 cursor-pointer hover:bg-error/10 transition-colors">
      <input
        type="checkbox"
        className="checkbox checkbox-error checkbox-sm mt-0.5 shrink-0"
        checked={checked}
        onChange={(e) => onChange(fieldKey, e.target.checked)}
      />
      <div className="flex flex-col gap-0.5 min-w-0 flex-1">
        <span className="font-mono text-sm font-medium text-error">
          {fieldKey}
        </span>
        <span className="text-xs text-base-content/50 break-all">
          {truncate(value)}
        </span>
      </div>
    </label>
  );
}

// ---------------------------------------------------------------------------
// ReportContent
// ---------------------------------------------------------------------------

export function ReportContent({
  subject,
  account,
  publish: publishEvent,
  loaderState,
  onDone,
  onContinue,
  isDoneSection,
}: SectionProps<ProfileMetadataState>) {
  const isLoading = !loaderState?.complete;
  const state = loaderState?.data;
  const isReadOnly = account === null;

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [publishing, setPublishing] = useState(false);
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [advanced, setAdvanced] = useState(false);

  useEffect(() => {
    if (!isLoading && state?.nonStandardFields) {
      setSelected(
        new Set(state.nonStandardFields.map(([k]: [string, unknown]) => k)),
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading]);

  const progress: ProfileProgress = {
    fields: state?.nonStandardFields.map(([k]) => k) ?? [],
    removed,
    nip05: state?.nip05 ?? { status: "none" },
    queued: isReadOnly,
  };

  const profileClean =
    !isLoading &&
    state !== undefined &&
    state.content !== null &&
    progress.fields.length === 0 &&
    !addressNeedsAttention(progress);

  useEffect(() => {
    if (profileClean && !advanced) {
      setAdvanced(true);
      onDone(profileOutcome(progress));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileClean]);

  async function handlePublish(keysToRemove: Set<string>) {
    if (!subject) return;
    setPublishing(true);
    setError(null);
    try {
      const existing = eventStore.getReplaceable(0, subject.pubkey);
      if (!existing) throw new Error("Could not find your profile event.");
      const currentContent = parseProfileContent(existing.content);
      // The verdict only applies to the address that was checked.
      if (
        !currentContent ||
        (keysToRemove.has("nip05") &&
          currentContent.nip05 !== undefined &&
          JSON.stringify(currentContent.nip05) !==
            JSON.stringify(state?.content?.nip05))
      )
        throw new Error(
          "The profile changed after this check ran. Reload the page and try again.",
        );
      const cleaned = Object.fromEntries(
        Object.entries(currentContent).filter(([k]) => !keysToRemove.has(k)),
      );
      const draft = await factory.modify(
        existing,
        setContent(JSON.stringify(cleaned)),
      );
      await publishEvent(draft);
      const nextRemoved = new Set([...removed, ...keysToRemove]);
      setRemoved(nextRemoved);
      setAdvanced(true);
      onDone(profileOutcome({ ...progress, removed: nextRemoved }));
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Failed to build profile event.",
      );
    } finally {
      setPublishing(false);
    }
  }

  function handleToggle(key: string, checked: boolean) {
    setSelected((prev) => {
      const n = new Set(prev);
      if (checked) n.add(key);
      else n.delete(key);
      return n;
    });
  }

  if (isLoading) {
    return (
      <div className="flex flex-col gap-4 py-2">
        <div className="flex items-center gap-3">
          <span className="loading loading-spinner loading-sm text-primary" />
          <p className="text-sm text-base-content/60">
            {state?.nip05.status === "checking"
              ? "Checking Nostr address"
              : "Loading profile…"}
          </p>
        </div>
        {!isDoneSection && (
          <button
            className="btn btn-ghost btn-sm w-full"
            onClick={() => {
              onDone({ status: "skipped", summary: "Skipped" });
              onContinue();
            }}
          >
            Skip
          </button>
        )}
      </div>
    );
  }

  if (state?.event === null) {
    return (
      <div className="flex flex-col gap-4 py-2">
        <div className="bg-warning/10 border border-warning/30 rounded-xl p-4 text-sm text-warning">
          No kind:0 profile event could be found. It may not exist yet, or
          relays were unreachable.
        </div>
        {!isDoneSection && (
          <button
            className="btn btn-primary btn-sm w-full"
            onClick={() => {
              onDone({ status: "notfound", summary: "Profile not found" });
              onContinue();
            }}
          >
            Continue
          </button>
        )}
      </div>
    );
  }

  if (!state?.content) {
    const raw = state?.event?.content ?? "";
    return (
      <div className="flex flex-col gap-4 py-2">
        <div className="bg-warning/10 border border-warning/30 rounded-xl p-4 flex flex-col gap-2">
          <p className="text-sm font-medium text-base-content">
            Profile can't be read
          </p>
          <p className="text-xs text-base-content/70">
            {
              "The latest saved profile is damaged or in the wrong format, so apps can't show the name or picture. Open the profile in a Nostr app, check the details, and save it again to replace it."
            }
          </p>
          {raw !== "" && (
            <details className="text-xs text-base-content/60">
              <summary className="cursor-pointer">What was found</summary>
              <p className="font-mono break-all whitespace-pre-wrap mt-2">
                {raw.length > MAX_RAW_SHOWN
                  ? `${raw.slice(0, MAX_RAW_SHOWN)}…`
                  : raw}
              </p>
            </details>
          )}
        </div>
        {!isDoneSection && (
          <button
            className="btn btn-primary btn-sm w-full"
            onClick={() => {
              onDone({
                status: "error",
                summary: "Profile unreadable",
              });
              onContinue();
            }}
          >
            Continue
          </button>
        )}
      </div>
    );
  }

  const fullContent = state.content;
  const nonStandardFields = state.nonStandardFields;
  const fieldsHandled = progress.fields.some((key) => removed.has(key));

  const errorBanner = error && (
    <div
      role="alert"
      className="bg-error/10 border border-error/30 rounded-xl p-3 text-xs text-error"
    >
      {error}
    </div>
  );
  const addressCheck = (
    <AddressCheck
      result={state.nip05}
      value={fullContent.nip05}
      removed={removed.has("nip05")}
      isReadOnly={isReadOnly}
      publishing={publishing}
      onRemove={() => handlePublish(new Set(["nip05"]))}
    />
  );
  function handleContinue() {
    onDone(profileOutcome(progress));
    onContinue();
  }

  // Published (signed-in)
  if (fieldsHandled && !isReadOnly) {
    return (
      <div className="flex flex-col gap-4 py-2">
        <div className="flex items-center gap-2 text-success">
          <svg
            className="size-4 shrink-0"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2.5}
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M5 13l4 4L19 7"
            />
          </svg>
          <p className="text-sm font-medium">Profile published successfully</p>
        </div>
        <div className="rounded-xl border border-base-200 px-4 py-1">
          {Object.entries(fullContent)
            .filter(([k]) => !removed.has(k))
            .map(([key, value]) => (
              <ProfileFieldRow
                key={key}
                label={FIELD_LABELS[key] ?? key}
                value={value}
                isNonStandard={!STANDARD_FIELDS.has(key)}
                willRemove={false}
              />
            ))}
        </div>
        {addressCheck}
        {errorBanner}
        {!isDoneSection && (
          <button
            className="btn btn-primary btn-sm w-full"
            onClick={onContinue}
          >
            Continue
          </button>
        )}
      </div>
    );
  }

  // Read-only queued state
  if (fieldsHandled) {
    return (
      <div className="flex flex-col gap-3 py-2">
        <QueuedBanner />
        <p className="text-xs text-base-content/50">
          The following fields will be removed when the draft is published:
        </p>
        <div className="rounded-xl border border-base-200 px-4 py-1">
          {[...removed].map((key) => (
            <ProfileFieldRow
              key={key}
              label={FIELD_LABELS[key] ?? key}
              value={fullContent[key]}
              isNonStandard={!STANDARD_FIELDS.has(key)}
              willRemove={true}
            />
          ))}
        </div>
        {addressCheck}
        {errorBanner}
        {!isDoneSection && (
          <button
            className="btn btn-primary btn-sm w-full"
            onClick={onContinue}
          >
            Continue
          </button>
        )}
      </div>
    );
  }

  // No non-standard fields
  if (nonStandardFields.length === 0) {
    const presentFields = Object.entries(fullContent).filter(
      ([, v]) => v != null && v !== "",
    );
    return (
      <div className="flex flex-col gap-3 py-2">
        {addressCheck}
        {addressNeedsAttention(progress) && isReadOnly && <ReadOnlyBanner />}
        {errorBanner}
        <div className="flex items-center gap-2 text-success">
          <svg
            className="size-4 shrink-0"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2.5}
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M5 13l4 4L19 7"
            />
          </svg>
          <p className="text-sm font-medium">No non-standard fields</p>
        </div>
        {presentFields.length > 0 && (
          <>
            <p className="text-xs text-base-content/40">
              Here's what's in your profile event:
            </p>
            <div className="rounded-xl border border-base-200 px-4 py-1">
              {presentFields.map(([key, value]) => (
                <ProfileFieldRow
                  key={key}
                  label={FIELD_LABELS[key] ?? key}
                  value={value}
                  isNonStandard={!STANDARD_FIELDS.has(key)}
                  willRemove={removed.has(key)}
                />
              ))}
            </div>
          </>
        )}
        <p className="text-xs text-base-content/40">
          Non-standard fields expose client metadata and bloat the event. None
          found here.
        </p>
        {!isDoneSection && (
          <button
            className="btn btn-primary btn-sm w-full"
            onClick={handleContinue}
          >
            Continue
          </button>
        )}
      </div>
    );
  }

  // Report — non-standard fields found
  const allEntries = Object.entries(fullContent);
  const hasStandard = allEntries.some(([k]) => STANDARD_FIELDS.has(k));

  return (
    <div className="flex flex-col gap-5 py-2">
      {addressCheck}
      <div>
        <p className="text-xs font-medium text-base-content/50 mb-2">
          Current profile fields
        </p>
        <div className="rounded-xl border border-base-200 px-4 py-1">
          {allEntries.length === 0 && (
            <p className="text-xs text-base-content/40 py-2">
              Profile content is empty.
            </p>
          )}
          {hasStandard &&
            allEntries
              .filter(([k]) => STANDARD_FIELDS.has(k))
              .map(([key, value]) => (
                <ProfileFieldRow
                  key={key}
                  label={FIELD_LABELS[key] ?? key}
                  value={value}
                  isNonStandard={false}
                  willRemove={removed.has(key)}
                />
              ))}
          {nonStandardFields.map(([key, value]: [string, unknown]) => (
            <ProfileFieldRow
              key={key}
              label={key}
              value={value}
              isNonStandard={true}
              willRemove={selected.has(key)}
            />
          ))}
        </div>
      </div>

      <div className="bg-error/5 border border-error/20 rounded-xl p-4 flex flex-col gap-2">
        <p className="text-sm font-medium text-base-content">
          {nonStandardFields.length} non-standard{" "}
          {nonStandardFields.length === 1 ? "field" : "fields"} found
        </p>
        <p className="text-xs text-base-content/60">
          These fields aren't part of the Nostr profile spec. They may have been
          added by older clients and can expose which apps you use. Select the
          ones to remove:
        </p>
      </div>

      <div className="flex flex-col gap-2">
        {nonStandardFields.map(([key, value]: [string, unknown]) => (
          <FieldSelectRow
            key={key}
            fieldKey={key}
            value={value}
            checked={selected.has(key)}
            onChange={handleToggle}
          />
        ))}
      </div>

      {isReadOnly && <ReadOnlyBanner />}
      {errorBanner}

      <div className="flex flex-col gap-2">
        <div className="flex gap-2">
          <button
            className="btn btn-primary flex-1"
            onClick={() => handlePublish(selected)}
            disabled={publishing || selected.size === 0}
          >
            {publishing ? (
              <span className="loading loading-spinner loading-xs" />
            ) : isReadOnly ? (
              `Queue removal of ${selected.size} ${selected.size === 1 ? "field" : "fields"}`
            ) : (
              `Remove ${selected.size} selected`
            )}
          </button>
          <button
            className="btn btn-error"
            onClick={() =>
              handlePublish(
                new Set(nonStandardFields.map(([k]: [string, unknown]) => k)),
              )
            }
            disabled={publishing}
          >
            {isReadOnly ? "Queue all" : "Remove all"}
          </button>
        </div>
        <button
          className="btn btn-ghost btn-sm w-full"
          onClick={handleContinue}
          disabled={publishing}
        >
          Skip
        </button>
      </div>
    </div>
  );
}

export default ReportContent;
