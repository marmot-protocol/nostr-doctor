import { useState } from "react";
import type { NostrEvent } from "applesauce-core/helpers";
import { useReport } from "../../context/ReportContext.tsx";
import { dropDraft } from "../../lib/draftEvents.ts";
import { ErrorText } from "../reports/SectionParts.tsx";
import {
  CompleteHeader,
  DraftList,
  NothingToPublish,
  type SummaryProps,
} from "./_shared.tsx";

// ---------------------------------------------------------------------------
// PublishDrafts
// ---------------------------------------------------------------------------

type PublishState =
  | { status: "idle" }
  | { status: "publishing" }
  | { status: "error"; message: string };

function PublishDrafts({
  draftEvents,
  onPublished,
}: {
  draftEvents: NostrEvent[];
  /** Whether the last attempt has published every fix so far. */
  onPublished: (all: boolean) => void;
}) {
  const { publish } = useReport();
  const [state, setState] = useState<PublishState>({ status: "idle" });

  async function handlePublish() {
    setState({ status: "publishing" });
    onPublished(true);
    // Published fixes leave the list, so trying again never repeats them.
    const results = await Promise.allSettled(
      draftEvents.map(async (draft) => {
        await publish(draft);
        dropDraft(draft);
      }),
    );
    const failed = results.find((result) => result.status === "rejected");
    if (!failed) return;
    onPublished(false);
    setState({
      status: "error",
      message:
        failed.reason instanceof Error
          ? failed.reason.message
          : "The request couldn't be sent. Try again.",
    });
  }

  const publishing = state.status === "publishing";
  return (
    <>
      <DraftList
        events={draftEvents}
        subtitle="Remove any you don't want."
        disabled={publishing}
      />
      {state.status === "error" && <ErrorText>{state.message}</ErrorText>}
      <button
        className="btn btn-primary btn-sm w-full"
        onClick={handlePublish}
        disabled={publishing}
      >
        {publishing ? (
          <>
            <span className="loading loading-spinner loading-xs" />
            Publishing…
          </>
        ) : (
          `Publish ${draftEvents.length} ${draftEvents.length === 1 ? "fix" : "fixes"}`
        )}
      </button>
    </>
  );
}

// ---------------------------------------------------------------------------
// SelfView — signed in as the subject being diagnosed
// ---------------------------------------------------------------------------

function SelfView({ draftEvents, ...rest }: SummaryProps) {
  const [published, setPublished] = useState(false);
  if (draftEvents.length > 0)
    return (
      <PublishDrafts draftEvents={draftEvents} onPublished={setPublished} />
    );
  if (published)
    return (
      <>
        <CompleteHeader tone="success" title="All fixes published" />
        {rest.unresolved.length > 0 && (
          <NothingToPublish {...rest} heading={false} />
        )}
      </>
    );
  return <NothingToPublish {...rest} />;
}

export default SelfView;
