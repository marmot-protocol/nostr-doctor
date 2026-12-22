import type { User } from "applesauce-common/casts";
import type { NostrEvent } from "applesauce-core/helpers";
import { NEVER, concat, of, takeUntil, timer, type Observable } from "rxjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EVENT_LOAD_TIMEOUT_MS,
  LIST_SETTLE_MS,
} from "../../../../lib/timeouts.ts";
import { toLoaderState } from "../../../../observable/operator/to-loader-state.ts";
import type { LoaderState } from "../../loader-types.ts";

const eventLoader = vi.hoisted(() => vi.fn());
vi.mock("../../../../lib/relay.ts", () => ({
  DEFAULT_RELAYS: ["wss://default.example/"],
  LOOKUP_RELAYS: ["wss://lookup.example/"],
}));
vi.mock("../../../../lib/store.ts", () => ({ eventLoader }));
const { createLoader } = await import("../loader.ts");
type State = LoaderState<import("../loader.ts").BlossomServersState>;

const pubkey = "a".repeat(64);
// Like the real outbox stream, this one stays open.
const user = {
  pubkey,
  outboxes$: concat(of(["wss://own.example/"]), NEVER),
} as unknown as User;

const list = (created_at: number, url: string, id = `${created_at}`) =>
  ({
    id: id.padStart(64, "0"),
    pubkey,
    created_at,
    kind: 10063,
    tags: [["server", url]],
    content: "",
    sig: "",
  }) as NostrEvent;

/** Runs the loader the way the report page does. */
function run(): { last: () => State | undefined } {
  let last: State | undefined;
  createLoader(user)
    .pipe(takeUntil(timer(EVENT_LOAD_TIMEOUT_MS)), toLoaderState())
    .subscribe((state) => (last = state));
  return { last: () => last };
}

const answers = (...results: Observable<NostrEvent>[]) => {
  for (const result of results) eventLoader.mockReturnValueOnce(result);
};

beforeEach(() => {
  vi.useFakeTimers();
  eventLoader.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("ok")),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("media server loader", () => {
  it("finishes when no list exists", async () => {
    answers(NEVER, NEVER);
    const { last } = run();
    await vi.advanceTimersByTimeAsync(EVENT_LOAD_TIMEOUT_MS);
    expect(last()).toEqual({
      complete: true,
      data: { serverUrls: null, statusByUrl: {} },
    });
  });

  it("finishes soon after the servers answer", async () => {
    const event = list(10, "https://media.example/");
    answers(of(event), of(event));
    const { last } = run();
    await vi.advanceTimersByTimeAsync(LIST_SETTLE_MS);
    expect(last()).toEqual({
      complete: true,
      data: {
        serverUrls: ["https://media.example/"],
        statusByUrl: { "https://media.example/": "online" },
      },
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("keeps the newest list when an older copy arrives later", async () => {
    answers(
      of(list(20, "https://new.example/")),
      of(list(10, "https://old.example/")),
    );
    const { last } = run();
    await vi.advanceTimersByTimeAsync(LIST_SETTLE_MS);
    expect(last()?.complete).toBe(true);
    expect(last()?.data.serverUrls).toEqual(["https://new.example/"]);
  });

  it("prefers the lower id when two lists share a timestamp", async () => {
    answers(
      of(list(10, "https://b.example/", "b")),
      of(list(10, "https://a.example/", "a")),
    );
    const { last } = run();
    await vi.advanceTimersByTimeAsync(LIST_SETTLE_MS);
    expect(last()?.data.serverUrls).toEqual(["https://a.example/"]);
  });
});
