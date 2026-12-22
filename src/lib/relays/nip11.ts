// ---------------------------------------------------------------------------
// Relay limits from the NIP-11 information document.
//
// The document comes from an untrusted server. Only numbers and booleans are
// read from it; names, descriptions and icons are never shown.
// ---------------------------------------------------------------------------

import { RELAY_REQUEST_TIMEOUT_MS } from "../timeouts.ts";

export type RelayLimits = {
  /** Largest serialized event the relay accepts, in bytes. */
  maxEventBytes?: number;
  minPow?: number;
  authRequired: boolean;
  paymentRequired: boolean;
  restrictedWrites: boolean;
};

const MAX_DOCUMENT_BYTES = 64 * 1024;
/** `["EVENT",` and `]` wrap an event inside a client message. */
const EVENT_MESSAGE_OVERHEAD = 10;

function count(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? value
    : undefined;
}

export function parseRelayLimits(document: unknown): RelayLimits | null {
  if (typeof document !== "object" || document === null) return null;
  const raw = (document as Record<string, unknown>).limitation;
  const limitation =
    typeof raw === "object" && raw !== null
      ? (raw as Record<string, unknown>)
      : {};
  const message = count(limitation.max_message_length);
  const content = count(limitation.max_content_length);
  const caps = [
    ...(message ? [Math.max(0, message - EVENT_MESSAGE_OVERHEAD)] : []),
    ...(content ? [content] : []),
  ];
  return {
    maxEventBytes: caps.length ? Math.min(...caps) : undefined,
    minPow: count(limitation.min_pow_difficulty),
    authRequired: limitation.auth_required === true,
    paymentRequired: limitation.payment_required === true,
    restrictedWrites: limitation.restricted_writes === true,
  };
}

async function readCapped(response: Response): Promise<string | null> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > MAX_DOCUMENT_BYTES) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

/** Null means the limits are unknown, which is never reported as a problem. */
export async function fetchRelayLimits(
  url: string,
): Promise<RelayLimits | null> {
  try {
    const response = await fetch(url.replace(/^ws/, "http"), {
      headers: { Accept: "application/nostr+json" },
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(RELAY_REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const text = await readCapped(response);
    return text === null ? null : parseRelayLimits(JSON.parse(text));
  } catch {
    return null;
  }
}
