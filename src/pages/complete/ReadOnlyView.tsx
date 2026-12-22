import { useState } from "react";
import { useNavigate } from "react-router";
import { ExtensionMissingError } from "applesauce-signers/signers";
import { ExtensionAccount } from "applesauce-accounts/accounts";
import { manager } from "../../lib/accounts.ts";
import { ErrorText } from "../reports/SectionParts.tsx";
import { DraftList, NothingToPublish, type SummaryProps } from "./_shared.tsx";

// ---------------------------------------------------------------------------
// InlineExtensionSignIn
//
// Tries to connect the browser extension and checks whether its pubkey matches
// the subject. If it matches, activates the account so CompleteView re-renders
// into SelfView and the user can publish immediately. If it doesn't match,
// shows a mismatch warning and falls back to the full sign-in flow.
// ---------------------------------------------------------------------------

function InlineExtensionSignIn({ subjectPubkey }: { subjectPubkey: string }) {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleConnect() {
    setLoading(true);
    setError(null);
    try {
      const account = await ExtensionAccount.fromExtension();
      if (account.pubkey === subjectPubkey) {
        // Pubkey matches — activate immediately, CompleteView will re-render
        manager.addAccount(account);
        manager.setActive(account);
      } else {
        // Pubkey mismatch — don't activate, explain and offer full sign-in
        setError(
          "This extension uses a different account. Try signing in another way.",
        );
      }
    } catch (err) {
      if (err instanceof ExtensionMissingError) {
        setError("No Nostr browser extension found.");
      } else {
        setError(
          err instanceof Error ? err.message : "Extension connection failed.",
        );
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <button
        className="btn btn-primary btn-sm w-full"
        onClick={handleConnect}
        disabled={loading}
      >
        {loading ? (
          <>
            <span className="loading loading-spinner loading-sm" />
            Connecting…
          </>
        ) : (
          <>
            <svg
              className="size-4"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M13 10V3L4 14h7v7l9-11h-7z"
              />
            </svg>
            Sign in with browser extension
          </>
        )}
      </button>
      {error && <ErrorText>{error}</ErrorText>}
      <button
        className="btn btn-ghost btn-sm w-full"
        onClick={() =>
          navigate(`/signin?redirect=${encodeURIComponent("/complete")}`)
        }
      >
        More sign-in options
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// ReadOnlyView — no signer present
// ---------------------------------------------------------------------------

function ReadOnlyView({
  draftEvents,
  subjectPubkey,
  ...rest
}: SummaryProps & { subjectPubkey: string }) {
  if (draftEvents.length === 0) return <NothingToPublish {...rest} />;
  return (
    <>
      <DraftList
        events={draftEvents}
        subtitle="Sign in with this account to publish them."
      />
      <InlineExtensionSignIn subjectPubkey={subjectPubkey} />
    </>
  );
}

export default ReadOnlyView;
