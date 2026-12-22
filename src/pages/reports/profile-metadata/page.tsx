import { Fragment, useEffect, useState } from "react";
import { setContent } from "applesauce-core/operations";
import { eventStore } from "../../../lib/store.ts";
import { factory } from "../../../lib/factory.ts";
import { shortValue } from "../../../lib/profile-value.ts";
import type { SectionOutcome, SectionProps } from "../accordion-types.ts";
import {
  DraftNote,
  ErrorText,
  Fold,
  Loading,
  Status,
} from "../SectionParts.tsx";
import { AddressCheck } from "./address-check.tsx";
import { parseProfileContent, type ProfileMetadataState } from "./loader.ts";
import {
  addressNeedsAttention,
  profileOutcome,
  type ProfileProgress,
} from "./outcome.ts";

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

function ContinueButton({
  label = "Continue",
  onClick,
  disabled,
}: {
  label?: "Continue" | "Skip";
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      className={`btn btn-sm w-full ${label === "Skip" ? "btn-ghost" : "btn-primary"}`}
      onClick={onClick}
      disabled={disabled}
    >
      {label}
    </button>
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
          shortValue(currentContent.nip05, Infinity) !==
            shortValue(state?.content?.nip05, Infinity))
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

  function leave(outcome: SectionOutcome) {
    onDone(outcome);
    onContinue();
  }

  if (isLoading) {
    return (
      <div className="flex flex-col gap-4 py-2">
        <Loading
          text={
            state?.nip05.status === "checking"
              ? "Checking Nostr address…"
              : "Loading profile…"
          }
        />
        {!isDoneSection && (
          <ContinueButton
            label="Skip"
            onClick={() => leave({ status: "skipped", summary: "Skipped" })}
          />
        )}
      </div>
    );
  }

  if (!state?.event) {
    return (
      <div className="flex flex-col gap-4 py-2">
        <Status tone="warning" title="No profile found">
          <p>Relays may not have answered.</p>
        </Status>
        {!isDoneSection && (
          <ContinueButton
            onClick={() =>
              leave({ status: "notfound", summary: "No profile found" })
            }
          />
        )}
      </div>
    );
  }

  if (!state.content) {
    const raw = state.event.content;
    return (
      <div className="flex flex-col gap-4 py-2">
        <Status tone="error" title="Profile can't be read">
          <p>Open it in a Nostr app and save it again.</p>
          {raw !== "" && (
            <Fold label="What was found">
              <p className="font-mono break-all whitespace-pre-wrap">
                {raw.length > MAX_RAW_SHOWN
                  ? `${raw.slice(0, MAX_RAW_SHOWN)}…`
                  : raw}
              </p>
            </Fold>
          )}
        </Status>
        {!isDoneSection && (
          <ContinueButton
            onClick={() =>
              leave({ status: "error", summary: "Profile can't be read" })
            }
          />
        )}
      </div>
    );
  }

  const { fields } = progress;
  const removedFields = fields.filter((key) => removed.has(key));
  const canRemove = fields.length > 0 && removedFields.length === 0;
  const shown = Object.entries(state.content).filter(
    ([key, value]) =>
      value != null &&
      value !== "" &&
      !removed.has(key) &&
      !(canRemove && fields.includes(key)),
  );

  return (
    <div className="flex flex-col gap-4 py-2">
      <AddressCheck
        result={state.nip05}
        value={state.content.nip05}
        removed={removed.has("nip05")}
        isReadOnly={isReadOnly}
        publishing={publishing}
        onRemove={() => handlePublish(new Set(["nip05"]))}
      />

      {fields.length === 0 ? (
        <Status tone="success" title="No extra fields" />
      ) : canRemove ? (
        <Status
          tone="warning"
          title={
            fields.length === 1
              ? "1 extra profile field"
              : `${fields.length} extra profile fields`
          }
        >
          <p>Left by other apps. They can show which ones you use.</p>
          <div className="flex flex-col gap-1 mt-1">
            {state.nonStandardFields.map(([key, value]) => (
              <label
                key={key}
                className="flex items-center gap-2.5 py-0.5 min-w-0 cursor-pointer"
              >
                <input
                  type="checkbox"
                  className="checkbox checkbox-xs shrink-0"
                  checked={selected.has(key)}
                  onChange={(e) => handleToggle(key, e.target.checked)}
                />
                <span className="font-mono text-base-content break-all">
                  {key}
                </span>
                <span className="truncate min-w-0 flex-1">
                  {shortValue(value)}
                </span>
              </label>
            ))}
          </div>
        </Status>
      ) : (
        <Status
          tone={isReadOnly ? "neutral" : "success"}
          title={
            isReadOnly
              ? "Removal is waiting for you to sign in."
              : removedFields.length === 1
                ? "1 extra field removed"
                : `${removedFields.length} extra fields removed`
          }
        >
          <p className="font-mono break-all">{removedFields.join(", ")}</p>
        </Status>
      )}

      {shown.length > 0 && (
        <Fold label="Show profile">
          <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5 mt-1">
            {shown.map(([key, value]) => (
              <Fragment key={key}>
                <dt className="text-base-content/60 break-all">
                  {FIELD_LABELS[key] ?? key}
                </dt>
                <dd className="break-words min-w-0">{shortValue(value)}</dd>
              </Fragment>
            ))}
          </dl>
        </Fold>
      )}

      {isReadOnly &&
        !isDoneSection &&
        (canRemove || addressNeedsAttention(progress)) && <DraftNote />}
      {error && <ErrorText>{error}</ErrorText>}

      <div className="flex flex-col gap-2">
        {canRemove && (
          <button
            className="btn btn-primary btn-sm w-full"
            onClick={() => handlePublish(selected)}
            disabled={publishing || selected.size === 0}
          >
            {publishing ? (
              <span className="loading loading-spinner loading-xs" />
            ) : selected.size === 1 ? (
              "Remove 1 field"
            ) : (
              `Remove ${selected.size} fields`
            )}
          </button>
        )}
        {!isDoneSection && (
          <ContinueButton
            label={canRemove ? "Skip" : "Continue"}
            onClick={() => leave(profileOutcome(progress))}
            disabled={publishing}
          />
        )}
      </div>
    </div>
  );
}

export default ReportContent;
