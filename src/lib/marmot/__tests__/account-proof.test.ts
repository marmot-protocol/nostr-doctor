import { describe, expect, it } from "vitest";
import { schnorr } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import {
  PROOF_V3_BYTES,
  verifyProofV2,
  verifyProofV3,
  type ProofBinding,
} from "../account-proof.ts";
import { proofV3 } from "./fixtures.ts";

// Published test material: BIP-340 secret key 3, ML-DSA seed 1.
const SECRET = hexToBytes("3".padStart(64, "0"));
const SEED = hexToBytes("1".padStart(64, "0"));
const IDENTITY = schnorr.getPublicKey(SECRET);
const ed25519Leaf: ProofBinding = {
  identity: IDENTITY,
  ciphersuite: 0x0001,
  signatureScheme: 0x0807,
  signatureKey: Uint8Array.from({ length: 32 }, (_, i) => i),
};
const mlDsaLeaf: ProofBinding = {
  identity: IDENTITY,
  ciphersuite: 0x0020,
  signatureScheme: 0x0904,
  signatureKey: new Uint8Array(1312).fill(0x11),
};
const digest = (bytes: Uint8Array) => bytesToHex(sha256(bytes));
const vector = (binding: ProofBinding, createdAt = 1_796_000_000) =>
  proofV3(binding, { secret: SECRET, seed: SEED, createdAt });

describe("account identity proof v2", () => {
  const proof = hexToBytes(
    "f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9000000006553f100c5315d3c85b9d4907cb03395a2a97b3ba2eab393f8e45b13a5d5233acedac60a51d2a295e1b1b5ee372d18a49bdb8041a7dba9dedce722c7c6f712f78bbdfb5d",
  );
  it("verifies the published vector", async () => {
    expect(await verifyProofV2(proof, ed25519Leaf)).toBe(true);
  });
  it("binds the suite, key and signer", async () => {
    for (const change of [
      { ciphersuite: 3 },
      { signatureScheme: 0x0808 },
      { signatureKey: new Uint8Array(32) },
      { identity: new Uint8Array(32).fill(9) },
    ])
      expect(await verifyProofV2(proof, { ...ed25519Leaf, ...change })).toBe(
        false,
      );
  });
  it("rejects a zero creation time", async () => {
    const zero = proof.slice();
    zero.fill(0, 32, 40);
    expect(await verifyProofV2(zero, ed25519Leaf)).toBe(false);
  });
});

describe("account identity proof v3", () => {
  it.each([
    {
      name: "Ed25519",
      binding: ed25519Leaf,
      tbsBytes: 109,
      eventId:
        "209e3a3219fe0bf441f32e636a8abe454c06f92e62c28807fd51243d31c66861",
      tbs: "db7c622f615d13fd350c01e50261750206d97e88a6b163c9046f8f048b5efa2b",
      signature:
        "b9ddd130f2fba496aa518c4ee4cefe46938537d7941a36cddbed0d1d279c17bf",
      payload:
        "b2f23227816a8118687809f4d66e4568bdd3427f160f2ba20b0e90bf27c6bfd7",
    },
    {
      name: "ML-DSA-44",
      binding: mlDsaLeaf,
      tbsBytes: 1390,
      eventId:
        "623f172070a38aafcf6ffaa16437d1902e978f9fdb8fe1e01434c37d3ffae4a6",
      tbs: "4903951ca6ffb495ac5b7c6f664f74fd8f31dc0c677fb5f668fcd7e4af2f5e6f",
      signature:
        "4c3b37545e87f7ecb0c744e65118f5c74d61199697d61ce07f53f5eb33711dca",
      payload:
        "94ea46c6d0471333af40e98eb49c072117e8423ea2e3b2d645b1e662bb873b99",
    },
  ])("reproduces the published $name leaf vector", async (expected) => {
    const actual = await vector(expected.binding);
    expect(bytesToHex(actual.pqKeyHash)).toBe(
      "40e1dc0c5dabf496225cf8d8883d1862c899d15c4956c4805d52ec028fca5eee",
    );
    expect(actual.eventId).toBe(expected.eventId);
    expect(actual.message).toHaveLength(expected.tbsBytes);
    expect(digest(actual.message)).toBe(expected.tbs);
    expect(digest(actual.signature)).toBe(expected.signature);
    expect(actual.bytes).toHaveLength(PROOF_V3_BYTES);
    expect(digest(actual.bytes)).toBe(expected.payload);
    expect(await verifyProofV3(actual.bytes, expected.binding)).toBe(true);
  });

  it("rejects a signer that is not the credential, or no valid key at all", async () => {
    const { bytes } = await vector(ed25519Leaf);
    expect(
      await verifyProofV3(bytes, {
        ...ed25519Leaf,
        identity: schnorr.getPublicKey(new Uint8Array(32).fill(4)),
      }),
    ).toBe(false);
    const offCurve = bytes.slice();
    offCurve.fill(0xff, 0, 32);
    expect(
      await verifyProofV3(offCurve, {
        ...ed25519Leaf,
        identity: new Uint8Array(32).fill(0xff),
      }),
    ).toBe(false);
  });
  it("rejects any other length", async () => {
    const { bytes } = await vector(ed25519Leaf);
    for (const wrong of [
      new Uint8Array(),
      bytes.subarray(0, -1),
      Uint8Array.from([...bytes, 0]),
      bytes.subarray(0, 104),
    ])
      expect(await verifyProofV3(wrong, ed25519Leaf)).toBe(false);
  });
  it("rejects correctly signed but out-of-range creation times", async () => {
    const { bytes } = await vector(ed25519Leaf, 0);
    expect(await verifyProofV3(bytes, ed25519Leaf)).toBe(false);
    const late = (await vector(ed25519Leaf)).bytes;
    new DataView(late.buffer).setBigUint64(32, 2n ** 53n);
    expect(await verifyProofV3(late, ed25519Leaf)).toBe(false);
  });
  it.each([
    ["Nostr signature", 45],
    ["post-quantum key", 200],
    ["post-quantum signature", 1500],
    // The hint area ends the signature, so this breaks its canonical encoding.
    ["post-quantum hint encoding", PROOF_V3_BYTES - 1],
  ])("rejects a changed %s", async (_, offset) => {
    const { bytes } = await vector(ed25519Leaf);
    bytes[offset] ^= 0xff;
    expect(await verifyProofV3(bytes, ed25519Leaf)).toBe(false);
  });
  it.each(["", "marmot.account-identity-proof.v2"])(
    "rejects a signature made for context %j",
    async (context) => {
      const { bytes } = await proofV3(ed25519Leaf, { secret: SECRET, context });
      expect(await verifyProofV3(bytes, ed25519Leaf)).toBe(false);
    },
  );
  it("does not transfer to another leaf", async () => {
    const { bytes } = await vector(ed25519Leaf);
    expect(await verifyProofV3(bytes, mlDsaLeaf)).toBe(false);
  });
});
