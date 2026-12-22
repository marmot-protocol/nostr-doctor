import { useEffect, useRef, useState } from "react";
import type { EventTemplate } from "applesauce-core/helpers";
import { buildLegacyCleanup } from "../../../lib/marmot/legacy-cleanup.ts";
import { AUTO_ADVANCE_MS } from "../../../lib/timeouts.ts";
import type { SectionProps } from "../accordion-types.ts";
import { displayRelay } from "../relay-lists/display.ts";
import {
  DraftNote,
  ErrorText,
  Fold,
  Loading,
  Status,
} from "../SectionParts.tsx";
import type { LegacyCleanupState } from "./loader.ts";

function ReportContent({
  subject,
  account,
  loaderState,
  publish,
  onDone,
  onContinue,
  isActive,
  isDoneSection,
}: SectionProps<LegacyCleanupState>) {
  const state = loaderState?.data;
  const isLoading = !loaderState?.complete;
  const events = state?.events ?? [];
  const incomplete =
    !state ||
    state.incompleteRelays.length > 0 ||
    state.invalidRelayUrls.length > 0;
  const found =
    events.length === 1
      ? "1 old item found"
      : `${events.length} old items found`;
  const [reported, setReported] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef<EventTemplate[] | null>(null);

  useEffect(() => {
    if (isLoading || reported) return;
    setReported(true);
    onDone({
      status: events.length || incomplete ? "warning" : "clean",
      summary: events.length
        ? found
        : incomplete
          ? "Some relays couldn't be checked"
          : "No old chat data found",
    });
    // The accordion callbacks change identity on every report update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading]);

  useEffect(() => {
    if (
      !isActive ||
      isDoneSection ||
      isLoading ||
      (!done && (events.length > 0 || incomplete))
    )
      return;
    const timer = setTimeout(onContinue, AUTO_ADVANCE_MS);
    return () => clearTimeout(timer);
  }, [
    isActive,
    isDoneSection,
    isLoading,
    done,
    events.length,
    incomplete,
    onContinue,
  ]);

  async function cleanup() {
    setPublishing(true);
    setError(null);
    try {
      pending.current ??= await buildLegacyCleanup(events, subject.pubkey);
      const requests = pending.current;
      // Every independent batch is attempted; retries only repeat failed batches.
      const results = await Promise.allSettled(
        requests.map((request) => publish(request)),
      );
      pending.current = requests.filter(
        (_, index) => results[index].status === "rejected",
      );
      const failures = results.filter((result) => result.status === "rejected");
      if (failures.length) {
        throw new Error(
          failures.length < requests.length
            ? "Only some requests went through. Try again for the rest."
            : "The request couldn't be sent. Try again.",
        );
      }
      const summary = account
        ? "Removal requested"
        : "Removal waiting for you to sign in";
      setDone(summary);
      onDone({
        status: incomplete ? "warning" : "fixed",
        summary: incomplete
          ? `${summary}. Some relays couldn't be checked`
          : summary,
      });
    } catch (cause) {
      const message =
        cause instanceof Error
          ? cause.message
          : "The request couldn't be sent. Try again.";
      setError(message);
      onDone({ status: "error", summary: "Removal didn't finish" });
    } finally {
      setPublishing(false);
    }
  }

  const canRemove = !isLoading && !done && events.length > 0;

  return (
    <div className="flex flex-col gap-4 py-2">
      {isLoading ? (
        <Loading text="Looking for old chat data…" />
      ) : done ? (
        <Status tone={account ? "success" : "neutral"} title={done}>
          {account && (
            <p>Relays are asked to delete them, but some may keep copies.</p>
          )}
        </Status>
      ) : events.length > 0 ? (
        <Status tone="warning" title={found}>
          <p>Current chats aren't affected.</p>
          <Fold label="Details">
            <ul className="flex flex-col gap-2">
              {events.map(({ event, foundOnRelays }) => (
                <li key={event.id} className="break-all">
                  <p className="font-mono">
                    {`Kind ${event.kind}, ${event.id}`}
                  </p>
                  <p>{foundOnRelays.map(displayRelay).join(", ")}</p>
                </li>
              ))}
            </ul>
          </Fold>
        </Status>
      ) : (
        !incomplete && <Status tone="success" title="No old chat data found" />
      )}
      {!isLoading && incomplete && (
        <p className="text-xs text-base-content/60">
          Some relays couldn't be checked. Run this again later.
        </p>
      )}
      {canRemove && !account && <DraftNote />}
      {error && <ErrorText>{error}</ErrorText>}
      {!isDoneSection && (
        <div className="flex flex-col gap-2">
          {canRemove && (
            <button
              className="btn btn-primary btn-sm w-full"
              disabled={publishing}
              onClick={() => void cleanup()}
            >
              {publishing
                ? "Sending…"
                : error
                  ? "Try again"
                  : "Remove old chat data"}
            </button>
          )}
          <button
            className={`btn btn-sm w-full ${isLoading || canRemove ? "btn-ghost" : "btn-primary"}`}
            disabled={publishing}
            onClick={() => {
              if (isLoading || canRemove)
                onDone({ status: "skipped", summary: "Skipped" });
              onContinue();
            }}
          >
            {isLoading || canRemove ? "Skip" : "Continue"}
          </button>
        </div>
      )}
    </div>
  );
}

export default ReportContent;
