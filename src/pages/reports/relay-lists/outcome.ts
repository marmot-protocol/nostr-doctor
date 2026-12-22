import type { RelayChecks } from "../../../lib/relays/health.ts";
import type { RelayWarning } from "../../../lib/relays/warnings.ts";
import type { SectionOutcome } from "../accordion-types.ts";

export const editedSummary = (isDraft: boolean) =>
  isDraft ? "Relay lists waiting to be updated" : "Relay lists updated";

/** A clean result has to cover every relay. */
export function uncheckedOutcome(
  urls: string[],
  checks: RelayChecks,
): SectionOutcome | null {
  const unchecked = urls.filter((url) => checks[url]?.state !== "healthy");
  return unchecked.length === 0
    ? null
    : {
        status: "warning",
        summary: `No problems found, but ${unchecked.length} of ${urls.length} relays couldn't be checked`,
      };
}

export function relayListsOutcome({
  warnings,
  checks,
  urls,
  hasInbox,
  hasGeneral,
  canPublish,
  edited,
  isDraft,
}: {
  warnings: RelayWarning[];
  checks: RelayChecks;
  /** Every relay in either list. */
  urls: string[];
  /** null when too few relays answered to tell. */
  hasInbox: boolean | null;
  hasGeneral: boolean | null;
  /** Some general relay takes the account's posts. */
  canPublish: boolean;
  edited: boolean;
  /** Signed out: edits are queued, not published. */
  isDraft: boolean;
}): SectionOutcome {
  const problems = warnings.filter((warning) => warning.severity !== "notice");
  const [first] = problems;
  if (first) {
    const affected = new Set(problems.flatMap((warning) => warning.relays));
    const listWide = problems.some((warning) => warning.relays.length === 0);
    return {
      status: first.severity === "critical" ? "error" : "warning",
      summary:
        first.severity === "critical" || (problems.length === 1 && listWide)
          ? first.title
          : listWide
            ? `${problems.length} relay problems found`
            : `${affected.size} relay${affected.size === 1 ? " needs" : "s need"} attention`,
      detail: problems.map((warning) => warning.title),
    };
  }
  if (hasInbox === false)
    return {
      status: "warning",
      summary: "No inbox relays",
    };
  if (hasInbox === null || hasGeneral === null)
    return { status: "warning", summary: "Couldn't load all your relay lists" };
  if (!hasGeneral) return { status: "warning", summary: "No general relays" };
  if (!canPublish)
    return {
      status: "warning",
      summary: "Relays are set for reading only, not publishing",
    };
  if (edited) return { status: "fixed", summary: editedSummary(isDraft) };
  const unchecked = uncheckedOutcome(urls, checks);
  if (unchecked) return unchecked;
  return {
    status: "clean",
    summary:
      warnings.length > 0
        ? `All ${urls.length} relays work; ${warnings.length} suggestion${warnings.length === 1 ? "" : "s"}`
        : `All ${urls.length} relays work`,
  };
}
