import { finalizeEvent } from "applesauce-core/helpers";
import { EventFactory } from "applesauce-core/event-factory";
import { schnorr } from "@noble/curves/secp256k1.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { x448 } from "@noble/curves/ed448.js";
import { p256, p384, p521 } from "@noble/curves/nist.js";
import type { KeyPackage, LeafNodeKeyPackage, CustomExtension } from "ts-mls";
import {
  encode,
  mlsMessageEncoder,
  keyPackageTBSEncoder,
  signWithLabel,
  signLeafNodeKeyPackage,
  makeKeyPackageRef,
} from "ts-mls/diagnostics";
import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import {
  PROOF_V3_CONTEXT,
  proofV3Message,
  type ProofBinding,
} from "../account-proof.ts";
import { suiteCrypto } from "../crypto.ts";
import { hexId } from "../encoding.ts";

export const NOW = 1_800_000_000;
export const ACCOUNT_SECRET = new Uint8Array(32).fill(3);
export const ACCOUNT = bytesToHex(schnorr.getPublicKey(ACCOUNT_SECRET));
export const COMPONENTS = [1, 0x8003, 0x8004, 0x8009, 0x800c];
export const SLOT = "b".repeat(64);
export type Entry = [id: number, data: Uint8Array];
const factory = new EventFactory();
const concat = (...parts: Uint8Array[]) =>
  Uint8Array.from(parts.flatMap((p) => [...p]));
export const u16 = (v: number) => Uint8Array.of(v >>> 8, v & 255);
export function vector(data: Uint8Array) {
  const length = data.length;
  const prefix =
    length < 64
      ? Uint8Array.of(length)
      : length < 16384
        ? Uint8Array.of(64 | (length >>> 8), length & 255)
        : Uint8Array.of(
            128 | (length >>> 24),
            (length >>> 16) & 255,
            (length >>> 8) & 255,
            length & 255,
          );
  return concat(prefix, data);
}
export const componentIds = (ids: number[]) => vector(concat(...ids.map(u16)));
export const dictionary = (entries: Entry[]) =>
  vector(concat(...entries.map(([id, data]) => concat(u16(id), vector(data)))));
export const extension = (type: number, data: Uint8Array) =>
  ({ extensionType: type, extensionData: data }) as CustomExtension;

const bySortedId = (entries: Entry[]) => entries.sort(([a], [b]) => a - b);

/** A usable MLKEM768-X25519 public key: ML-KEM key, then X25519 key. */
export function xWingPublicKey() {
  return concat(
    ml_kem768.keygen().publicKey,
    x25519.getPublicKey(x25519.utils.randomSecretKey()),
  );
}

/** A 0x8014 entry: KEM id, two-byte length, key. */
export function wrapKeyEntry(key = xWingPublicKey(), kem = 0x647a) {
  return concat(u16(kem), vector(key));
}

/** Signs a v2 (kind 450) or v3 (kind 490) classical proof the way a client
 * does, without going through the validator's own template. */
async function classicalProof(
  binding: ProofBinding,
  secret: Uint8Array,
  createdAt: number,
  pqKeyHash?: Uint8Array,
  auxRand?: Uint8Array,
) {
  const version = pqKeyHash ? "3" : "2";
  const template = await factory.build({
    kind: pqKeyHash ? 490 : 450,
    created_at: createdAt,
    content: pqKeyHash
      ? "Authorize this MLS leaf key and post-quantum key for my Marmot account"
      : "Authorize this MLS leaf key for my Marmot account",
    tags: [
      ["d", `marmot.account-identity-proof.v${version}`],
      ["component", pqKeyHash ? "0x8011" : "0x8009"],
      ["ciphersuite", hexId(binding.ciphersuite)],
      ["signature_scheme", hexId(binding.signatureScheme)],
      ["mls_signature_key", bytesToHex(binding.signatureKey)],
      ...(pqKeyHash ? [["pq_pubkey_hash", bytesToHex(pqKeyHash)]] : []),
    ],
  });
  const event = finalizeEvent(template, secret);
  const time = new Uint8Array(8);
  new DataView(time.buffer).setBigUint64(0, BigInt(createdAt));
  return {
    id: event.id,
    bytes: concat(
      schnorr.getPublicKey(secret),
      time,
      auxRand
        ? schnorr.sign(hexToBytes(event.id), secret, auxRand)
        : hexToBytes(event.sig),
    ),
  };
}

export async function proofV3(
  binding: ProofBinding,
  options: {
    secret?: Uint8Array;
    createdAt?: number;
    seed?: Uint8Array;
    context?: string;
  } = {},
) {
  const pq = ml_dsa44.keygen(options.seed);
  const pqKeyHash = sha256(pq.publicKey);
  const classical = await classicalProof(
    binding,
    options.secret ?? ACCOUNT_SECRET,
    options.createdAt ?? NOW - 100,
    pqKeyHash,
    new Uint8Array(32),
  );
  const message = proofV3Message(
    classical.bytes.subarray(32, 40),
    binding,
    pqKeyHash,
  );
  const signature = ml_dsa44.sign(message, pq.secretKey, {
    context: utf8ToBytes(options.context ?? PROOF_V3_CONTEXT),
    extraEntropy: false,
  });
  return {
    eventId: classical.id,
    pqKeyHash,
    message,
    signature,
    bytes: concat(classical.bytes, pq.publicKey, signature),
  };
}

export async function fixture(
  options: {
    suite?: number;
    supportedSuites?: number[];
    slot?: string;
    createdAt?: number;
    /** Extra component entries, added in id order to each dictionary. */
    leafEntries?: Entry[];
    packageEntries?: Entry[];
    /** Carry a v3 proof, optionally changed before the leaf is signed. */
    v3?: (proof: Uint8Array) => Uint8Array;
    v3Options?: Parameters<typeof proofV3>[1];
    modifyLeaf?: (leaf: Omit<LeafNodeKeyPackage, "signature">) => void;
    modifyPackage?: (kp: KeyPackage) => void;
    modifyTags?: (tags: string[][]) => string[][];
    components?: number[];
    proofMutation?: (proof: Uint8Array) => void;
    proofTime?: number;
    lastResort?: boolean;
    lifetime?: { notBefore: bigint; notAfter: bigint };
  } = {},
) {
  const suite = options.suite ?? 1;
  const cs = suiteCrypto(suite)!;
  const sig = await cs.signature.keygen();
  const encryptionKey = () => {
    if (suite === 0x20) return xWingPublicKey();
    const curve =
      suite === 1 || suite === 3
        ? x25519
        : suite === 4 || suite === 6
          ? x448
          : suite === 2
            ? p256
            : suite === 5
              ? p521
              : p384;
    return curve.getPublicKey(curve.utils.randomSecretKey(), false);
  };
  const binding = {
    identity: schnorr.getPublicKey(ACCOUNT_SECRET),
    ciphersuite: suite,
    signatureScheme: cs.scheme,
    signatureKey: sig.publicKey,
  };
  const proof = (
    await classicalProof(
      binding,
      ACCOUNT_SECRET,
      options.proofTime ?? NOW - 100,
    )
  ).bytes;
  options.proofMutation?.(proof);
  const components = options.components ?? COMPONENTS;
  const leafEntries: Entry[] = [
    [1, componentIds(components)],
    [2, componentIds([])],
    [0x8009, proof],
    ...(options.leafEntries ?? []),
  ];
  if (options.v3)
    leafEntries.push([
      0x8011,
      options.v3((await proofV3(binding, options.v3Options)).bytes),
    ]);
  const packageEntries: Entry[] = [
    ...(options.lastResort ? [[4, new Uint8Array()] as Entry] : []),
    ...(options.packageEntries ?? []),
  ];
  const leaf = {
    hpkePublicKey: encryptionKey(),
    signaturePublicKey: sig.publicKey,
    credential: {
      credentialType: 1 as const,
      identity: schnorr.getPublicKey(ACCOUNT_SECRET),
    },
    capabilities: {
      versions: [1],
      ciphersuites: options.supportedSuites ?? [suite],
      extensions: [6],
      proposals: [8],
      credentials: [1],
    },
    leafNodeSource: 1 as const,
    lifetime: options.lifetime ?? {
      notBefore: BigInt(NOW - 60),
      notAfter: BigInt(NOW + 86400 * 30),
    },
    extensions: [extension(6, dictionary(bySortedId(leafEntries)))],
  };
  options.modifyLeaf?.(leaf);
  const kp: KeyPackage = {
    version: 1,
    cipherSuite: suite,
    initKey: encryptionKey(),
    leafNode: await signLeafNodeKeyPackage(leaf, sig.signKey, cs.signature),
    extensions: packageEntries.length
      ? [extension(6, dictionary(bySortedId(packageEntries)))]
      : [],
    signature: new Uint8Array(),
  };
  options.modifyPackage?.(kp);
  kp.signature = await signWithLabel(
    sig.signKey,
    "KeyPackageTBS",
    encode(keyPackageTBSEncoder, kp),
    cs.signature,
  );
  const reference = bytesToHex(await makeKeyPackageRef(kp, cs.hash));
  let tags = [
    ["d", options.slot ?? SLOT],
    ["i", reference],
    ["mls_protocol_version", "1.0"],
    ["mls_ciphersuite", hexId(suite)],
    ["mls_extensions", ...kp.leafNode.capabilities.extensions.map(hexId)],
    ["mls_proposals", ...kp.leafNode.capabilities.proposals.map(hexId)],
    ["app_components", ...components.map(hexId)],
  ];
  tags = options.modifyTags?.(tags) ?? tags;
  const bytes = encode(mlsMessageEncoder, {
    version: 1,
    wireformat: 5,
    keyPackage: kp,
  });
  const event = finalizeEvent(
    await factory.build({
      kind: 30443,
      tags,
      content: btoa(String.fromCharCode(...bytes)),
      created_at: options.createdAt ?? NOW,
    }),
    ACCOUNT_SECRET,
  );
  return { event, kp, proof, reference, bytes };
}
