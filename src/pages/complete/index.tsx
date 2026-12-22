import { Link, Navigate } from "react-router";
import { use$ } from "applesauce-react/hooks";
import { useReport } from "../../context/ReportContext.tsx";
import { subjectPubkey$ } from "../../lib/subjectPubkey.ts";
import { draftEvents$ } from "../../lib/draftEvents.ts";
import { isUnresolved, sectionOutcomes$ } from "../../lib/sectionOutcomes.ts";
import REPORT_SECTIONS from "../reports/sections.tsx";
import doctorLogo from "../../assets/nostr-doctor.webp";
import BackupDownload from "../../components/BackupDownload.tsx";
import Footer from "../../components/Footer.tsx";
import { startOver } from "./start-over.ts";
import SelfView from "./SelfView.tsx";
import ReadOnlyView from "./ReadOnlyView.tsx";

// ---------------------------------------------------------------------------
// CompleteView — orchestrator
//
// Resolves which branch to render based on two orthogonal questions:
//   1. Is there an account? (read-only vs signed-in)
//   2. Is the account the same person as the subject? (self vs cross-user)
//
// All state is read from ReportContext (account) and subjectPubkey$.
// ---------------------------------------------------------------------------

function CompleteView() {
  const { account } = useReport();

  // Stable identity of the person being diagnosed
  const originalSubjectPubkey = use$(subjectPubkey$);

  // Signer pubkey from the active account (same source as context)
  const signerPubkey = account?.pubkey ?? null;

  const draftEvents = use$(draftEvents$);
  const sectionOutcomes = use$(sectionOutcomes$);

  const isReadOnly = account === null;
  const isCrossUser =
    !isReadOnly &&
    signerPubkey !== null &&
    signerPubkey !== originalSubjectPubkey;

  const draftArray = Object.values(draftEvents);

  // Unvalidated or incomplete checks must not turn into a healthy summary.
  const outcomes = REPORT_SECTIONS.flatMap(({ name, label }) => {
    const outcome = sectionOutcomes[name];
    return outcome ? [{ label, ...outcome }] : [];
  });
  const shared = {
    draftEvents: draftArray,
    unresolved: outcomes.filter(isUnresolved),
    repaired: outcomes.some(({ status }) => status === "fixed"),
  };

  // Signed in as someone else — hand off to the dedicated referral flow
  if (isCrossUser) {
    return <Navigate to="/complete/referral" replace />;
  }

  return (
    <div className="min-h-screen bg-base-200 py-8 px-4 flex flex-col items-center gap-0">
      <div className="w-full max-w-2xl flex flex-col gap-6">
        {/* Header — matches accordion page */}
        <div className="flex flex-col items-center text-center gap-4">
          <Link to="/">
            <img
              src={doctorLogo}
              alt="Nostr Doctor logo"
              className="w-20 h-auto"
            />
          </Link>
        </div>

        {/* Summary card */}
        <div className="bg-base-100 rounded-2xl border border-base-content/15 p-5 shadow-md flex flex-col gap-4">
          {isReadOnly ? (
            <ReadOnlyView
              {...shared}
              subjectPubkey={originalSubjectPubkey ?? ""}
            />
          ) : (
            <SelfView {...shared} />
          )}
          <button className="btn btn-ghost btn-sm w-full" onClick={startOver}>
            Start over
          </button>
        </div>

        {originalSubjectPubkey && (
          <BackupDownload pubkey={originalSubjectPubkey} />
        )}
      </div>
      <Footer />
    </div>
  );
}

export default CompleteView;
