import { useMemo, useState, type FormEvent } from "react";
import type { NostrEvent } from "applesauce-core/helpers";
import { use$ } from "applesauce-react/hooks";
import { of } from "rxjs";
import { checkRelays, type RelayChecks } from "../../../lib/relays/health.ts";
import { relayEntries, type RelayEntry } from "../../../lib/relays/lists.ts";
import { canonicalRelay, relayPolicy } from "../../../lib/relays/policy.ts";
import {
  editList,
  relayFault,
  type ListProposal,
  type ProposalEntry,
} from "../../../lib/relays/repair.ts";
import { displayRelay, stateBadge, stateNote } from "./display.ts";
import { ProposalReview } from "./ProposalReview.tsx";

/** Both roles is the usual case, so only an exception is mentioned. */
const roleNote = (entry: RelayEntry | undefined) =>
  !entry || entry.read === entry.write
    ? null
    : entry.read
      ? "Read only"
      : "Write only";

/** One relay list with its checks and a manual editor. */
export function RelayListCard({
  kind,
  title,
  description,
  event,
  checks,
  notes = {},
  footnote,
  suggestedRemovals = [],
  emptyText,
  canEdit,
  canBeEmpty = false,
  isDraft,
  unanswered,
  onSave,
}: {
  kind: number;
  title: string;
  description: string;
  event: NostrEvent | null;
  /** undefined for lists whose relays are deliberately not contacted. */
  checks: RelayChecks | undefined;
  /** Extra line per relay URL. */
  notes?: Record<string, string>;
  footnote?: string;
  /** Offered as a one-step edit that still goes through review. */
  suggestedRemovals?: ProposalEntry[];
  /** Shown in place of rows when there are none. */
  emptyText: string;
  canEdit: boolean;
  canBeEmpty?: boolean;
  isDraft: boolean;
  /** The account's relays that may hold a newer list. */
  unanswered: string[];
  onSave: (proposal: ListProposal) => Promise<void>;
}) {
  const entries = useMemo(
    () => relayEntries(kind, event?.tags ?? []),
    [kind, event],
  );
  const [mode, setMode] = useState<"view" | "edit" | "review">("view");
  const [removing, setRemoving] = useState<string[]>([]);
  const [adding, setAdding] = useState<string[]>([]);
  const [input, setInput] = useState("");
  const [inputError, setInputError] = useState<string | null>(null);
  const addedChecks = use$(
    () => (checks && adding.length > 0 ? checkRelays(of(adding)) : undefined),
    [!checks, adding.join()],
  );
  const [now] = useState(() => Math.floor(Date.now() / 1000));

  function reset() {
    setMode("view");
    setRemoving([]);
    setAdding([]);
    setInput("");
    setInputError(null);
  }

  function addRelay(submit: FormEvent) {
    submit.preventDefault();
    const text = input.trim();
    if (!text) return;
    const url = canonicalRelay(text.includes("://") ? text : `wss://${text}`);
    if (relayPolicy(url) !== "allowed")
      return setInputError("Enter a public relay address starting with wss://");
    if (adding.includes(url) || entries.some((entry) => entry.url === url))
      return setInputError("This relay is already in the list.");
    setAdding([...adding, url]);
    setInput("");
    setInputError(null);
  }

  const proposal = editList(
    kind,
    event,
    removing.map((url) => ({
      url,
      reason:
        suggestedRemovals.find((entry) => entry.url === url)?.reason ??
        relayFault(kind, checks?.[url])?.reason ??
        "",
    })),
    adding.map((url) => ({
      url,
      reason: relayFault(kind, addedChecks?.[url])?.reason ?? "",
    })),
  );
  const leavesNothing = proposal.keeping.length + adding.length === 0;
  const hasChanges = removing.length + adding.length > 0;

  const row = (
    url: string,
    list: RelayChecks | undefined,
    entry?: RelayEntry,
  ) => {
    const badge = stateBadge(list?.[url]);
    const isRemoving = removing.includes(url);
    const details = [
      roleNote(entry),
      list?.[url]?.state === "healthy" || list?.[url]?.state === "not-allowed"
        ? relayFault(kind, list[url])?.reason
        : stateNote(list?.[url], now),
      notes[url],
    ].filter(Boolean);
    return (
      <li key={url} className="flex items-start gap-2 py-2">
        <div
          className={`flex-1 min-w-0 flex flex-col gap-0.5 ${isRemoving ? "opacity-50 line-through" : ""}`}
        >
          <span className="font-mono text-xs break-all">
            {displayRelay(url)}
          </span>
          {details.map((detail) => (
            <span key={detail} className="text-xs text-base-content/60">
              {detail}
            </span>
          ))}
        </div>
        <div className="flex items-center justify-end flex-wrap gap-1 shrink-0 max-w-[50%]">
          {list && (
            <span className={`badge badge-sm ${badge.color}`}>
              {badge.label}
            </span>
          )}
          {mode === "edit" && (
            <button
              className="btn btn-ghost btn-xs"
              aria-label={`${isRemoving ? "Keep" : "Remove"} ${displayRelay(url)}`}
              onClick={() =>
                entry
                  ? setRemoving(
                      isRemoving
                        ? removing.filter((other) => other !== url)
                        : [...removing, url],
                    )
                  : setAdding(adding.filter((other) => other !== url))
              }
            >
              {isRemoving ? "Keep" : "Remove"}
            </button>
          )}
        </div>
      </li>
    );
  };

  return (
    <section className="flex flex-col gap-2 rounded-xl border border-base-200 p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold text-sm">{title}</h3>
          <p className="text-xs text-base-content/60">{description}</p>
        </div>
        {canEdit && mode === "view" && (
          <button
            className="btn btn-ghost btn-xs"
            aria-label={`Edit ${title}`}
            onClick={() => setMode("edit")}
          >
            Edit
          </button>
        )}
      </div>

      {mode === "review" ? (
        <ProposalReview
          proposals={[proposal]}
          listName={() => title}
          isDraft={isDraft}
          unanswered={unanswered}
          onApply={async () => {
            await onSave(proposal);
            reset();
          }}
          onCancel={() => setMode("edit")}
        />
      ) : (
        <>
          {entries.length + adding.length === 0 ? (
            <p className="text-sm text-base-content/60">{emptyText}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-base-200">
              {entries.map((entry) => row(entry.url, checks, entry))}
              {adding.map((url) => row(url, checks && (addedChecks ?? {})))}
            </ul>
          )}
          {footnote && (
            <p className="text-xs text-base-content/60">{footnote}</p>
          )}
          {mode === "view" && canEdit && suggestedRemovals.length > 0 && (
            <button
              className="btn btn-primary btn-sm"
              onClick={() => {
                setRemoving(suggestedRemovals.map((entry) => entry.url));
                setMode("review");
              }}
            >
              Remove {suggestedRemovals.length} relay
              {suggestedRemovals.length === 1 ? "" : "s"}
            </button>
          )}
          {mode === "edit" && (
            <>
              <form className="flex gap-2" onSubmit={addRelay}>
                <input
                  className="input input-sm flex-1 min-w-0 font-mono"
                  placeholder="wss://"
                  aria-label={`Relay to add to ${title}`}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={input}
                  onChange={(change) => setInput(change.target.value)}
                />
                <button className="btn btn-sm" type="submit">
                  Add
                </button>
              </form>
              {inputError && (
                <p role="alert" className="text-xs text-error">
                  {inputError}
                </p>
              )}
              {hasChanges && leavesNothing && !canBeEmpty && (
                <p className="text-xs text-error">Keep at least one relay.</p>
              )}
              <div className="flex gap-2">
                <button
                  className="btn btn-primary btn-sm flex-1"
                  disabled={!hasChanges || (leavesNothing && !canBeEmpty)}
                  onClick={() => setMode("review")}
                >
                  Review changes
                </button>
                <button className="btn btn-ghost btn-sm flex-1" onClick={reset}>
                  Cancel
                </button>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
