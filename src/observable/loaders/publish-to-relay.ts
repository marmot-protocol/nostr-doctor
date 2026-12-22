import type { NostrEvent } from "applesauce-core/helpers";
import { firstValueFrom } from "rxjs";
import type { SendOutcome } from "../../lib/relay-copies.ts";
import { pool } from "../../lib/relay.ts";
import { BROADCAST_TIMEOUT_MS } from "../../lib/timeouts.ts";

/** Publishes a signed event to one relay and reports what the relay said. */
export async function publishToRelay(
  url: string,
  event: NostrEvent,
): Promise<SendOutcome> {
  const relay = pool.relay(url);
  // The relay already asked for a sign-in, and publishing would wait for it.
  if (
    !relay.authenticated &&
    (await firstValueFrom(relay.authRequiredForPublish$))
  )
    return "refused";
  try {
    const { ok, message } = await relay.publish(event, {
      retries: false,
      timeout: BROADCAST_TIMEOUT_MS,
    });
    if (ok || message?.startsWith("duplicate:")) return "accepted";
    // applesauce reports a missing reply as a refusal with this message. The
    // two prefixes stand for passing trouble, so trying again can help.
    return message === "Timeout" || /^(rate-limited|error):/.test(message ?? "")
      ? "silent"
      : "refused";
  } catch (error) {
    return error instanceof Error && error.message.startsWith("auth-required:")
      ? "refused"
      : "silent";
  }
}
