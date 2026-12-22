import type { NostrEvent } from "applesauce-core/helpers";
import { firstValueFrom, of, throwError } from "rxjs";
import { ReqCloseError } from "applesauce-relay";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NOW, PUBKEY, signed } from "../../../lib/__tests__/signed-events.ts";
import { DEFAULT_RELAYS, LOOKUP_RELAYS, pool } from "../../../lib/relay.ts";
import { loadBackup } from "../backup.ts";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW * 1000);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("also asks the relays named in a relay list it finds on the way", async () => {
  const relays = signed(10002, NOW - 5, {
    tags: [
      ["r", "wss://own.test/"],
      ["r", "wss://broken.test/", "write"],
    ],
  });
  const mutes = signed(10000, NOW - 5);
  const held: Record<string, NostrEvent> = {
    [LOOKUP_RELAYS[0]]: relays,
    "wss://own.test/": mutes,
  };
  const asked: string[] = [];
  vi.spyOn(pool, "relay").mockImplementation(((url: string) => ({
    req: () => {
      asked.push(url);
      if (url === "wss://broken.test/")
        return throwError(() => new ReqCloseError("restricted"));
      return held[url] ? of(held[url], "EOSE") : of("EOSE");
    },
  })) as never);

  const backup = await firstValueFrom(loadBackup(PUBKEY));
  expect(backup.events).toEqual([mutes, relays]);
  expect(backup).toMatchObject({
    failedRelays: 1,
    totalRelays: LOOKUP_RELAYS.length + DEFAULT_RELAYS.length + 2,
  });
  expect(new Set(asked).size).toBe(asked.length);
});

it("counts listed relays it did not get to as failed", async () => {
  const relays = signed(10002, NOW - 5, {
    tags: Array.from({ length: 70 }, (_, i) => ["r", `wss://r${i}.test/`]),
  });
  vi.spyOn(pool, "relay").mockImplementation(((url: string) => ({
    req: () => (url === LOOKUP_RELAYS[0] ? of(relays, "EOSE") : of("EOSE")),
  })) as never);
  const backup = await firstValueFrom(loadBackup(PUBKEY));
  expect(backup).toMatchObject({
    failedRelays: 40,
    totalRelays: LOOKUP_RELAYS.length + DEFAULT_RELAYS.length + 70,
  });
});
