import { isNip05Problem, type Nip05Result } from "../../../lib/nip05.ts";
import type { SectionOutcome } from "../accordion-types.ts";

/** What the section has found and what the user has done about it so far. */
export type ProfileProgress = {
  /** Non-standard fields found in the profile. */
  fields: readonly string[];
  /** Profile keys removed or queued for removal, `nip05` included. */
  removed: ReadonlySet<string>;
  nip05: Nip05Result;
  /** Removals are queued for a later sign-in instead of published. */
  queued: boolean;
};

function countFields(count: number): string {
  return `${count} non-standard ${count === 1 ? "field" : "fields"}`;
}

/** True while the address needs attention and has not been removed. */
export function addressNeedsAttention(progress: ProfileProgress): boolean {
  return isNip05Problem(progress.nip05) && !progress.removed.has("nip05");
}

export function profileOutcome(progress: ProfileProgress): SectionOutcome {
  const { fields, removed, nip05, queued } = progress;
  const removedFields = fields.filter((key) => removed.has(key));
  // Removing some fields and keeping others is a decision, not a leftover.
  const fieldsLeft = fields.length > 0 && removedFields.length === 0;
  const addressProblem = addressNeedsAttention(progress);
  const addressUnchecked =
    !removed.has("nip05") &&
    (nip05.status === "unavailable" || nip05.status === "checking");

  const summary: string[] = [];
  if (fieldsLeft) summary.push(`${countFields(fields.length)} left`);
  if (removedFields.length > 0)
    summary.push(
      `${countFields(removedFields.length)} ${queued ? "queued for removal" : "removed"}`,
    );
  if (addressProblem) summary.push("address needs attention");
  else if (removed.has("nip05"))
    summary.push(queued ? "address removal queued" : "address removed");
  else if (nip05.status === "verified") summary.push("address verified");
  else if (addressUnchecked) summary.push("address not checked");
  if (fields.length === 0 && summary.length < 2 && removed.size === 0)
    summary.unshift("No non-standard fields");

  const text = summary.join(", ");
  return {
    status: addressProblem
      ? "warning"
      : fieldsLeft || addressUnchecked
        ? "skipped"
        : removed.size > 0
          ? "fixed"
          : "clean",
    summary: text.charAt(0).toUpperCase() + text.slice(1),
    ...(removed.size > 0 && { detail: [...removed] }),
  };
}
