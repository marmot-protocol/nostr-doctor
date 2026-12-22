import { sha256 } from "@noble/hashes/sha2.js";
import {
  bytesToHex,
  concatBytes,
  hexToBytes,
  utf8ToBytes,
} from "@noble/hashes/utils.js";
import { u16be } from "./encoding.ts";

const PREFIX = utf8ToBytes("marmot-kp-slot-suite");

/** Slot a device uses for an additional ciphersuite, derived from its primary
 * slot. Returns undefined when the primary is not a 32-byte lowercase-hex id. */
export function deriveSuiteSlot(
  primarySlot: string,
  ciphersuite: number,
): string | undefined {
  if (!/^[0-9a-f]{64}$/.test(primarySlot)) return undefined;
  return bytesToHex(
    sha256(concatBytes(PREFIX, hexToBytes(primarySlot), u16be(ciphersuite))),
  );
}
