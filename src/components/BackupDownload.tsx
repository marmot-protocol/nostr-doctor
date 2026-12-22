import { useEffect, useRef, useState } from "react";
import type { Subscription } from "rxjs";
import { backupFilename, backupLabels, type Backup } from "../lib/backup.ts";
import { Fold } from "../pages/reports/SectionParts.tsx";
import { loadBackup } from "../observable/loaders/backup.ts";

type BackupState =
  | { status: "idle" }
  | { status: "busy" }
  | { status: "error" }
  | { status: "ready"; backup: Backup };

function saveFile(filename: string, content: string) {
  const url = URL.createObjectURL(
    new Blob([content], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  // Some browsers read the file only after the click has returned.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function BackupResult({ backup }: { backup: Backup }) {
  const { events, notFound, failedRelays, totalRelays } = backup;
  const saved = events.length > 0;
  return (
    <>
      <p
        className={`text-sm font-medium ${saved ? "text-base-content" : "text-warning"}`}
      >
        {!saved
          ? "Nothing found, so no file was saved."
          : events.length === 1
            ? "Saved 1 item"
            : `Saved ${events.length} items`}
      </p>
      {failedRelays > 0 && (
        <p>
          {saved
            ? `${failedRelays} of ${totalRelays} relays didn't answer, so something may be missing.`
            : `${failedRelays} of ${totalRelays} relays didn't answer. Try again.`}
        </p>
      )}
      {saved && (
        <Fold label="What's included">
          <p>{backupLabels(events.map(({ kind }) => kind))}</p>
          {notFound.length > 0 && (
            <p className="mt-1">{`Not found: ${backupLabels(notFound)}`}</p>
          )}
          <p className="mt-1">
            Encrypted parts stay encrypted. Your private key isn't included.
          </p>
        </Fold>
      )}
    </>
  );
}

/** Lets anyone save the account's signed public data before changing it. */
function BackupDownload({ pubkey }: { pubkey: string }) {
  const [state, setState] = useState<BackupState>({ status: "idle" });
  const loading = useRef<Subscription | null>(null);

  useEffect(() => () => loading.current?.unsubscribe(), []);

  function handleDownload() {
    setState({ status: "busy" });
    loading.current = loadBackup(pubkey).subscribe({
      next: (backup) => {
        const filename = backupFilename(pubkey, new Date());
        try {
          if (backup.events.length > 0)
            saveFile(filename, JSON.stringify(backup.events, null, 2));
          setState({ status: "ready", backup });
        } catch {
          setState({ status: "error" });
        }
      },
      error: () => setState({ status: "error" }),
    });
  }

  const busy = state.status === "busy";
  const saved = state.status === "ready" && state.backup.events.length > 0;
  return (
    <div className="w-full max-w-md mx-auto flex flex-col items-center gap-2 text-center text-xs text-base-content/60">
      <button
        className="btn btn-outline btn-sm"
        onClick={handleDownload}
        disabled={busy}
        aria-describedby="backup-note"
      >
        {busy && <span className="loading loading-spinner loading-xs" />}
        {saved ? "Download again" : "Download backup"}
      </button>
      <div role="status" className="w-full">
        {busy && <p>Collecting your data, up to 20 seconds…</p>}
        {state.status === "error" && (
          <p className="text-error">The file couldn't be created. Try again.</p>
        )}
        {state.status === "ready" && <BackupResult backup={state.backup} />}
      </div>
      <p id="backup-note">
        Saves your public profile and lists. Can't be restored here.
      </p>
    </div>
  );
}

export default BackupDownload;
