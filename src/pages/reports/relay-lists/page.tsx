import { useEffect, useMemo, useRef, useState } from "react";
import type { NostrEvent } from "applesauce-core/helpers";
import {
  GENERAL_LIST_KIND,
  INBOX_LIST_KIND,
  isListMissing,
  relayEntries,
  REPLACEMENT_RELAYS,
} from "../../../lib/relays/lists.ts";
import { planRepair, type ListProposal } from "../../../lib/relays/repair.ts";
import {
  INBOX_RELAY_TARGET,
  relayWarnings,
  TOTAL_RELAY_TARGET,
} from "../../../lib/relays/warnings.ts";
import type { SectionProps } from "../accordion-types.ts";
import { DraftNote, Loading, Status } from "../SectionParts.tsx";
import { displayRelay } from "./display.ts";
import type { RelayListsState } from "./loader.ts";
import { relayListsOutcome } from "./outcome.ts";
import { ProposalReview } from "./ProposalReview.tsx";
import { RelayListCard } from "./RelayListCard.tsx";
import { useListEdits } from "./use-list-edits.ts";

const TITLES: Record<number, string> = {
  [INBOX_LIST_KIND]: "Inbox relays",
  [GENERAL_LIST_KIND]: "General relays",
};
function repairLabel(proposals: ListProposal[]): string {
  const removing = proposals.flatMap((proposal) => proposal.removing);
  if (removing.length === 0) return "Add relays";
  return removing.every((entry) => entry.reason.startsWith("More relays"))
    ? "Trim relays"
    : "Fix relays";
}

export function ReportContent({
  subject,
  account,
  publish,
  loaderState,
  onDone,
  onContinue,
  isDoneSection,
}: SectionProps<RelayListsState>) {
  const isLoading = !loaderState?.complete;
  const isDraft = account === null;
  const state = loaderState?.data;
  const discovery = state?.discovery;
  const checks = useMemo(() => state?.checks ?? {}, [state?.checks]);
  const { current, save, saving, edited, unanswered } = useListEdits(
    subject,
    publish,
    discovery,
    checks,
  );
  const inbox = current(INBOX_LIST_KIND);
  const general = current(GENERAL_LIST_KIND);

  const [reviewing, setReviewing] = useState(false);
  const [trimChoice, setTrimChoice] = useState(false);
  const skipped = useRef(false);

  const { warnings, plan, trimPlan, outcome } = useMemo(() => {
    const now = Math.floor(Date.now() / 1000);
    const entries = (kind: number, event: NostrEvent | null) =>
      event ? relayEntries(kind, event.tags) : null;
    const inboxEntries = entries(INBOX_LIST_KIND, inbox);
    const generalEntries = entries(GENERAL_LIST_KIND, general);
    const known = (event: NostrEvent | null, kind: number) =>
      event
        ? true
        : discovery && isListMissing(discovery, kind, checks)
          ? false
          : null;
    const hasInbox = known(inbox, INBOX_LIST_KIND);
    const warnings = relayWarnings({
      inbox: inboxEntries,
      general: generalEntries,
      checks,
    });
    const planWith = (trim: boolean) =>
      planRepair({
        inbox,
        general,
        createInbox: hasInbox === false,
        checks,
        replacements: REPLACEMENT_RELAYS,
        trim,
        now,
      });
    return {
      warnings,
      plan: planWith(false),
      trimPlan: planWith(true),
      outcome: relayListsOutcome({
        warnings,
        checks,
        urls: [
          ...new Set(
            [...(inboxEntries ?? []), ...(generalEntries ?? [])].map(
              (entry) => entry.url,
            ),
          ),
        ],
        hasInbox,
        hasGeneral:
          generalEntries?.length === 0
            ? false
            : known(general, GENERAL_LIST_KIND),
        canPublish: generalEntries?.some((entry) => entry.write) ?? true,
        edited,
        isDraft,
      }),
    };
  }, [inbox, general, checks, discovery, edited, isDraft]);

  // Report the result, and again after each saved edit.
  useEffect(() => {
    if (!isLoading && state && !skipped.current) onDone(outcome);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading, inbox, general]);

  const removals = (proposals: ListProposal[]) =>
    proposals.reduce((sum, proposal) => sum + proposal.removing.length, 0);
  const canTrim = removals(trimPlan.proposals) > removals(plan.proposals);
  const onlyTrim = canTrim && plan.proposals.length === 0;
  const active = canTrim && (trimChoice || onlyTrim) ? trimPlan : plan;

  async function applyAll() {
    const failures: unknown[] = [];
    // One list that cannot be saved must not hold back the other.
    for (const proposal of active.proposals)
      await save(proposal).catch((error: unknown) => failures.push(error));
    if (failures.length > 0) throw failures[0];
    setReviewing(false);
  }

  const missingText = (kind: number, whenMissing: string) =>
    discovery && (current(kind) || isListMissing(discovery, kind, checks))
      ? whenMissing
      : "Couldn't load this list. Too few relays answered.";
  const canEdit = (kind: number) =>
    discovery !== undefined &&
    (current(kind) !== null || isListMissing(discovery, kind, checks));

  if (isLoading)
    return (
      <div className="flex flex-col gap-4 py-2">
        <Loading text="Checking your relays…" />
        {!isDoneSection && (
          <button
            className="btn btn-ghost btn-sm w-full"
            onClick={() => {
              skipped.current = true;
              onDone({ status: "skipped", summary: "Skipped" });
              onContinue();
            }}
          >
            Skip
          </button>
        )}
      </div>
    );

  const canRepair = active.proposals.length > 0;
  const openInboxes = state?.openInboxes ?? [];
  return (
    <div className="flex flex-col gap-4 py-2">
      {warnings.map(({ title, text, severity }) =>
        text === undefined ? null : severity === "critical" ? (
          <Status key={title} tone="error" title={title}>
            <p>{text}</p>
          </Status>
        ) : (
          <p key={title} className="text-sm text-base-content/70">
            {text}
          </p>
        ),
      )}
      {canRepair &&
        (reviewing ? (
          <ProposalReview
            proposals={active.proposals}
            listName={(kind) => TITLES[kind]}
            isDraft={isDraft}
            unanswered={unanswered}
            onApply={applyAll}
            onCancel={() => setReviewing(false)}
          >
            {canTrim && !onlyTrim && (
              <label className="flex items-start gap-2 text-xs">
                <input
                  type="checkbox"
                  className="checkbox checkbox-xs mt-0.5"
                  checked={trimChoice}
                  onChange={(change) => setTrimChoice(change.target.checked)}
                />
                Also trim to {INBOX_RELAY_TARGET} inbox relays and{" "}
                {TOTAL_RELAY_TARGET} relays total
              </label>
            )}
          </ProposalReview>
        ) : (
          <button
            className="btn btn-primary btn-sm w-full"
            disabled={saving}
            onClick={() => setReviewing(true)}
          >
            {repairLabel(active.proposals)}
          </button>
        ))}
      {plan.manual.length > 0 && (
        <p className="text-sm text-warning">
          {plan.manual.map((kind) => TITLES[kind]).join(" and ")}: pick
          replacements yourself with Edit.
        </p>
      )}

      {!reviewing && (
        <>
          <RelayListCard
            kind={INBOX_LIST_KIND}
            title={TITLES[INBOX_LIST_KIND]}
            description="Receive chat invites and messages."
            event={inbox}
            checks={checks}
            footnote={
              openInboxes.length > 0 &&
              `Others can see you get messages here, but can't read them: ${openInboxes.map(displayRelay).join(", ")}`
            }
            emptyText={missingText(
              INBOX_LIST_KIND,
              "None yet, so people can't invite you to chats.",
            )}
            canEdit={canEdit(INBOX_LIST_KIND)}
            isDraft={isDraft}
            unanswered={unanswered}
            onSave={save}
          />
          <RelayListCard
            kind={GENERAL_LIST_KIND}
            title={TITLES[GENERAL_LIST_KIND]}
            description="Help apps find your profile and posts."
            event={general}
            checks={checks}
            emptyText={missingText(
              GENERAL_LIST_KIND,
              "None yet. Add the relays you already post to.",
            )}
            canEdit={canEdit(GENERAL_LIST_KIND)}
            isDraft={isDraft}
            unanswered={unanswered}
            onSave={save}
          />
        </>
      )}

      {isDraft && <DraftNote />}

      {!isDoneSection && (
        <button
          className={`btn btn-sm w-full ${canRepair ? "btn-ghost" : "btn-primary"}`}
          onClick={onContinue}
        >
          Continue
        </button>
      )}
    </div>
  );
}

export default ReportContent;
