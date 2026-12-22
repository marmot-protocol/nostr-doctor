import { useEffect, useRef, useState } from "react";
import type { Subscription } from "rxjs";
import { backupFilename, backupLabels, type Backup } from "../lib/backup.ts";
import { loadBackup } from "../observable/loaders/backup.ts";

type BackupState =
  | { status: "idle" }
  | { status: "busy" }
  | { status: "error" }
  | { status: "ready"; backup: Backup; filename: string };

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

function BackupResult({
  backup,
  filename,
}: {
  backup: Backup;
  filename: string;
}) {
  const { events, notFound, failedRelays, totalRelays } = backup;
  if (events.length === 0)
    return (
      <div className="bg-warning/10 border border-warning/30 rounded-xl p-3 flex flex-col gap-1">
        <p className="text-sm font-medium text-base-content">No backup saved</p>
        <p>
          {failedRelays === totalRelays
            ? "No relays answered, so no file was saved. Check your connection and try again."
            : "Nothing was found for this account, so no file was saved."}
        </p>
        {failedRelays > 0 && failedRelays < totalRelays && (
          <p>{`${failedRelays} of ${totalRelays} relays couldn't be checked, so something may be missing or out of date.`}</p>
        )}
      </div>
    );
  return (
    <div
      className={`rounded-xl border p-3 flex flex-col gap-1 ${
        failedRelays > 0
          ? "bg-warning/10 border-warning/30"
          : "bg-success/10 border-success/30"
      }`}
    >
      <p className="text-sm font-medium text-base-content break-words">
        {events.length === 1
          ? `Saved 1 item to ${filename}`
          : `Saved ${events.length} items to ${filename}`}
      </p>
      {failedRelays > 0 && (
        <p>{`${failedRelays} of ${totalRelays} relays couldn't be checked, so something may be missing or out of date.`}</p>
      )}
      <p>{`Included: ${backupLabels(events.map(({ kind }) => kind))}`}</p>
      {notFound.length > 0 && (
        <p>{`Not found (may not exist): ${backupLabels(notFound)}`}</p>
      )}
    </div>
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
          setState({ status: "ready", backup, filename });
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
        {saved ? "Download again" : "Download a backup"}
      </button>
      <div role="status" className="w-full">
        {busy && <p>Collecting your data. This can take up to 20 seconds.</p>}
        {state.status === "error" && (
          <p className="text-error">The file couldn't be created. Try again.</p>
        )}
        {state.status === "ready" && (
          <BackupResult backup={state.backup} filename={state.filename} />
        )}
      </div>
      <p id="backup-note">
        {"Save a file with signed copies of your profile, follows, and lists."}{" "}
        {
          "Encrypted parts stay encrypted, and your private key is not included. Nostr Doctor can't restore from this backup."
        }
      </p>
    </div>
  );
}

export default BackupDownload;
