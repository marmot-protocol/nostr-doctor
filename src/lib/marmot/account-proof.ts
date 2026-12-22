import { EventFactory } from "applesauce-core/event-factory";
import { getEventHash } from "applesauce-core/helpers";
import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { equalBytes } from "./crypto.ts";
import { hexId, u16be } from "./encoding.ts";
import { verifySignedEvent } from "./verify-signed-event.ts";

export const PROOF_V2_BYTES = 104;
export const PROOF_V3_BYTES = 3_836;
const PQ_KEY_BYTES = 1_312;
export const PROOF_V3_CONTEXT = "marmot.account-identity-proof.v3";

/** The exact leaf a proof has to authorize. */
export type ProofBinding = {
  identity: Uint8Array;
  ciphersuite: number;
  signatureScheme: number;
  signatureKey: Uint8Array;
};

const factory = new EventFactory();

/** Local-only signing template. It is rebuilt to check a signature and is
 * never published. */
async function proofEvent(
  version: 2 | 3,
  createdAt: number,
  binding: ProofBinding,
  pqKeyHash?: Uint8Array,
) {
  const tags = [
    ["d", `marmot.account-identity-proof.v${version}`],
    ["component", version === 2 ? "0x8009" : "0x8011"],
    ["ciphersuite", hexId(binding.ciphersuite)],
    ["signature_scheme", hexId(binding.signatureScheme)],
    ["mls_signature_key", bytesToHex(binding.signatureKey)],
  ];
  if (pqKeyHash) tags.push(["pq_pubkey_hash", bytesToHex(pqKeyHash)]);
  const template = await factory.build({
    kind: version === 2 ? 450 : 490,
    created_at: createdAt,
    tags,
    content:
      version === 2
        ? "Authorize this MLS leaf key for my Marmot account"
        : "Authorize this MLS leaf key and post-quantum key for my Marmot account",
  });
  const unsigned = { ...template, pubkey: bytesToHex(binding.identity) };
  return { ...unsigned, id: getEventHash(unsigned) };
}

/** Shared 104-byte envelope: signer, creation time, BIP-340 signature. */
async function verifyClassicalProof(
  version: 2 | 3,
  proof: Uint8Array,
  binding: ProofBinding,
  pqKeyHash?: Uint8Array,
) {
  if (
    proof.length !== PROOF_V2_BYTES ||
    !equalBytes(proof.subarray(0, 32), binding.identity)
  )
    return false;
  const createdAt = new DataView(
    proof.buffer,
    proof.byteOffset + 32,
    8,
  ).getBigUint64(0);
  if (createdAt < 1n || createdAt > BigInt(Number.MAX_SAFE_INTEGER))
    return false;
  const event = await proofEvent(
    version,
    Number(createdAt),
    binding,
    pqKeyHash,
  );
  return verifySignedEvent({ ...event, sig: bytesToHex(proof.subarray(40)) });
}

export function verifyProofV2(proof: Uint8Array, binding: ProofBinding) {
  return verifyClassicalProof(2, proof, binding);
}

/** Canonical bytes signed by the proof's ML-DSA-44 key. */
export function proofV3Message(
  createdAt: Uint8Array,
  binding: ProofBinding,
  pqKeyHash: Uint8Array,
) {
  const keyLength = binding.signatureKey.length;
  if (keyLength < 1 || keyLength > 8_192)
    throw new Error("Signature key length is out of range");
  return concatBytes(
    binding.identity,
    createdAt,
    u16be(binding.ciphersuite),
    u16be(binding.signatureScheme),
    keyLength < 64 ? Uint8Array.of(keyLength) : u16be(0x4000 | keyLength),
    binding.signatureKey,
    pqKeyHash,
  );
}

export async function verifyProofV3(proof: Uint8Array, binding: ProofBinding) {
  if (proof.length !== PROOF_V3_BYTES) return false;
  const classical = proof.subarray(0, PROOF_V2_BYTES);
  const pqKey = proof.subarray(PROOF_V2_BYTES, PROOF_V2_BYTES + PQ_KEY_BYTES);
  const pqKeyHash = sha256(pqKey);
  if (!(await verifyClassicalProof(3, classical, binding, pqKeyHash)))
    return false;
  return ml_dsa44.verify(
    proof.subarray(PROOF_V2_BYTES + PQ_KEY_BYTES),
    proofV3Message(classical.subarray(32, 40), binding, pqKeyHash),
    pqKey,
    { context: utf8ToBytes(PROOF_V3_CONTEXT) },
  );
}
