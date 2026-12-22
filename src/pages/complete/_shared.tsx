import type { NostrEvent } from "applesauce-core/helpers";
import { getEventUID } from "applesauce-core/helpers";
import { deletedItems } from "../../lib/deletion-relays.ts";
import { dropDraft } from "../../lib/draftEvents.ts";
import { Status, type Tone } from "../reports/SectionParts.tsx";

// ---------------------------------------------------------------------------
// Shared atoms used across complete/ views
// ---------------------------------------------------------------------------

export function CompleteHeader({
  tone,
  title,
  subtitle,
}: {
  tone: Tone;
  title: string;
  subtitle?: string;
}) {
  return (
    <Status tone={tone} title={title} heading>
      {subtitle && <p>{subtitle}</p>}
    </Status>
  );
}

const LABELS: Record<number, string> = {
  0: "Profile",
  3: "Follow list",
  10002: "General relays",
  10006: "Blocked relays",
  10007: "Search relays",
  10012: "Favorite relays",
  10050: "Inbox relays",
  10063: "Media servers",
};

function draftLabel(event: NostrEvent): string {
  if (event.kind !== 5) return LABELS[event.kind] ?? `Kind ${event.kind}`;
  const kinds = event.tags.filter(([name]) => name === "k").map(([, k]) => k);
  if (kinds.includes("30443")) return "Chat device removal";
  if (kinds.includes("443") || kinds.includes("10051"))
    return "Old chat data removal";
  return "Removal request";
}

/** Every fix waiting to be published, each of which can be dropped. */
export function DraftList({
  events,
  subtitle,
  disabled,
}: {
  events: NostrEvent[];
  subtitle: string;
  disabled?: boolean;
}) {
  return (
    <>
      <CompleteHeader
        tone="warning"
        title={`${events.length} ${events.length === 1 ? "fix" : "fixes"} ready to publish`}
        subtitle={subtitle}
      />
      <ul className="flex flex-col divide-y divide-base-200">
        {events.map((event) => {
          const label = draftLabel(event);
          const [first, ...more] = deletedItems(event);
          return (
            <li
              key={getEventUID(event)}
              className="flex items-center gap-3 py-2 min-w-0"
            >
              <span className="text-sm shrink-0">{label}</span>
              <span className="text-xs text-base-content/50 font-mono truncate min-w-0 flex-1">
                {first &&
                  `${first.slice(0, 12)}…${more.length > 0 ? ` +${more.length}` : ""}`}
              </span>
              <button
                className="btn btn-ghost btn-xs"
                disabled={disabled}
                onClick={() => dropDraft(event)}
                aria-label={`Remove ${label}`}
              >
                Remove
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

export type SummaryProps = {
  draftEvents: NostrEvent[];
  /** Checks without a clean or repaired result. */
  unresolved: { label: string; summary: string }[];
  /** Whether any section reported a repair, queued ones included. */
  repaired: boolean;
};

/** The summary when nothing is waiting to be published. */
export function NothingToPublish({
  unresolved,
  repaired,
  heading = true,
}: Omit<SummaryProps, "draftEvents"> & { heading?: boolean }) {
  if (unresolved.length === 0)
    return (
      <CompleteHeader
        tone="success"
        title={repaired ? "Nothing left to publish" : "No problems found"}
      />
    );
  return (
    <Status tone="warning" title="Some checks need attention" heading={heading}>
      <ul className="flex flex-col gap-1">
        {unresolved.map(({ label, summary }) => (
          <li key={label}>
            <span className="text-base-content">{label}</span>
            {`: ${summary}`}
          </li>
        ))}
      </ul>
    </Status>
  );
}
