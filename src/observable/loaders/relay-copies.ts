import type { NostrEvent } from "applesauce-core/helpers";
import { ReqCloseError } from "applesauce-relay";
import { defer, of, throwError, timer, type Observable } from "rxjs";
import {
  catchError,
  endWith,
  retry,
  scan,
  startWith,
  takeUntil,
  takeWhile,
} from "rxjs/operators";
import {
  addCopy,
  isGenuine,
  NO_COPIES,
  signedFields,
  type RelayCopies,
} from "../../lib/relay-copies.ts";
import { pool } from "../../lib/relay.ts";
import { RELAY_REQUEST_TIMEOUT_MS } from "../../lib/timeouts.ts";

/**
 * Streams the genuine copies of an account's events held by one relay.
 *
 * Emits immediately and completes with `checked` once the relay says it has
 * sent everything, or `failed` on an error or timeout. Copies received before
 * a failure are kept.
 */
export function loadRelayCopies(
  url: string,
  pubkey: string,
  kinds: readonly number[],
): Observable<RelayCopies> {
  // req() rather than request(): request() hides whether the relay actually
  // finished or the connection just ended.
  return defer(() =>
    pool.relay(url).req({ kinds: [...kinds], authors: [pubkey] }),
  ).pipe(
    retry({
      count: 1,
      // Asking again does not help when the relay itself closed the request.
      delay: (error) =>
        error instanceof ReqCloseError ? throwError(() => error) : timer(1000),
    }),
    takeUntil(timer(RELAY_REQUEST_TIMEOUT_MS)),
    catchError(() => of("FAILED" as const)),
    endWith("FAILED" as const),
    scan((state: RelayCopies, message: NostrEvent | "EOSE" | "FAILED") => {
      if (message === "EOSE") return { ...state, status: "checked" as const };
      if (message === "FAILED") return { ...state, status: "failed" as const };
      return isGenuine(message, pubkey, kinds)
        ? addCopy(state, signedFields(message))
        : state;
    }, NO_COPIES),
    startWith(NO_COPIES),
    takeWhile((state) => state.status === "checking", true),
  );
}
