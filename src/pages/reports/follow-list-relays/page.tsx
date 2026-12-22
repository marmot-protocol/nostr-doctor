import { useEffect, useState } from "react";
import { setContent } from "applesauce-core/operations";
import { eventStore } from "../../../lib/store.ts";
import { factory } from "../../../lib/factory.ts";
import type { SectionProps } from "../accordion-types.ts";
import { displayRelay } from "../relay-lists/display.ts";
import {
  DraftNote,
  ErrorText,
  Fold,
  Loading,
  Status,
} from "../SectionParts.tsx";
import type { FollowListRelaysState } from "./loader.ts";

const oldRelays = (count: number) =>
  count === 1 ? "1 old relay" : `${count} old relays`;

export function ReportContent({
  subject,
  account,
  publish: publishEvent,
  loaderState,
  onDone,
  onContinue,
  isDoneSection,
}: SectionProps<FollowListRelaysState>) {
  const isReadOnly = account === null;
  const isLoading = !loaderState?.complete;
  const state = loaderState?.data;

  const [publishing, setPublishing] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [advanced, setAdvanced] = useState(false);

  const isClean =
    !isLoading && state?.event !== null && state?.embeddedRelays === null;

  useEffect(() => {
    if (isClean && !advanced) {
      setAdvanced(true);
      onDone({ status: "clean", summary: "Follow list is clean" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isClean]);

  useEffect(() => {
    if (done) {
      const embeddedRelays = state?.embeddedRelays ?? [];
      onDone({
        status: "fixed",
        summary: `${oldRelays(embeddedRelays.length)} ${isReadOnly ? "waiting to be removed" : "removed"}`,
        detail: embeddedRelays,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);

  async function handleRemove() {
    if (!subject) return;
    setPublishing(true);
    setError(null);
    try {
      const existing = eventStore.getReplaceable(3, subject.pubkey);
      if (!existing) throw new Error("Could not find your follow list event.");
      const draft = await factory.modify(existing, setContent(""));
      await publishEvent(draft);
      setDone(true);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Failed to publish follow list.",
      );
    } finally {
      setPublishing(false);
    }
  }

  const embeddedRelays = state?.embeddedRelays ?? [];
  const missing = !isLoading && !state?.event;
  const canRemove = embeddedRelays.length > 0 && !done;

  function handleLeave() {
    if (isLoading) onDone({ status: "skipped", summary: "Skipped" });
    else if (missing)
      onDone({ status: "notfound", summary: "No follow list found" });
    else if (canRemove)
      onDone({
        status: "skipped",
        summary: `${oldRelays(embeddedRelays.length)} left`,
      });
    onContinue();
  }

  return (
    <div className="flex flex-col gap-4 py-2">
      {isLoading ? (
        <Loading text="Loading your follow list…" />
      ) : missing ? (
        <Status tone="warning" title="No follow list found">
          <p>Relays may not have answered.</p>
        </Status>
      ) : done ? (
        <Status
          tone={isReadOnly ? "neutral" : "success"}
          title={
            isReadOnly
              ? "Removal is waiting for you to sign in."
              : `${oldRelays(embeddedRelays.length)} removed`
          }
        />
      ) : canRemove ? (
        <Status
          tone="warning"
          title={`${oldRelays(embeddedRelays.length)} found`}
        >
          <p>Removing them doesn't affect who you follow.</p>
          <Fold label="Show relays">
            <ul className="font-mono break-all">
              {embeddedRelays.map((url) => (
                <li key={url}>{displayRelay(url)}</li>
              ))}
            </ul>
          </Fold>
        </Status>
      ) : (
        <Status tone="success" title="Follow list is clean" />
      )}

      {!isLoading && canRemove && isReadOnly && <DraftNote />}
      {error && <ErrorText>{error}</ErrorText>}

      <div className="flex flex-col gap-2">
        {!isLoading && canRemove && (
          <button
            className="btn btn-primary btn-sm w-full"
            onClick={handleRemove}
            disabled={publishing}
          >
            {publishing ? (
              <span className="loading loading-spinner loading-xs" />
            ) : (
              "Remove old relays"
            )}
          </button>
        )}
        {!isDoneSection && (
          <button
            className={`btn btn-sm w-full ${isLoading || canRemove ? "btn-ghost" : "btn-primary"}`}
            onClick={handleLeave}
            disabled={publishing}
          >
            {isLoading || canRemove ? "Skip" : "Continue"}
          </button>
        )}
      </div>
    </div>
  );
}

export default ReportContent;
