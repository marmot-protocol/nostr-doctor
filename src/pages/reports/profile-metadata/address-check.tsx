import {
  formatNip05,
  isNip05Problem,
  type Nip05Result,
} from "../../../lib/nip05.ts";
import { shortValue } from "../../../lib/profile-value.ts";
import { Status, type Tone } from "../SectionParts.tsx";

const MAX_SHOWN = 100;

type Message = { tone: Tone; title: string; body: string };

function describe(result: Exclude<Nip05Result, { status: "none" }>): Message {
  if (result.status === "malformed")
    return {
      tone: "warning",
      title: "Not a valid Nostr address",
      body: "It should look like name@example.com.",
    };

  const { domain } = result.address;
  switch (result.status) {
    case "verified":
      return {
        tone: "success",
        title: "Address verified",
        body: "Apps can show it as verified.",
      };
    case "mismatch":
      return {
        tone: "error",
        title: "Address belongs to another account",
        body: `Ask ${domain} to correct it, or remove it.`,
      };
    case "missing":
      return {
        tone: "warning",
        title: "Address not listed",
        body: `Ask ${domain} to add this name, or remove it.`,
      };
    case "bad-entry":
      return {
        tone: "warning",
        title: "Address entry is broken",
        body: `Ask ${domain} to fix it, or remove it.`,
      };
    // The page's own deadline can end the loader before the server answers.
    case "checking":
    case "unavailable": {
      const reason = result.status === "checking" ? "timeout" : result.reason;
      const status =
        result.status === "checking" ? undefined : result.httpStatus;
      const bodies: Record<typeof reason, string> = {
        unreachable: `${domain} didn't answer. It may still work in apps.`,
        timeout: `${domain} took too long. It may still work in apps.`,
        http: `${domain} sent an error (${status}). It may still work in apps.`,
        "bad-response": `${domain} sent an unreadable reply.`,
      };
      return {
        tone: "neutral",
        title: "Couldn't check this address",
        body: bodies[reason],
      };
    }
  }
}

/** The verdict on the profile's Nostr address, with an optional removal. */
export function AddressCheck({
  result,
  value,
  removed,
  isReadOnly,
  publishing,
  onRemove,
}: {
  result: Nip05Result;
  /** The untrusted `nip05` value from the profile. */
  value: unknown;
  removed: boolean;
  isReadOnly: boolean;
  publishing: boolean;
  onRemove: () => void;
}) {
  if (removed)
    return (
      <Status
        tone={isReadOnly ? "neutral" : "success"}
        title={
          isReadOnly
            ? "Removal is waiting for you to sign in."
            : "Address removed"
        }
      />
    );
  if (result.status === "none")
    return (
      <Status tone="neutral" title="No Nostr address set. It's optional." />
    );

  const { tone, title, body } = describe(result);
  const shown =
    "address" in result
      ? shortValue(formatNip05(result.address), MAX_SHOWN)
      : shortValue(value, MAX_SHOWN);

  return (
    <Status tone={tone} title={title}>
      <p className="font-mono break-all">{shown}</p>
      <p>{body}</p>
      {isNip05Problem(result) && (
        <button
          className="btn btn-outline btn-xs self-start mt-1"
          onClick={onRemove}
          disabled={publishing}
        >
          Remove from profile
        </button>
      )}
    </Status>
  );
}
