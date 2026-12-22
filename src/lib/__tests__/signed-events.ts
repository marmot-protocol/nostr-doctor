import { finalizeEvent, type NostrEvent } from "applesauce-core/helpers";
import { signedFields } from "../relay-copies.ts";
import { schnorr } from "@noble/curves/secp256k1.js";
import { bytesToHex } from "@noble/hashes/utils.js";

const SECRET = new Uint8Array(32).fill(3);

export const NOW = 1_800_000_000;
export const PUBKEY = bytesToHex(schnorr.getPublicKey(SECRET));

/** A correctly signed test event. */
export function signed(
  kind: number,
  createdAt: number,
  { content = "", tags = [] as string[][], secret = SECRET } = {},
): NostrEvent {
  return signedFields(
    finalizeEvent(
      { kind, created_at: createdAt, content, tags },
      secret,
    ) as NostrEvent,
  );
}

export const OTHER_SECRET = new Uint8Array(32).fill(4);
