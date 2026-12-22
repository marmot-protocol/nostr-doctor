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
  type RelayWarning,
  type WarningSeverity,
} from "../../../lib/relays/warnings.ts";
import type { SectionProps } from "../accordion-types.ts";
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
const SEVERITY_STYLE: Record<WarningSeverity, string> = {
  critical: "bg-error/10 border-error/40",
  warning: "bg-warning/10 border-warning/40",
  notice: "bg-info/10 border-info/30",
};

function Warning({ warning }: { warning: RelayWarning }) {
  return (
    <li
      className={`rounded-xl border p-3 text-sm flex flex-col gap-1 ${SEVERITY_STYLE[warning.severity]}`}
    >
      <p>
        <strong className="font-semibold">{warning.title}</strong>{" "}
        {warning.text}
      </p>
      {warning.relays.length > 0 && (
        <p className="font-mono text-xs break-all text-base-content/70">
          {warning.relays.map(displayRelay).join(", ")}
        </p>
      )}
    </li>
  );
}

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
      now,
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
    isLoading
      ? "Looking for your list…"
      : discovery && (current(kind) || isListMissing(discovery, kind, checks))
        ? whenMissing
        : "Couldn't load this list. Too few relays answered to tell whether you have one.";
  const canEdit = (kind: number) =>
    !isLoading &&
    discovery !== undefined &&
    (current(kind) !== null || isListMissing(discovery, kind, checks));

  return (
    <div className="flex flex-col gap-4 py-2">
      {isLoading ? (
        <div className="flex items-center gap-3">
          <span className="loading loading-spinner loading-sm text-primary" />
          <p className="text-sm text-base-content/60">
            Checking your relay lists…
          </p>
        </div>
      ) : (
        <>
          {warnings.length > 0 && (
            <ul className="flex flex-col gap-2" aria-label="Relay problems">
              {warnings.map((warning) => (
                <Warning key={warning.title} warning={warning} />
              ))}
            </ul>
          )}
          {warnings.length === 0 && outcome.status === "clean" && (
            <p className="text-sm font-medium text-success">
              {outcome.summary}
            </p>
          )}
          {active.proposals.length > 0 &&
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
                      onChange={(change) =>
                        setTrimChoice(change.target.checked)
                      }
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
              {plan.manual.map((kind) => TITLES[kind]).join(" and ")} can&apos;t
              be fixed automatically. Edit the list and pick relays yourself.
            </p>
          )}
        </>
      )}

      {!reviewing && (
        <>
          <RelayListCard
            kind={INBOX_LIST_KIND}
            title={TITLES[INBOX_LIST_KIND]}
            description="Where chat invitations and private messages reach you."
            event={inbox}
            checks={checks}
            notes={Object.fromEntries(
              (state?.openInboxes ?? []).map((url) => [
                url,
                "Anyone can see that you receive messages here, but not read them.",
              ]),
            )}
            emptyText={missingText(
              INBOX_LIST_KIND,
              "You have no inbox relays, so people can't invite you to chats.",
            )}
            canEdit={canEdit(INBOX_LIST_KIND)}
            isDraft={isDraft}
            unanswered={unanswered}
            onSave={save}
          />
          <RelayListCard
            kind={GENERAL_LIST_KIND}
            title={TITLES[GENERAL_LIST_KIND]}
            description="Where apps find your profile and posts."
            event={general}
            checks={checks}
            emptyText={missingText(
              GENERAL_LIST_KIND,
              "You have no general relay list. Add the relays where you already post so apps can find your posts.",
            )}
            canEdit={canEdit(GENERAL_LIST_KIND)}
            isDraft={isDraft}
            unanswered={unanswered}
            onSave={save}
          />
        </>
      )}

      {isDraft && !isLoading && (
        <p className="bg-info/10 border border-info/30 rounded-xl p-3 text-xs text-info">
          You&apos;re not signed in. Changes are queued for you to sign at the
          end.
        </p>
      )}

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
