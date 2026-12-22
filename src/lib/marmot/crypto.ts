import { ed25519, x25519 } from "@noble/curves/ed25519.js";
import { ed448, x448 } from "@noble/curves/ed448.js";
import { p256, p384, p521 } from "@noble/curves/nist.js";
import { sha256, sha384, sha512 } from "@noble/hashes/sha2.js";
import { hmac } from "@noble/hashes/hmac.js";
import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";
import type { Hash, Signature } from "ts-mls";
import { POST_QUANTUM_SUITE } from "./suites.ts";

export function equalBytes(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

const ML_KEM_768_KEY_BYTES = 1184;
const ML_KEM_768_VECTOR_BYTES = 1152;
const ML_KEM_Q = 3329;
export const XWING_KEY_BYTES = ML_KEM_768_KEY_BYTES + 32;

/** A public, fixed probe scalar detects low-order/unusable public keys.
 * This derives no recipient secret and performs no decryption. */
function assertUsableX25519(key: Uint8Array) {
  x25519.getSharedSecret(new Uint8Array(32).fill(7), key);
}

/** Raw MLKEM768-X25519 key: FIPS 203 modulus check, then the X25519 point. */
export function assertXWingPublicKey(key: Uint8Array) {
  if (key.length !== XWING_KEY_BYTES)
    throw new Error("Unexpected MLKEM768-X25519 public key length");
  for (let i = 0; i < ML_KEM_768_VECTOR_BYTES; i += 3) {
    const first = key[i] | ((key[i + 1] & 15) << 8);
    const second = (key[i + 1] >>> 4) | (key[i + 2] << 4);
    if (first >= ML_KEM_Q || second >= ML_KEM_Q)
      throw new Error("ML-KEM coefficient is out of range");
  }
  assertUsableX25519(key.subarray(ML_KEM_768_KEY_BYTES));
}

function suiteHash(digest: typeof sha256 | typeof sha384 | typeof sha512) {
  return {
    async digest(data) {
      return digest(data);
    },
    async mac(key, data) {
      return hmac(digest, key, data);
    },
    async verifyMac(key, mac, data) {
      return equalBytes(mac, hmac(digest, key, data));
    },
  } satisfies Hash;
}

/** MLS_128_MLKEM768X25519_CHACHA20POLY1305_SHA384_MLDSA44. MLS signatures are
 * pure ML-DSA-44 over SignContent with an empty FIPS 204 context string. */
const postQuantumSuite: SuiteCrypto = {
  scheme: 0x0904,
  signature: {
    async verify(key, message, sig) {
      return (
        key.length === ml_dsa44.lengths.publicKey &&
        sig.length === ml_dsa44.lengths.signature &&
        ml_dsa44.verify(sig, message, key)
      );
    },
    async sign(key, message) {
      return ml_dsa44.sign(message, key);
    },
    async keygen() {
      const { secretKey, publicKey } = ml_dsa44.keygen();
      return { signKey: secretKey, publicKey };
    },
  },
  hash: suiteHash(sha384),
  validateEncryptionKey: assertXWingPublicKey,
};

export type SuiteCrypto = {
  scheme: number;
  signature: Signature;
  hash: Hash;
  validateEncryptionKey: (key: Uint8Array) => void;
};

/** Standard RFC 9420 suites plus Marmot's post-quantum suite. No private
 * account or recipient key is used. */
export function suiteCrypto(id: number): SuiteCrypto | undefined {
  if (id === POST_QUANTUM_SUITE) return postQuantumSuite;
  if (id < 1 || id > 7) return undefined;
  const ed =
    id === 1 || id === 3 ? ed25519 : id === 4 || id === 6 ? ed448 : undefined;
  const ec = id === 2 ? p256 : id === 5 ? p521 : p384;
  const digest = id <= 3 ? sha256 : id === 7 ? sha384 : sha512;
  const scheme =
    ed === ed25519
      ? 0x0807
      : ed === ed448
        ? 0x0808
        : id === 2
          ? 0x0403
          : id === 5
            ? 0x0603
            : 0x0503;
  const signature: Signature = {
    async verify(key, message, sig) {
      if (ed) {
        if (key.length !== (ed === ed25519 ? 32 : 57)) return false;
      } else {
        if (
          key.length !== (id === 2 ? 65 : id === 5 ? 133 : 97) ||
          key[0] !== 4
        )
          return false;
        ec.Point.fromBytes(key).assertValidity();
      }
      return ed
        ? ed.verify(sig, message, key, { zip215: false })
        : ec.verify(sig, message, key, {
            prehash: true,
            format: "der",
            lowS: false,
          });
    },
    async sign(key, message) {
      return ed
        ? ed.sign(message, key)
        : ec.sign(message, key, { prehash: true, format: "der", lowS: false });
    },
    async keygen() {
      const curve = ed ?? ec;
      const signKey = curve.utils.randomSecretKey();
      return {
        signKey,
        publicKey: ed
          ? ed.getPublicKey(signKey)
          : ec.getPublicKey(signKey, false),
      };
    },
  };
  return {
    scheme,
    signature,
    hash: suiteHash(digest),
    validateEncryptionKey(key: Uint8Array) {
      if (ed === ed25519) assertUsableX25519(key);
      else if (ed) x448.getSharedSecret(new Uint8Array(56).fill(7), key);
      else {
        const length = id === 2 ? 65 : id === 5 ? 133 : 97;
        if (key.length !== length || key[0] !== 4)
          throw new Error("Expected an uncompressed HPKE curve point");
        ec.Point.fromBytes(key).assertValidity();
      }
    },
  };
}
