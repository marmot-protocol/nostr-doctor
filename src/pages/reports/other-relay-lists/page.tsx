import { useEffect, useRef } from "react";
import {
  BLOCKED_LIST_KIND,
  FAVORITE_LIST_KIND,
  isListMissing,
  relayEntries,
  SEARCH_LIST_KIND,
} from "../../../lib/relays/lists.ts";
import { relayFault, type ProposalEntry } from "../../../lib/relays/repair.ts";
import type { SectionOutcome, SectionProps } from "../accordion-types.ts";
import { editedSummary, uncheckedOutcome } from "../relay-lists/outcome.ts";
import { RelayListCard } from "../relay-lists/RelayListCard.tsx";
import { useListEdits } from "../relay-lists/use-list-edits.ts";
import type { OtherRelayListsState } from "./loader.ts";

const LISTS = [
  {
    kind: FAVORITE_LIST_KIND,
    title: "Favorite relays",
    description: "Relays you browse directly in some apps.",
  },
  {
    kind: SEARCH_LIST_KIND,
    title: "Search relays",
    description: "Where apps send your searches.",
  },
  {
    kind: BLOCKED_LIST_KIND,
    title: "Blocked relays",
    description: "Relays your apps should avoid. We don't check if they work.",
  },
];

export function ReportContent({
  subject,
  account,
  publish,
  loaderState,
  onDone,
  onContinue,
  isDoneSection,
}: SectionProps<OtherRelayListsState>) {
  const isLoading = !loaderState?.complete;
  const state = loaderState?.data;
  const { current, save, edited, unanswered } = useListEdits(
    subject,
    publish,
    state?.discovery,
    state?.checks,
  );
  const skipped = useRef(false);

  const lists = LISTS.flatMap((list) => {
    const event = current(list.kind);
    return event ? [{ ...list, event }] : [];
  });
  const removals = (kind: number, tags: string[][]): ProposalEntry[] =>
    isLoading || kind === BLOCKED_LIST_KIND
      ? []
      : relayEntries(kind, tags).flatMap(({ url }) => {
          const check = state?.checks[url];
          if (check?.state === "offline" || check?.state === "not-allowed")
            return [{ url, reason: relayFault(kind, check)?.reason ?? "" }];
          return kind === SEARCH_LIST_KIND &&
            state?.search[url] === "unsupported"
            ? [{ url, reason: "Doesn't support search" }]
            : [];
        });
  const problems = lists.reduce(
    (sum, list) => sum + removals(list.kind, list.event.tags).length,
    0,
  );

  function outcome(): SectionOutcome {
    if (problems > 0)
      return {
        status: "warning",
        summary: `${problems} relay${problems === 1 ? "" : "s"} to remove`,
      };
    if (edited)
      return { status: "fixed", summary: editedSummary(account === null) };
    if (
      !state ||
      LISTS.some(
        ({ kind }) =>
          !current(kind) && !isListMissing(state.discovery, kind, state.checks),
      )
    )
      return { status: "warning", summary: "Couldn't load all of these lists" };
    const checked = lists.flatMap(({ kind, event }) =>
      kind === BLOCKED_LIST_KIND
        ? []
        : relayEntries(kind, event.tags).map((entry) => entry.url),
    );
    const unchecked = uncheckedOutcome([...new Set(checked)], state.checks);
    if (unchecked) return unchecked;
    const unsure = lists
      .filter(({ kind }) => kind === SEARCH_LIST_KIND)
      .flatMap(({ event }) => relayEntries(SEARCH_LIST_KIND, event.tags))
      .filter(({ url }) => state.search[url] !== "supported").length;
    if (unsure > 0)
      return {
        status: "warning",
        summary: `Search support unclear on ${unsure} relay${unsure === 1 ? "" : "s"}`,
      };
    return {
      status: "clean",
      summary:
        lists.length > 0
          ? "No problems found"
          : "You don't use these optional lists",
    };
  }

  const signature = lists.map((list) => list.event.id).join();
  useEffect(() => {
    if (!isLoading && !skipped.current) onDone(outcome());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading, signature]);

  return (
    <div className="flex flex-col gap-4 py-2">
      {isLoading ? (
        <div className="flex items-center gap-3">
          <span className="loading loading-spinner loading-sm text-primary" />
          <p className="text-sm text-base-content/60">
            Checking your other relay lists…
          </p>
        </div>
      ) : (
        lists.length === 0 && (
          <p className="text-sm text-base-content/60">{outcome().summary}.</p>
        )
      )}

      {lists.map(({ kind, title, description, event }) => (
        <RelayListCard
          key={kind}
          kind={kind}
          title={title}
          description={description}
          event={event}
          checks={kind === BLOCKED_LIST_KIND ? undefined : state?.checks}
          notes={
            kind === SEARCH_LIST_KIND
              ? Object.fromEntries(
                  Object.entries(state?.search ?? {})
                    .filter(([, support]) => support !== "supported")
                    .map(([url, support]) => [
                      url,
                      support === "unsupported"
                        ? "Doesn't support search"
                        : "Couldn't tell if it supports search.",
                    ]),
                )
              : undefined
          }
          footnote={
            event.content
              ? "This list also has private entries that aren't shown. Edits keep them."
              : undefined
          }
          suggestedRemovals={removals(kind, event.tags)}
          emptyText="No public relays in this list."
          canEdit={!isLoading}
          canBeEmpty
          isDraft={account === null}
          unanswered={unanswered}
          onSave={save}
        />
      ))}

      {!isDoneSection && (
        <button
          className={`btn btn-sm w-full ${isLoading ? "btn-ghost" : "btn-primary"}`}
          onClick={() => {
            if (isLoading) {
              skipped.current = true;
              onDone({ status: "skipped", summary: "Skipped" });
            }
            onContinue();
          }}
        >
          {isLoading ? "Skip" : "Continue"}
        </button>
      )}
    </div>
  );
}

export default ReportContent;
