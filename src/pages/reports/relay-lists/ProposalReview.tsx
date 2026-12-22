import { useState } from "react";
import type {
  ListProposal,
  ProposalEntry,
} from "../../../lib/relays/repair.ts";
import { Fold } from "../SectionParts.tsx";
import { displayRelay } from "./display.ts";

function Entries({
  title,
  entries,
  color,
}: {
  title: string;
  entries: ProposalEntry[];
  color: string;
}) {
  if (entries.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <h5 className={`text-xs font-semibold ${color}`}>{title}</h5>
      <ul className="flex flex-col gap-1">
        {entries.map((entry) => (
          <li key={entry.url} className="flex flex-wrap gap-x-2 text-xs">
            <span className="font-mono break-all">
              {displayRelay(entry.url)}
            </span>
            {entry.reason && (
              <span className="text-base-content/60">{entry.reason}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Shows exactly what will change. Nothing is signed until Apply. */
export function ProposalReview({
  proposals,
  listName,
  isDraft,
  unanswered,
  children,
  onApply,
  onCancel,
}: {
  proposals: ListProposal[];
  listName: (kind: number) => string;
  /** Signed out: changes are queued for signing at the end. */
  isDraft: boolean;
  /** The account's relays that may hold a newer list. */
  unanswered: string[];
  children?: React.ReactNode;
  onApply: () => Promise<void>;
  onCancel: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function apply() {
    setSaving(true);
    setError(null);
    try {
      await onApply();
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Couldn't save the changes.",
      );
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-4 rounded-xl border border-primary/40 p-4">
      <h4 className="text-sm font-semibold">Review changes</h4>
      {proposals.map((proposal) => (
        <div key={proposal.kind} className="flex flex-col gap-2">
          {proposals.length > 1 && (
            <p className="text-sm font-medium">{listName(proposal.kind)}</p>
          )}
          <Entries
            title="Removing"
            entries={proposal.removing}
            color="text-error"
          />
          <Entries
            title="Adding"
            entries={proposal.adding}
            color="text-success"
          />
          {proposal.keeping.length > 0 && (
            <Fold label={`Keeping ${proposal.keeping.length}`}>
              <ul className="flex flex-col gap-1">
                {proposal.keeping.map((url) => (
                  <li key={url} className="font-mono break-all">
                    {displayRelay(url)}
                  </li>
                ))}
              </ul>
            </Fold>
          )}
        </div>
      ))}
      {unanswered.length > 0 && (
        <p className="text-xs text-warning break-words">
          This may replace a newer list because these didn&apos;t answer:{" "}
          {unanswered.map(displayRelay).join(", ")}
        </p>
      )}
      {children}
      {error && (
        <p role="alert" className="text-xs text-error">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button
          className="btn btn-primary btn-sm flex-1"
          onClick={apply}
          disabled={saving}
        >
          {saving ? (
            <span
              className="loading loading-spinner loading-xs"
              aria-label="Saving"
            />
          ) : isDraft ? (
            "Save for later"
          ) : (
            "Apply changes"
          )}
        </button>
        <button
          className="btn btn-ghost btn-sm flex-1"
          onClick={onCancel}
          disabled={saving}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
