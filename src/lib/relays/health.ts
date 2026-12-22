// ---------------------------------------------------------------------------
// Relay health from two independent sources: a connection from this browser
// and the newest report from public NIP-66 monitors.
//
// Monitors never publish an "offline" report. They stop reporting a relay
// when it goes away, so the age of the newest report is the signal. One failed
// connection alone proves nothing: it can be the user's own network.
// ---------------------------------------------------------------------------

import {
  bufferTime,
  catchError,
  combineLatest,
  concat,
  connect,
  defer,
  distinct,
  filter,
  from,
  map,
  merge,
  mergeMap,
  Observable,
  of,
  scan,
  startWith,
  takeLast,
} from "rxjs";
import { requestRelayEvents } from "../../pages/reports/marmot-loaders.ts";
import { RELAY_REQUEST_TIMEOUT_MS } from "../timeouts.ts";
import { fetchRelayLimits, type RelayLimits } from "./nip11.ts";
import { canonicalRelay, relayPolicy, type RelayPolicy } from "./policy.ts";

const RELAY_DISCOVERY_KIND = 30166;
const HOUR = 3600;
/** Every monitor silent for this long, plus our own failure, means offline. */
export const OFFLINE_AFTER_SECONDS = 24 * HOUR;
/** Silence only counts while the monitors themselves are still publishing. */
const MONITORS_ACTIVE_WITHIN_SECONDS = 6 * HOUR;

const MONITOR_RELAYS = [
  "wss://relay.nostr.watch",
  "wss://relaypag.es",
  "wss://monitorlizard.nostr1.com",
];

/** The nostr.watch monitor cluster. */
const MONITOR_PUBKEYS = [
  "9bac3d58ef5a34c7c4a9b05b07c98e4afc56655542387b4d36c9d270f898592e", // Gilgeori Toast (KR)
  "9bbbb845e5b6c831c29789900769843ab43bb5047abe697870cb50b6fc9bf923", // Broodje Zeedijk (NL)
  "9b85d54cc4bc886d60782f80d676e41bc637ed3ecc73d2bb5aabadc499d6a340", // Kota (ZA)
  "9ba6484003e8e88600f97ebffd897b2fe82753082e8e0cd8ea19aac0ff2b712b", // Chopped Cheese (US-EAST)
  "9ba046db56b8e6682c48af8d6425ffe80430a3cd0854d95381af27c5d27ca0f7", // Conti Roll (AU)
];

export type MonitorReport = {
  /** Newest report for this relay, or null when no monitor knows it. */
  lastSeen: number | null;
  /** Newest report for any relay from the source that saw this one last;
   * shows that source is still receiving reports. */
  newestAny: number | null;
};

/**
 * - healthy      this browser connected to it
 * - offline      this browser could not connect and monitors lost it too
 * - unverified   this browser could not connect, without a second source
 * - not-allowed  Marmot clients refuse to use it
 */
export type RelayState =
  "checking" | "healthy" | "offline" | "unverified" | "not-allowed";

export type RelayCheck = {
  url: string;
  policy: RelayPolicy;
  state: RelayState;
  /** Unix seconds of the last monitor report; only set when offline. */
  offlineSince?: number;
  /** Same, when monitors still reach a relay this browser could not. */
  monitoredAt?: number;
  /** undefined while loading, null when the relay does not say. */
  limits?: RelayLimits | null;
};

export type RelayChecks = Record<string, RelayCheck>;

export function relayState(
  connected: boolean | undefined,
  monitor: MonitorReport | undefined,
  now: number,
): Pick<RelayCheck, "state" | "offlineSince" | "monitoredAt"> {
  if (connected) return { state: "healthy" };
  if (connected === undefined || monitor === undefined)
    return { state: "checking" };
  const { lastSeen, newestAny } = monitor;
  if (lastSeen === null) return { state: "unverified" };
  if (now - lastSeen < OFFLINE_AFTER_SECONDS)
    return { state: "unverified", monitoredAt: lastSeen };
  const monitorsActive =
    newestAny !== null && now - newestAny < MONITORS_ACTIVE_WITHIN_SECONDS;
  return monitorsActive
    ? { state: "offline", offlineSince: lastSeen }
    : { state: "unverified" };
}

/** Emits once: whether a WebSocket to the relay opened in time. */
function probeConnection(url: string): Observable<boolean> {
  return new Observable<boolean>((observer) => {
    const finish = (connected: boolean) => {
      observer.next(connected);
      observer.complete();
    };
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      finish(false);
      return;
    }
    const timeout = setTimeout(() => finish(false), RELAY_REQUEST_TIMEOUT_MS);
    socket.onopen = () => finish(true);
    socket.onerror = () => finish(false);
    socket.onclose = () => finish(false);
    return () => {
      clearTimeout(timeout);
      socket.onopen = socket.onerror = socket.onclose = null;
      socket.close();
    };
  });
}

type ReportEvent = { created_at: number; tags: string[][] };

function newest(events: { created_at: number }[]): number | null {
  return events.length
    ? Math.max(...events.map((event) => event.created_at))
    : null;
}

/** Combine what each monitor relay holds about one relay. */
export function monitorReport(
  url: string,
  sources: { events: ReportEvent[]; newest: number | null; full: boolean }[],
): MonitorReport {
  const knowing = sources.flatMap((source) => {
    const lastSeen = newest(
      source.events.filter((event) =>
        event.tags.some(
          (tag) => tag[0] === "d" && canonicalRelay(tag[1] ?? "") === url,
        ),
      ),
    );
    return lastSeen === null ? [] : [{ ...source, lastSeen }];
  });
  if (knowing.length === 0) return { lastSeen: null, newestAny: null };
  // The source that saw it last is the one whose own freshness matters.
  const best = knowing.reduce((a, b) => (b.lastSeen > a.lastSeen ? b : a));
  // A cut-off answer may lack its newest report, so it never proves an outage.
  return {
    lastSeen: best.lastSeen,
    newestAny: best.full ? best.newest : null,
  };
}

/** One request per monitor relay for a whole batch of relay URLs. */
function requestMonitorReports(
  urls: string[],
): Observable<Map<string, MonitorReport>> {
  const base = { kinds: [RELAY_DISCOVERY_KIND], authors: MONITOR_PUBKEYS };
  const now = Math.floor(Date.now() / 1000);
  // Future-dated events would hide an outage.
  const usable = (event: { created_at: number }) =>
    event.created_at <= now + 600;
  const collect = (filter: Parameters<typeof requestRelayEvents>[1]) =>
    combineLatest(
      MONITOR_RELAYS.map((relay) => requestRelayEvents(relay, filter)),
    ).pipe(
      takeLast(1),
      map((fetches) =>
        fetches.map((fetch) => ({
          events: fetch.events.filter(usable),
          full: fetch.complete && !fetch.error,
        })),
      ),
    );
  return combineLatest({
    reports: collect({
      ...base,
      "#d": urls.flatMap((url) => [url, `${url}/`]),
    }),
    latest: collect({ ...base, limit: 1 }),
  }).pipe(
    map(({ reports, latest }) => {
      const sources = reports.map(({ events, full }, index) => ({
        events,
        newest: newest([...latest[index].events, ...events]),
        full,
      }));
      return new Map(
        urls.map((url) => [url, monitorReport(url, sources)] as const),
      );
    }),
  );
}

export type RelayProbes = {
  connection: (url: string) => Observable<boolean>;
  limits: (url: string) => Observable<RelayLimits | null>;
  monitors: (urls: string[]) => Observable<Map<string, MonitorReport>>;
};

const LIVE_PROBES: RelayProbes = {
  connection: probeConnection,
  limits: (url) => defer(() => from(fetchRelayLimits(url))),
  monitors: requestMonitorReports,
};

const BATCH_WINDOW_MS = 200;

/**
 * Check every relay the source mentions, once each, streaming a growing map
 * keyed by canonical URL. Completes when the source and all checks have.
 */
export function checkRelays(
  urls$: Observable<string[]>,
  probes: RelayProbes = LIVE_PROBES,
): Observable<RelayChecks> {
  const monitors = (relays$: Observable<string>) =>
    relays$.pipe(
      filter((url) => relayPolicy(url) === "allowed"),
      bufferTime(BATCH_WINDOW_MS),
      filter((batch) => batch.length > 0),
      mergeMap((batch) =>
        probes.monitors(batch).pipe(
          catchError(() => of(new Map<string, MonitorReport>())),
          mergeMap((reports) =>
            batch.map((url) => ({
              url,
              monitor: reports.get(url) ?? { lastSeen: null, newestAny: null },
            })),
          ),
        ),
      ),
    );
  const direct = (relays$: Observable<string>) =>
    relays$.pipe(
      mergeMap((url) =>
        relayPolicy(url) !== "allowed"
          ? of({ url })
          : concat(
              of({ url }),
              merge(
                probes
                  .connection(url)
                  .pipe(map((connected) => ({ url, connected }))),
                probes.limits(url).pipe(
                  catchError(() => of(null)),
                  map((limits) => ({ url, limits })),
                ),
              ),
            ),
      ),
    );

  type Facts = {
    url: string;
    connected?: boolean;
    limits?: RelayLimits | null;
    monitor?: MonitorReport;
  };
  return urls$.pipe(
    mergeMap((urls) => urls),
    map(canonicalRelay),
    distinct(),
    connect((relays$) => merge(monitors(relays$), direct(relays$))),
    scan(
      (facts: Record<string, Facts>, patch: Facts) => ({
        ...facts,
        [patch.url]: { ...facts[patch.url], ...patch },
      }),
      {},
    ),
    map((facts): RelayChecks => {
      const now = Math.floor(Date.now() / 1000);
      return Object.fromEntries(
        Object.values(facts).map(({ url, connected, limits, monitor }) => {
          const policy = relayPolicy(url);
          return [
            url,
            policy === "allowed"
              ? { url, policy, limits, ...relayState(connected, monitor, now) }
              : { url, policy, state: "not-allowed" as const },
          ];
        }),
      );
    }),
    startWith({}),
  );
}
