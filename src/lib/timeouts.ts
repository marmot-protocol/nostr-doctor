// ---------------------------------------------------------------------------
// Shared timeout constants for report pages
//
// Import from here instead of declaring local constants in each report file.
// All values are in milliseconds.
// ---------------------------------------------------------------------------

/**
 * How long to wait for a Nostr event (kind:0, kind:3, kind:10007, kind:10002,
 * etc.) to arrive from relays before treating it as not found.
 * Applied as an RxJS `timeout` operator on the event stream.
 */
export const EVENT_LOAD_TIMEOUT_MS = 10_000;

/**
 * How long to wait for the subject's outbox relay list (kind:10002 write
 * relays) before proceeding with fallback relays only.
 * Shorter than EVENT_LOAD_TIMEOUT_MS because outboxes are a pre-step and
 * the report can fall back to LOOKUP_RELAYS.
 */
export const OUTBOX_LOAD_TIMEOUT_MS = 8_000;

/**
 * How long to wait for a single relay subscription request (e.g. per-relay
 * REQ for metadata events, or NIP-11 information document fetch).
 */
export const RELAY_REQUEST_TIMEOUT_MS = 8_000;

/**
 * How long the relay copy check waits for the subject's relay list before it
 * starts with the lookup relays alone.
 */
export const COPIES_OUTBOX_WAIT_MS = 4_000;

/** How long to wait for a NIP-05 server, including reading its answer. */
export const NIP05_TIMEOUT_MS = 6_000;

/**
 * How long the profile check keeps listening for a newer profile after the
 * first copy arrives, because the fastest relay may hold an old one.
 */
export const PROFILE_SETTLE_MS = 1_000;

/** The same for the media server list, before its servers are judged. */
export const LIST_SETTLE_MS = 1_000;

/**
 * Cap for the relay list checks. They find the lists, then the copies on the
 * account's own relays, then probe every listed relay.
 */
export const RELAY_LIST_TIMEOUT_MS = 25_000;

/**
 * The Maximum time to wait for the entire loader to complete.
 */
export const LOADER_TIMEOUT_MS = 30_000;

/**
 * How long to wait for one relay to connect and answer a published event.
 * Sends run in parallel, so this also bounds a whole broadcast.
 */
export const BROADCAST_TIMEOUT_MS = 25_000;

/**
 * Delay before auto-advancing to the next report after an all-clear result
 * or a successful publish. Gives the user enough time to read what was checked
 * and why it matters before moving on.
 */
export const AUTO_ADVANCE_MS = 3_000;

/** Hard per-package worker budget; termination also cancels stalled crypto work. */
export const KEY_PACKAGE_VALIDATION_TIMEOUT_MS = 5_000;
