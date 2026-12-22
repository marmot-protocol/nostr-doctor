import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { NostrEvent } from "applesauce-core/helpers";
import { use$ } from "applesauce-react/hooks";
import { scan } from "rxjs";
import { draftEvents$ } from "../../../lib/draftEvents.ts";
import {
  isGenuine,
  mergeResults,
  newestCopies,
  planUpdates,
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
import { pool } from "../../../lib/relay.ts";
import { eventStore } from "../../../lib/store.ts";
import { publishToRelay } from "../../../observable/loaders/publish-to-relay.ts";
import type { SectionOutcome, SectionProps } from "../accordion-types.ts";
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

const KIND_LABELS = new Map<number, { label: string; description: string }>([
  [0, { label: "profile", description: "User Metadata (kind:0)" }],
  [3, { label: "follow list", description: "Follow List (kind:3)" }],
  [10002, { label: "relay list", description: "Relay List (kind:10002)" }],
  [
    10050,
    { label: "message relays", description: "DM Relay List (kind:10050)" },
  ],
  [
    10063,
    { label: "media servers", description: "Blossom Server List (kind:10063)" },
  ],
]);

/** In the order they are listed, so anything to act on comes first. */
const COPY_STATES: { state: CopyState; label: string; badge: string }[] = [
  { state: "older", label: "Older copy", badge: "badge-warning" },
  {
    state: "missing",
    label: "Missing",
    badge: "badge-warning",
  },
  { state: "future", label: "Future date", badge: "badge-warning" },
  {
    state: "unchecked",
    label: "Couldn't check",
    badge: "badge-ghost",
  },
  {
    state: "checking",
    label: "Still checking",
    badge: "badge-ghost",
  },
  {
    state: "current",
    label: "Up to date",
    badge: "badge-success",
  },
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
  copies,
  newest,
  results,
}: {
  relayUrl: string;
  copies: RelayCopies;
  newest: ReadonlyMap<number, NostrEvent>;
  results: readonly SendResult[] | undefined;
}) {
  const relay = useMemo(() => pool.relay(relayUrl), [relayUrl]);
  const info = use$(relay.information$);
  const iconUrl = use$(relay.icon$);
  const name = info?.name ?? relayUrl;
  const states = relayStates(copies, newest);
  const outcome = results && RELAY_OUTCOMES[relayOutcome(results)];

  return (
    <li className="rounded-xl border border-base-200 p-4 flex flex-col gap-3">
      <div className="flex items-center gap-3">
        {iconUrl ? (
          <img
            src={iconUrl}
            alt=""
            className="size-8 rounded-lg shrink-0 object-cover bg-base-200"
          />
        ) : (
          <div
            className="size-8 rounded-lg shrink-0 bg-base-200 flex items-center justify-center text-base-content/40 text-xs font-mono"
            aria-hidden
          >
            …
          </div>
        )}
        <div className="flex-1 min-w-0 flex flex-col gap-0.5">
          <span className="font-medium text-sm text-base-content truncate">
            {name}
          </span>
          <span className="font-mono text-xs text-base-content/50 break-all">
            {relayUrl}
          </span>
        </div>
        {copies.status === "checking" && (
          <span className="loading loading-spinner loading-xs text-base-content/30 shrink-0" />
        )}
        {outcome && (
          <span className={`badge badge-sm shrink-0 ${outcome.badge}`}>
            {outcome.label}
          </span>
        )}
      </div>
      {copies.status === "failed" && states.size === 0 && (
        <span className="badge badge-sm badge-ghost">Couldn't check</span>
      )}
      {COPY_STATES.map(({ state, label, badge }) => {
        const kinds = [...KIND_LABELS].filter(
          ([kind]) => states.get(kind) === state,
        );
        if (kinds.length === 0) return null;
        return (
          <div key={state} className="flex items-baseline gap-2">
            <span className={`badge badge-sm shrink-0 ${badge}`}>{label}</span>
            <span className="text-xs text-base-content/70 min-w-0">
              {kinds.map(([kind, { label: item, description }], index) => (
                <span key={kind} title={description}>
                  {index > 0 && ", "}
                  {item}
                </span>
              ))}
            </span>
          </div>
        );
      })}
    </li>
  );
}

function Banner({
  tone,
  title,
  children,
}: {
  tone: "success" | "warning" | "error" | "neutral";
  title: string;
  children?: ReactNode;
}) {
  const classes = {
    success: "bg-success/10 border-success/30",
    warning: "bg-warning/10 border-warning/30",
    error: "bg-error/5 border-error/30",
    neutral: "bg-base-200/60 border-base-content/10",
  }[tone];
  return (
    <div
      role="status"
      className={`rounded-xl border p-4 flex flex-col gap-2 text-xs text-base-content/70 ${classes}`}
    >
      <p className="text-sm font-medium text-base-content">{title}</p>
      {children}
    </div>
  );
}

function VerdictBanner({
  verdict,
  children,
}: {
  verdict: CopiesVerdict;
  children: ReactNode;
}) {
  const { status, plan, unchecked } = verdict;
  switch (status) {
    case "needs-update":
      return (
        <Banner
          tone="warning"
          title={
            plan.length === 1
              ? "1 relay needs an update"
              : `${plan.length} relays need an update`
          }
        >
          <p>
            {
              "Some relays have older or missing copies, so apps may show outdated info. We'll send only the latest copies, and only to those relays."
            }
          </p>
          {children}
        </Banner>
      );
    case "future":
      return (
        <Banner tone="warning" title="Some copies are dated in the future">
          {children}
        </Banner>
      );
    case "partial":
      return (
        <Banner tone="neutral" title="Checked relays are up to date">
          <p>{`Every relay that answered has the latest copy. ${unchecked} of the relays couldn't be checked and may just be offline.`}</p>
          {children}
        </Banner>
      );
    case "current":
      return (
        <Banner tone="success" title="Relays are up to date">
          <p>
            {
              "Every relay we checked has the latest copy, so nothing needs an update."
            }
          </p>
          {children}
        </Banner>
      );
    case "unreachable":
      return (
        <Banner tone="warning" title="Could not reach any relays">
          <p>None of the relays could be checked. Try again later.</p>
        </Banner>
      );
    case "none":
      return (
        <Banner tone="warning" title="Nothing to compare">
          <p>
            {
              "No profile or lists were found on the relays that answered, so there's nothing to send."
            }
          </p>
        </Banner>
      );
  }
}

/** What neither a check nor a send could cover. */
function CoverageNotes({
  hasFuture,
  hasOutboxes,
}: {
  hasFuture: boolean;
  hasOutboxes: boolean;
}) {
  return (
    <>
      {hasFuture && (
        <p>
          {
            "Some copies have a date in the future, so we left them alone and didn't treat them as the newest. Relays may refuse updates until that date passes."
          }
        </p>
      )}
      {!hasOutboxes && (
        <p>
          We could not find this account's own relay list. We checked only the
          public relays that apps use to look up accounts.
        </p>
      )}
    </>
  );
}

function ResultBanner({
  results,
  unchecked,
  hasFuture,
  hasOutboxes,
}: {
  results: ReadonlyMap<string, readonly SendResult[]>;
  unchecked: number;
  hasFuture: boolean;
  hasOutboxes: boolean;
}) {
  const complete = unchecked === 0 && !hasFuture && hasOutboxes;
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
    <Banner
      tone={ok === total && complete ? "success" : "warning"}
      title={title}
    >
      {answers.includes("refused") && (
        <p>
          {
            "Some relays declined, which is normal since many only accept posts from members or certain types of data. Nothing is wrong with the account."
          }
        </p>
      )}
      {answers.includes("silent") && (
        <p>
          Some relays didn't answer in time. You can try again now or later.
        </p>
      )}
      {unchecked > 0 && (
        <p>{`${unchecked} of the relays couldn't be checked and may just be offline.`}</p>
      )}
      <CoverageNotes hasFuture={hasFuture} hasOutboxes={hasOutboxes} />
    </Banner>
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

  const drafts = use$(draftEvents$);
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
  // Relays that need something come first and keep their place after sending.
  const orderedUrls = useMemo(() => {
    const needy = new Set(planUpdates(checked, newest).map(({ url }) => url));
    return [...checked.keys()].sort(
      (a, b) => Number(needy.has(b)) - Number(needy.has(a)),
    );
  }, [checked, newest]);
  // A relay that joined after sending still needs its first send.
  const sent = results.size > 0 && isRetry(pending, results);
  const changedThisVisit = Object.values(drafts ?? {}).some(
    (draft) => newest.get(draft.kind)?.id === draft.id,
  );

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

  const relayList = (
    <ul className="flex flex-col gap-3 max-h-96 overflow-y-auto">
      {orderedUrls.map((url) => (
        <RelayRow
          key={url}
          relayUrl={url}
          copies={relays.get(url)!}
          newest={newest}
          results={results.get(url)}
        />
      ))}
    </ul>
  );

  if (isLoading && !isSending) {
    return (
      <div className="flex flex-col gap-3 py-2">
        <div className="flex items-center gap-4">
          <span className="loading loading-spinner loading-sm text-primary shrink-0" />
          <p className="text-sm text-base-content/60">
            {relays.size > 0
              ? `Comparing copies on ${relays.size} relays`
              : "Finding your relays"}
          </p>
        </div>
        {relays.size > 0 && relayList}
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
        <ResultBanner
          results={results}
          unchecked={verdict.unchecked}
          hasFuture={verdict.hasFuture}
          hasOutboxes={hasOutboxes}
        />
      ) : (
        <VerdictBanner verdict={{ ...verdict, plan: pending }}>
          {changedThisVisit && verdict.status === "needs-update" && (
            <p>
              {
                "Something changed during this visit after the check ran. We're comparing with the newer version, and some relays may already have it."
              }
            </p>
          )}
          <CoverageNotes
            hasFuture={verdict.hasFuture}
            hasOutboxes={hasOutboxes}
          />
        </VerdictBanner>
      )}

      {relayList}

      <div className="flex flex-col gap-2">
        {pending.length > 0 && !sending && (
          <button
            className={`btn w-full ${sent ? "btn-outline btn-sm" : "btn-primary"}`}
            onClick={handleSend}
          >
            {sent
              ? "Try those relays again"
              : pending.length === 1
                ? "Send latest copies to 1 relay"
                : `Send latest copies to ${pending.length} relays`}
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
