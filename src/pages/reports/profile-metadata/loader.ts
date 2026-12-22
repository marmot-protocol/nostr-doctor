// ---------------------------------------------------------------------------
// Profile Metadata loader
//
// Fetches the subject's kind:0 event, derives non-standard fields from its
// content JSON and looks up its NIP-05 address.
//
// Pattern: kind:0 updates until settled → switchMap(NIP-05 lookup) →
//          catchError → shareReplay(1)
// The page layer applies takeUntil(timer(N)) + toLoaderState().
// ---------------------------------------------------------------------------

import type { User } from "applesauce-common/casts";
import type { NostrEvent } from "applesauce-core/helpers";
import { connect, of, shareReplay, timer, type Observable } from "rxjs";
import {
  catchError,
  filter,
  map,
  switchMap,
  take,
  takeUntil,
} from "rxjs/operators";
import { checkNip05, type Nip05Result } from "../../../lib/nip05.ts";
import { eventStore } from "../../../lib/store.ts";
import { PROFILE_SETTLE_MS } from "../../../lib/timeouts.ts";

// ---------------------------------------------------------------------------
// Standard kind:0 fields per NIP-01, NIP-24, NIP-05, NIP-57
// ---------------------------------------------------------------------------

const STANDARD_FIELDS = new Set([
  "name",
  "about",
  "picture",
  "display_name",
  "website",
  "banner",
  "bot",
  "birthday",
  "nip05",
  "lud06",
  "lud16",
  "languages",
]);

// ---------------------------------------------------------------------------
// State type
// ---------------------------------------------------------------------------

export type ProfileMetadataState = {
  /** The raw kind:0 event, or null if not found / timed out. */
  event: NostrEvent | null;
  /** The profile fields, or null when the content is not a JSON object. */
  content: Record<string, unknown> | null;
  /** Non-standard fields found in the event's content JSON. */
  nonStandardFields: [string, unknown][];
  /** Stays `checking` if the page's deadline ends the lookup early. */
  nip05: Nip05Result;
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Returns the profile object, or null for invalid JSON and other JSON types. */
export function parseProfileContent(
  content: string,
): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(content);
    return typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

const NO_PROFILE: ProfileMetadataState = {
  event: null,
  content: null,
  nonStandardFields: [],
  nip05: { status: "none" },
};

function inspectProfile(
  event: NostrEvent | undefined,
): Observable<ProfileMetadataState> {
  if (!event) return of(NO_PROFILE);
  const content = parseProfileContent(event.content);
  if (!content) return of({ ...NO_PROFILE, event });
  const nonStandardFields = Object.entries(content).filter(
    ([k]) => !STANDARD_FIELDS.has(k),
  );
  return checkNip05(content.nip05, event.pubkey).pipe(
    map((nip05) => ({ event, content, nonStandardFields, nip05 })),
  );
}

// ---------------------------------------------------------------------------
// Loader
// ---------------------------------------------------------------------------

export function createLoader(user: User): Observable<ProfileMetadataState> {
  // eventStore.replaceable() emits immediately (undefined on cache-miss, then
  // the event when it arrives from the network via the store's eventLoader).
  // This ensures toLoaderState() always receives at least one emission before
  // the page's takeUntil deadline fires, so the loader never hangs.
  return eventStore.replaceable(0, user.pubkey).pipe(
    // Complete shortly after the first event so a newer copy from a slower
    // relay still replaces it. Without this the observable never completes on
    // its own and the page would wait for its own deadline.
    connect((event$) =>
      event$.pipe(
        takeUntil(
          event$.pipe(
            filter((event) => event !== undefined),
            take(1),
            switchMap(() => timer(PROFILE_SETTLE_MS)),
          ),
        ),
      ),
    ),
    switchMap(inspectProfile),
    catchError(() => of(NO_PROFILE)),
    shareReplay(1),
  );
}
