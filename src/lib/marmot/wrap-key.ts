import { assertXWingPublicKey } from "./crypto.ts";

const MLKEM768_X25519 = 0x647a;

/** Component 0x8014: uint16 kem_id, then opaque public_key<1..8192>.
 * Returns false for a well-formed key of a KEM this validator does not know,
 * and throws when the entry is malformed. */
export function checkWrapKey(entry: Uint8Array): boolean {
  if (entry.length < 4) throw new Error("Truncated wrap key");
  const prefix = entry[2] >>> 6;
  if (prefix > 1) throw new Error("Wrap key is too long");
  const start = 3 + prefix;
  const length = prefix ? ((entry[2] & 63) << 8) | entry[3] : entry[2];
  if (
    length < (prefix ? 64 : 1) ||
    length > 8_192 ||
    entry.length !== start + length
  )
    throw new Error("Noncanonical wrap key length");
  if (((entry[0] << 8) | entry[1]) !== MLKEM768_X25519) return false;
  assertXWingPublicKey(entry.subarray(start));
  return true;
}
