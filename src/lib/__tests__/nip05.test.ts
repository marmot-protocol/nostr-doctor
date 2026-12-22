import { firstValueFrom, toArray } from "rxjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkNip05,
  formatNip05,
  matchNip05Response,
  NIP05_MAX_BYTES,
  nip05Url,
  parseNip05,
  type Nip05Result,
} from "../nip05.ts";
import { NIP05_TIMEOUT_MS } from "../timeouts.ts";

const PUBKEY = "a".repeat(64);
const OTHER = "b".repeat(64);
const address = { name: "bob", domain: "example.com" };

describe("parseNip05", () => {
  it.each([
    ["bob@example.com", "bob", "example.com"],
    [" Bob@Example.COM ", "bob", "example.com"],
    ["b.o-b_1@sub.example.com", "b.o-b_1", "sub.example.com"],
    ["example.com", "_", "example.com"],
    ["_@example.com", "_", "example.com"],
    ["bob@bücher.example", "bob", "xn--bcher-kva.example"],
  ])("accepts %j", (value, name, domain) => {
    expect(parseNip05(value)).toEqual({ name, domain });
  });

  it.each([
    "",
    "@example.com",
    "bob@",
    "bob",
    "bob smith@example.com",
    "bob+tag@example.com",
    "a@b@example.com",
    "bob@localhost",
    "bob@printer.local",
    "bob@example.com:8080",
    "bob@127.0.0.1",
    "bob@0x7f.1",
    "bob@2130706433",
    "bob@[::1]",
    "bob@example.com/path",
    "bob@example.com?x=1",
    "bob@example.com#x",
    "bob@exa%6dple.com",
    "bob@example.com\\x",
    "bob@-example.com",
    "https://example.com",
    "javascript:alert(1)",
  ])("rejects %j", (value) => {
    expect(parseNip05(value)).toBeNull();
  });

  it("shows a bare domain without the underscore", () => {
    expect(formatNip05({ name: "_", domain: "example.com" })).toBe(
      "example.com",
    );
    expect(formatNip05(address)).toBe("bob@example.com");
  });

  it("builds an https well-known URL", () => {
    expect(nip05Url(address)).toBe(
      "https://example.com/.well-known/nostr.json?name=bob",
    );
  });
});

describe("matchNip05Response", () => {
  const match = (json: unknown, target = address) =>
    matchNip05Response(json, target, PUBKEY).status;

  it("compares the listed key with the account", () => {
    expect(match({ names: { bob: PUBKEY } })).toBe("verified");
    expect(match({ names: { bob: PUBKEY.toUpperCase() } })).toBe("verified");
    expect(match({ names: { Bob: PUBKEY } })).toBe("verified");
    expect(match({ names: { bob: OTHER } })).toBe("mismatch");
  });

  it("reports a name the server does not list", () => {
    expect(match({ names: {} })).toBe("missing");
    expect(match({ names: { alice: PUBKEY } })).toBe("missing");
    expect(match({ names: {} }, { ...address, name: "constructor" })).toBe(
      "missing",
    );
  });

  it("reports an entry that is not a hex key", () => {
    expect(match({ names: { bob: "npub1test" } })).toBe("bad-entry");
    expect(match({ names: { bob: null } })).toBe("bad-entry");
  });

  it.each([null, [], "x", 1, {}, { names: null }, { names: [] }])(
    "learns nothing from %j",
    (json) => {
      expect(match(json)).toBe("unavailable");
    },
  );
});

describe("checkNip05", () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => vi.stubGlobal("fetch", fetchMock));
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    fetchMock.mockReset();
  });

  const run = (value: unknown) =>
    firstValueFrom(checkNip05(value, PUBKEY).pipe(toArray()));
  const final = async (value: unknown) => (await run(value)).at(-1);

  it("treats an absent address as fine without a request", async () => {
    for (const value of [undefined, null, "", "  "])
      expect(await run(value)).toEqual([{ status: "none" }]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never requests a malformed address", async () => {
    for (const value of [42, {}, ["bob@example.com"], "bob@127.0.0.1"])
      expect(await run(value)).toEqual([{ status: "malformed" }]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("asks without credentials, referrer or redirects", async () => {
    fetchMock.mockResolvedValue(Response.json({ names: { bob: PUBKEY } }));
    expect(await run("bob@example.com")).toEqual([
      { status: "checking", address },
      { status: "verified", address },
    ]);
    expect(fetchMock).toHaveBeenCalledWith(
      nip05Url(address),
      expect.objectContaining({
        redirect: "error",
        credentials: "omit",
        referrerPolicy: "no-referrer",
      }),
    );
  });

  it("does not blame the address for a blocked or failed request", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await final("bob@example.com")).toMatchObject({
      status: "unavailable",
      reason: "unreachable",
    });
  });

  it("reports server errors and unreadable answers as unavailable", async () => {
    fetchMock.mockResolvedValueOnce(new Response("", { status: 503 }));
    expect(await final("bob@example.com")).toMatchObject({
      reason: "http",
      httpStatus: 503,
    });
    fetchMock.mockResolvedValueOnce(new Response("<html>"));
    expect(await final("bob@example.com")).toMatchObject({
      reason: "bad-response",
    });
  });

  it("stops reading an oversized answer", async () => {
    const cancel = vi.fn();
    const chunk = new Uint8Array(NIP05_MAX_BYTES / 4).fill(32);
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1;
        controller.enqueue(chunk);
      },
      cancel,
    });
    fetchMock.mockResolvedValue(new Response(body));
    expect(await final("bob@example.com")).toMatchObject({
      reason: "bad-response",
    });
    expect(cancel).toHaveBeenCalled();
    expect(sent).toBeLessThan(10);
  });

  it("times out and aborts the request", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | null | undefined;
    fetchMock.mockImplementation((_url, init) => {
      signal = init?.signal;
      return new Promise(() => {});
    });
    const results: Nip05Result[] = [];
    checkNip05("bob@example.com", PUBKEY).subscribe((r) => results.push(r));
    await vi.advanceTimersByTimeAsync(NIP05_TIMEOUT_MS);
    expect(results.at(-1)).toEqual({
      status: "unavailable",
      address,
      reason: "timeout",
    });
    expect(signal?.aborted).toBe(true);
  });
});
