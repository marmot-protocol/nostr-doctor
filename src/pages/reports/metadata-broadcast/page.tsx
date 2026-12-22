import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { NostrEvent } from "applesauce-core/helpers";
import { use$ } from "applesauce-react/hooks";
import { scan } from "rxjs";
import {
  isGenuine,
  mergeResults,
  newestCopies,
  relayOutcome,
  sendUpdates,
  withAccepted,
  withoutRefused,
  type CopyState,
  type RelayCopies,
  type RelayOutcome,
  type SendResult,
} from "../../../lib/relay-copies.ts";
import { acceptedEvents$ } from "../../../lib/accepted-events.ts";
import { eventStore } from "../../../lib/store.ts";
import { publishToRelay } from "../../../observable/loaders/publish-to-relay.ts";
import type { SectionOutcome, SectionProps } from "../accordion-types.ts";
import { displayRelay } from "../relay-lists/display.ts";
import { Fold, Loading, Status } from "../SectionParts.tsx";
import { followRelays } from "./follow-relays.ts";
import { METADATA_KINDS, type MetadataBroadcastState } from "./loader.ts";
import {
  copiesOutcome,
  currentResults,
  countOutcomes,
  followUpOutcome,
  isRetry,
  judgeCopies,
  relayStates,
  sendOutcome,
  settleRelays,
  type CopiesVerdict,
} from "./verdict.ts";

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

const KIND_LABELS = new Map<number, string>([
  [0, "profile"],
  [3, "follow list"],
  [10002, "relay list"],
  [10050, "message relays"],
  [10063, "media servers"],
]);

/** The states worth a row of their own. */
const LISTED_STATES: { state: CopyState; label: string }[] = [
  { state: "older", label: "Older" },
  { state: "missing", label: "Missing" },
  { state: "future", label: "Future date" },
];

const RELAY_OUTCOMES: Record<RelayOutcome, { label: string; badge: string }> = {
  accepted: { label: "Accepted", badge: "badge-success" },
  partial: { label: "Accepted some", badge: "badge-warning" },
  refused: { label: "Declined", badge: "badge-ghost" },
  silent: { label: "No answer", badge: "badge-ghost" },
};

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function RelayRow({
  relayUrl,
  states,
  results,
}: {
  relayUrl: string;
  states: ReadonlyMap<number, CopyState>;
  results: readonly SendResult[] | undefined;
}) {
  const outcome = results && RELAY_OUTCOMES[relayOutcome(results)];
  return (
    <li className="flex items-center gap-2 py-2">
      <div className="flex-1 min-w-0 flex flex-col gap-0.5">
        <span className="font-mono text-xs break-all">
          {displayRelay(relayUrl)}
        </span>
        {LISTED_STATES.map(({ state, label }) => {
          const kinds = [...KIND_LABELS]
            .filter(([kind]) => states.get(kind) === state)
            .map(([, item]) => item);
          return (
            kinds.length > 0 && (
              <span key={state} className="text-xs text-base-content/60">
                {label}: {kinds.join(", ")}
              </span>
            )
          );
        })}
      </div>
      {outcome && (
        <span className={`badge badge-sm shrink-0 ${outcome.badge}`}>
          {outcome.label}
        </span>
      )}
    </li>
  );
}

/** Relays with something to act on, then the rest folded away. */
function RelayGroups({
  relays,
  newest,
  results,
}: {
  relays: ReadonlyMap<string, RelayCopies>;
  newest: ReadonlyMap<number, NostrEvent>;
  results: ReadonlyMap<string, readonly SendResult[]>;
}) {
  const listed: ReactNode[] = [];
  const unchecked: string[] = [];
  const checking: string[] = [];
  const current: string[] = [];
  for (const [url, copies] of relays) {
    const states = relayStates(copies, newest);
    const found = [...states.values()];
    if (
      results.has(url) ||
      LISTED_STATES.some(({ state }) => found.includes(state))
    )
      listed.push(
        <RelayRow
          key={url}
          relayUrl={url}
          states={states}
          results={results.get(url)}
        />,
      );
    else if (copies.status === "failed" || found.includes("unchecked"))
      unchecked.push(url);
    else if (copies.status === "checking" || found.includes("checking"))
      checking.push(url);
    else if (found.length > 0) current.push(url);
  }
  const fold = (label: string, urls: string[]) =>
    urls.length > 0 && (
      <Fold label={label}>
        <ul className="flex flex-col gap-1 pt-1">
          {urls.map((url) => (
            <li key={url} className="font-mono break-all">
              {displayRelay(url)}
            </li>
          ))}
        </ul>
      </Fold>
    );
  return (
    <div className="flex flex-col gap-1">
      {listed.length > 0 && (
        <ul className="flex flex-col divide-y divide-base-200">{listed}</ul>
      )}
      {fold(`${checking.length} still being checked`, checking)}
      {fold(`${unchecked.length} couldn't be checked`, unchecked)}
      {fold(`${current.length} up to date`, current)}
    </div>
  );
}

function VerdictStatus({ verdict }: { verdict: CopiesVerdict }) {
  const { status, plan } = verdict;
  switch (status) {
    case "needs-update":
      return (
        <Status
          tone="warning"
          title={
            plan.length === 1
              ? "1 relay needs an update"
              : `${plan.length} relays need an update`
          }
        >
          <p>Only the newest copies are sent, and only to them.</p>
        </Status>
      );
    case "future":
      return (
        <Status tone="warning" title="Some copies have future dates">
          <p>Relays may refuse updates until then.</p>
        </Status>
      );
    case "partial":
      return <Status tone="neutral" title="Checked relays are up to date" />;
    case "current":
      return <Status tone="success" title="Relays are up to date" />;
    case "unreachable":
      return (
        <Status tone="warning" title="Couldn't reach any relays">
          <p>Try again later.</p>
        </Status>
      );
    case "none":
      return (
        <Status tone="warning" title="Nothing to compare">
          <p>No profile or lists found.</p>
        </Status>
      );
  }
}

function ResultStatus({
  results,
  complete,
}: {
  results: ReadonlyMap<string, readonly SendResult[]>;
  /** Every relay was checked and nothing was left alone. */
  complete: boolean;
}) {
  const { accepted: ok, partial, total } = countOutcomes(results);
  const answers = [...results.values()].flat().map(({ outcome }) => outcome);
  const title =
    ok === total
      ? total === 1
        ? "1 relay accepted the update"
        : `${total === 2 ? "Both" : `All ${total}`} relays accepted the update`
      : ok > 0
        ? `${ok} of ${total} relays accepted`
        : partial > 0
          ? "Relays accepted only some copies"
          : "No relay accepted the update";
  return (
    <Status
      tone={ok === total && complete ? "success" : "warning"}
      title={title}
    >
      {answers.includes("refused") && (
        <p>Some relays only accept certain people or posts. That's normal.</p>
      )}
      {answers.includes("silent") && (
        <p>Some relays didn't answer. You can try again.</p>
      )}
    </Status>
  );
}

const NO_RELAYS: ReadonlyMap<string, RelayCopies> = new Map();

// ---------------------------------------------------------------------------
// ReportContent
// ---------------------------------------------------------------------------

export function ReportContent({
  subject,
  loaderState,
  onDone,
  onContinue,
  isDoneSection,
}: SectionProps<MetadataBroadcastState>) {
  const loaded = loaderState?.complete ?? false;
  const loader = loaderState?.data;
  // The relay list can change after the loader has finished with it.
  const followed = use$(
    () =>
      loaded
        ? followRelays(subject, {
            relays: settleRelays(loader?.relays ?? new Map()),
            hasOutboxes: loader?.hasOutboxes ?? false,
          })
        : undefined,
    [subject.pubkey, loaded],
  );
  const checked = followed?.relays ?? loader?.relays ?? NO_RELAYS;
  const known = followed?.known ?? checked;
  const hasOutboxes = followed?.hasOutboxes ?? false;
  const isLoading =
    !followed ||
    [...checked.values()].some(({ status }) => status === "checking");

  const [allResults, setAllResults] = useState<
    ReadonlyMap<string, SendResult[]>
  >(new Map());
  const [sending, setSending] = useState<{
    done: number;
    total: number;
  } | null>(null);
  /** Whether an outcome was reported, other than leaving updates unsent. */
  const settled = useRef(false);

  const stored = use$(
    () =>
      eventStore
        .timeline({ kinds: [...METADATA_KINDS], authors: [subject.pubkey] })
        .pipe(
          // A queued draft replaces the signed version in the store, so the
          // newest signed one is remembered.
          scan(
            (seen: ReadonlyMap<number, NostrEvent>, events) =>
              newestCopies(
                [],
                [
                  ...seen.values(),
                  ...events.filter((event) =>
                    isGenuine(event, subject.pubkey, METADATA_KINDS),
                  ),
                ],
              ),
            new Map(),
          ),
        ),
    [subject.pubkey],
  );

  // The store may know a newer version than any relay here, for example one
  // published a moment ago. Drafts are unsigned and are left out.
  const newest = useMemo(
    () => newestCopies(known.values(), stored?.values()),
    [known, stored],
  );
  // Answers from relays that have left the list no longer matter.
  const results = useMemo(
    () => currentResults(allResults, checked, newest),
    [allResults, checked, newest],
  );
  const accepted = use$(acceptedEvents$);
  const published = useMemo(
    () =>
      new Map(
        [...accepted].map(([url, answers]) => [
          url,
          answers.filter(({ event }) => event.pubkey === subject.pubkey),
        ]),
      ),
    [accepted, subject.pubkey],
  );
  const relays = useMemo(
    () => withAccepted(withAccepted(checked, published), allResults),
    [checked, published, allResults],
  );
  const verdict = useMemo(() => judgeCopies(relays, newest), [relays, newest]);
  const pending = useMemo(
    () => withoutRefused(verdict.plan, results),
    [verdict.plan, results],
  );
  // A relay that joined after sending still needs its first send.
  const sent = results.size > 0 && isRetry(pending, results);
  function report(outcome: SectionOutcome) {
    settled.current = outcome.status !== "skipped";
    onDone(outcome);
  }

  const isSending = sending !== null;
  useEffect(() => {
    if (isLoading || isSending) return;
    const outcome = followUpOutcome(
      verdict,
      hasOutboxes,
      sent ? results : null,
      settled.current,
    );
    if (outcome) report(outcome);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading, isSending, sent, results, verdict, hasOutboxes]);

  async function handleSend() {
    setSending({ done: 0, total: pending.length });
    const next = new Map(allResults);
    await sendUpdates(pending, publishToRelay, (url, relayResults) => {
      next.set(url, mergeResults(next.get(url), relayResults));
      setAllResults(new Map(next));
      setSending(
        (current) => current && { ...current, done: current.done + 1 },
      );
    });
    setSending(null);
    // Reported here as well because the page may be gone by now.
    report(
      sendOutcome(currentResults(next, checked, newest), verdict, hasOutboxes),
    );
  }

  function handleLeave() {
    if (!sent)
      report(copiesOutcome({ ...verdict, plan: pending }, hasOutboxes));
    onContinue();
  }

  if (isLoading && !isSending) {
    return (
      <div className="flex flex-col gap-4 py-2">
        <Loading
          text={
            relays.size > 0
              ? `Comparing copies on ${relays.size} relays…`
              : "Finding your relays…"
          }
        />
        {!isDoneSection && (
          <button
            className="btn btn-ghost btn-sm w-full"
            onClick={() => {
              if (results.size === 0)
                report({ status: "skipped", summary: "Skipped" });
              onContinue();
            }}
          >
            Skip
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 py-2">
      {sending ? (
        <div role="status" className="flex flex-col gap-3">
          <p className="text-sm text-base-content/60">
            {`Sending, ${sending.done} of ${sending.total} relays done`}
          </p>
          <progress
            className="progress progress-primary w-full"
            value={sending.done}
            max={sending.total}
          />
        </div>
      ) : sent ? (
        <ResultStatus
          results={results}
          complete={
            verdict.unchecked === 0 && !verdict.hasFuture && hasOutboxes
          }
        />
      ) : (
        <VerdictStatus verdict={{ ...verdict, plan: pending }} />
      )}
      {verdict.hasFuture && verdict.status !== "future" && (
        <p className="text-xs text-base-content/60">
          Copies with future dates aren't replaced.
        </p>
      )}
      {!sending && !hasOutboxes && (
        <p className="text-xs text-base-content/60">
          No list of relays found, so only common ones were checked.
        </p>
      )}

      <RelayGroups relays={relays} newest={newest} results={results} />

      <div className="flex flex-col gap-2">
        {pending.length > 0 && !sending && (
          <button
            className={`btn btn-sm w-full ${sent ? "btn-outline" : "btn-primary"}`}
            onClick={handleSend}
          >
            {sent
              ? "Try again"
              : pending.length === 1
                ? "Update 1 relay"
                : `Update ${pending.length} relays`}
          </button>
        )}
        {!isDoneSection && (
          <button
            className={`btn btn-sm w-full ${sending || (pending.length > 0 && !sent) ? "btn-ghost" : "btn-primary"}`}
            onClick={handleLeave}
          >
            {sending || (pending.length > 0 && !sent) ? "Skip" : "Continue"}
          </button>
        )}
      </div>
    </div>
  );
}

export default ReportContent;
