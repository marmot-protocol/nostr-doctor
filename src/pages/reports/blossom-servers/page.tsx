import { useEffect, useState, type ReactNode } from "react";
import type { EventTemplate } from "applesauce-core/helpers";
import { BLOSSOM_SERVER_LIST_KIND } from "applesauce-common/helpers/blossom";
import { removeRelayTag } from "applesauce-core/operations/tag/relay";
import { modifyPublicTags } from "applesauce-core/operations/tags";
import { factory } from "../../../lib/factory.ts";
import { eventStore } from "../../../lib/store.ts";
import type { SectionProps } from "../accordion-types.ts";
import {
  DraftNote,
  ErrorText,
  Fold,
  Loading,
  Status,
} from "../SectionParts.tsx";
import type { BlossomServersState } from "./loader.ts";

const servers = (count: number) =>
  count === 1 ? "1 media server" : `${count} media servers`;

function ServerRows({ urls, badge }: { urls: string[]; badge?: ReactNode }) {
  return (
    <ul className="flex flex-col">
      {urls.map((url) => (
        <li key={url} className="flex items-center gap-2 py-1 min-w-0">
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono text-xs text-base-content/80 break-all hover:underline"
          >
            {url.replace(/^https:\/\//, "").replace(/\/$/, "")}
          </a>
          {badge}
        </li>
      ))}
    </ul>
  );
}

export function ReportContent({
  subject,
  account,
  publish,
  loaderState,
  onDone,
  onContinue,
  isDoneSection,
}: SectionProps<BlossomServersState>) {
  const isLoading = !loaderState?.complete;
  const state = loaderState?.data;

  const isReadOnly = account === null;
  const statusByUrl = state?.statusByUrl ?? {};
  const [removedUrls, setRemovedUrls] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const urls = (state?.serverUrls ?? []).filter((url) => !removedUrls.has(url));
  const online = urls.filter((url) => statusByUrl[url] === "online");
  const offline = urls.filter((url) => statusByUrl[url] === "offline");
  const unknown = urls.filter(
    (url) => !online.includes(url) && !offline.includes(url),
  );

  const [reported, setReported] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const verdict = [
    offline.length > 0 && `${offline.length} offline`,
    unknown.length > 0 && `${unknown.length} couldn't be checked`,
  ]
    .filter(Boolean)
    .join(", ");
  const allOnline =
    urls.length === 1
      ? "Media server responds"
      : `All ${urls.length} media servers respond`;

  useEffect(() => {
    if (isLoading || reported) return;
    setReported(true);
    if (urls.length === 0)
      onDone({ status: "notfound", summary: "No media servers set" });
    else if (verdict)
      onDone({
        status: offline.length > 0 ? "error" : "warning",
        summary: verdict,
      });
    else onDone({ status: "clean", summary: allOnline });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading]);

  async function handleRemove() {
    setPublishing(true);
    setError(null);
    try {
      // Read fresh from event store at publish time to avoid dropping tags
      // added after this loader run.
      const existing = eventStore.getReplaceable(
        BLOSSOM_SERVER_LIST_KIND,
        subject.pubkey,
      );
      if (!existing) throw new Error("Could not find your media server list.");
      const draft: EventTemplate = await factory.modify(
        existing,
        modifyPublicTags(
          ...offline.map((url) => removeRelayTag(url, "server")),
        ),
      );
      await publish(draft);
      setRemovedUrls(new Set([...removedUrls, ...offline]));
      onDone({
        status: "fixed",
        summary: `${servers(offline.length)} ${isReadOnly ? "waiting to be removed" : "removed"}`,
      });
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "The request couldn't be sent. Try again.",
      );
    } finally {
      setPublishing(false);
    }
  }

  const canRemove = !isLoading && offline.length > 0 && !isDoneSection;

  return (
    <div className="flex flex-col gap-4 py-2">
      {isLoading && <Loading text="Checking your media servers…" />}
      {removedUrls.size > 0 && (
        <Status
          tone={isReadOnly ? "neutral" : "success"}
          title={
            isReadOnly
              ? "Removal is waiting for you to sign in."
              : `${servers(removedUrls.size)} removed`
          }
        />
      )}
      {!isLoading && verdict && (
        <Status
          tone={offline.length > 0 ? "warning" : "neutral"}
          title={verdict}
        >
          <ServerRows
            urls={offline}
            badge={<span className="badge badge-error badge-sm">Offline</span>}
          />
          <ServerRows
            urls={unknown}
            badge={
              <span className="badge badge-ghost badge-sm">Not checked</span>
            }
          />
        </Status>
      )}
      {!isLoading && !verdict && removedUrls.size === 0 && (
        <Status
          tone={urls.length > 0 ? "success" : "neutral"}
          title={urls.length > 0 ? allOnline : "No media servers set"}
        />
      )}
      {!isLoading && online.length > 0 && (
        <Fold label={`${online.length} working`}>
          <ServerRows urls={online} />
        </Fold>
      )}

      {canRemove && isReadOnly && <DraftNote />}
      {error && <ErrorText>{error}</ErrorText>}

      <div className="flex flex-col gap-2">
        {canRemove && (
          <button
            className="btn btn-primary btn-sm w-full"
            onClick={handleRemove}
            disabled={publishing}
          >
            {publishing ? (
              <span className="loading loading-spinner loading-xs" />
            ) : (
              `Remove ${offline.length} offline`
            )}
          </button>
        )}
        {!isDoneSection && (
          <button
            className={`btn btn-sm w-full ${isLoading || canRemove ? "btn-ghost" : "btn-primary"}`}
            disabled={publishing}
            onClick={() => {
              if (isLoading) onDone({ status: "skipped", summary: "Skipped" });
              onContinue();
            }}
          >
            {isLoading || canRemove ? "Skip" : "Continue"}
          </button>
        )}
      </div>
    </div>
  );
}

export default ReportContent;
