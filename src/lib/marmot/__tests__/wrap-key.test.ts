import { describe, expect, it } from "vitest";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { checkWrapKey } from "../wrap-key.ts";
import { wrapKeyEntry, xWingPublicKey } from "./fixtures.ts";

const published = () => wrapKeyEntry(new Uint8Array(1216).fill(1));

describe("invite wrap key", () => {
  it("accepts the published vector and a generated key", () => {
    expect(bytesToHex(sha256(published()))).toBe(
      "9c4dfd3fcc36f80cfba9a6dc555e8fcc6b342c33957ddbebd0c08f1623751292",
    );
    expect(checkWrapKey(published())).toBe(true);
    expect(checkWrapKey(wrapKeyEntry())).toBe(true);
  });
  it("cannot judge a well-formed key of another KEM", () => {
    expect(checkWrapKey(wrapKeyEntry(new Uint8Array(32), 0x0020))).toBe(false);
  });
  it.each([
    ["an empty entry", new Uint8Array()],
    ["an empty key", Uint8Array.of(0x64, 0x7a, 0)],
    ["a truncated key", published().subarray(0, -1)],
    ["trailing bytes", Uint8Array.from([...published(), 0])],
    ["a short key", wrapKeyEntry(new Uint8Array(1215).fill(1))],
    [
      "a wasteful length prefix",
      Uint8Array.from([0, 0x20, 0x40, 32, ...new Uint8Array(32)]),
    ],
    ["a four-byte length prefix", Uint8Array.of(0x64, 0x7a, 0x80, 0, 4, 0xc0)],
    ["a key over 8,192 bytes", wrapKeyEntry(new Uint8Array(8193), 0x0020)],
  ])("rejects %s", (_, entry) => {
    expect(() => checkWrapKey(entry)).toThrow();
  });
  it("applies the ML-KEM modulus and X25519 low-order checks", () => {
    const outOfRange = xWingPublicKey();
    // 3329 = 0x0d01 is the first value a coefficient may not have.
    outOfRange[0] = 0x01;
    outOfRange[1] = (outOfRange[1] & 0xf0) | 0x0d;
    expect(() => checkWrapKey(wrapKeyEntry(outOfRange))).toThrow();
    const largest = xWingPublicKey();
    largest[0] = 0x00;
    largest[1] = (largest[1] & 0xf0) | 0x0d;
    expect(checkWrapKey(wrapKeyEntry(largest))).toBe(true);
    const lowOrder = xWingPublicKey();
    lowOrder.fill(0, 1184);
    expect(() => checkWrapKey(wrapKeyEntry(lowOrder))).toThrow();
  });
});
