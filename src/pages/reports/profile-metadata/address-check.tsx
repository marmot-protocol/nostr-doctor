import {
  formatNip05,
  isNip05Problem,
  type Nip05Result,
} from "../../../lib/nip05.ts";

const MAX_SHOWN = 100;

type Tone = "success" | "warning" | "error" | "neutral";

const TONE_CLASSES: Record<Tone, string> = {
  success: "bg-success/10 border-success/30",
  warning: "bg-warning/10 border-warning/30",
  error: "bg-error/5 border-error/30",
  neutral: "bg-base-200/60 border-base-content/10",
};

type Message = { tone: Tone; title: string; body: string };

function describe(result: Exclude<Nip05Result, { status: "none" }>): Message {
  if (result.status === "malformed")
    return {
      tone: "warning",
      title: "Not a valid Nostr address",
      body: "The text in the profile isn't a usable address and should look like name@example.com. Edit it in a Nostr app, or remove it.",
    };

  const { domain } = result.address;
  switch (result.status) {
    case "verified":
      return {
        tone: "success",
        title: "Address verified",
        body: `${domain} confirms this address belongs to this account, so apps can show it as verified.`,
      };
    case "mismatch":
      return {
        tone: "error",
        title: "Address belongs to another account",
        body: `${domain} lists this name under a different account, so apps won't show it as verified. Ask whoever runs ${domain} to correct it, or remove it from the profile.`,
      };
    case "missing":
      return {
        tone: "warning",
        title: "Address not listed",
        body: `${domain} answered but doesn't list this name, so apps won't show it as verified. Ask whoever runs ${domain} to add it, or remove it from the profile.`,
      };
    case "bad-entry":
      return {
        tone: "warning",
        title: "Address entry can't be confirmed",
        body: `${domain} lists this name, but the account listed with it is in the wrong format, so apps can't confirm it. Ask whoever runs ${domain} to fix the entry, or remove it from the profile.`,
      };
    // The page's own deadline can end the loader before the server answers.
    case "checking":
    case "unavailable": {
      const reason = result.status === "checking" ? "timeout" : result.reason;
      const status =
        result.status === "checking" ? undefined : result.httpStatus;
      const bodies: Record<typeof reason, string> = {
        unreachable: `We couldn't check ${domain} from this browser because it may be offline or not allow checks from other websites. It may still work fine in apps.`,
        timeout: `${domain} took too long to answer, so we couldn't check it. It may still work in apps.`,
        http: `${domain} answered with an error (${status}), so we couldn't check it. It may still work in apps.`,
        "bad-response": `${domain} answered, but not with a list we could read, so we couldn't check this address.`,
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
  if (result.status === "none")
    return (
      <p className="text-xs text-base-content/50">
        No Nostr address is set, and that's fine because it's optional.
      </p>
    );

  if (removed)
    return (
      <div
        role="status"
        className={`rounded-xl border p-4 text-sm text-base-content/70 ${TONE_CLASSES[isReadOnly ? "neutral" : "success"]}`}
      >
        {isReadOnly
          ? "Removal is queued. Sign in as this account to publish it."
          : "Address removed. The rest of the profile is unchanged."}
      </div>
    );

  const { tone, title, body } = describe(result);
  const shown =
    "address" in result
      ? formatNip05(result.address)
      : typeof value === "string"
        ? value
        : JSON.stringify(value);

  return (
    <div
      className={`rounded-xl border p-4 flex flex-col gap-2 ${TONE_CLASSES[tone]}`}
    >
      <p className="text-xs text-base-content/60">
        Nostr address <span className="opacity-70">(NIP-05)</span>
      </p>
      <p className="font-mono text-xs text-base-content/70 break-all">
        {shown.length > MAX_SHOWN ? `${shown.slice(0, MAX_SHOWN)}…` : shown}
      </p>
      <p className="text-sm font-medium text-base-content">{title}</p>
      <p className="text-xs text-base-content/70 break-words">{body}</p>
      {isNip05Problem(result) && (
        <button
          className="btn btn-outline btn-sm self-start mt-1"
          onClick={onRemove}
          disabled={publishing}
        >
          {isReadOnly ? "Queue removal from profile" : "Remove from profile"}
        </button>
      )}
    </div>
  );
}
