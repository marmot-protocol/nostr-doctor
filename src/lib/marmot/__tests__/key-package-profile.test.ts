import { describe, expect, it } from "vitest";
import { finalizeEvent } from "applesauce-core/helpers";
import { validatePublicKeyPackage } from "../key-package-validation.ts";
import {
  ACCOUNT,
  ACCOUNT_SECRET,
  COMPONENTS,
  NOW,
  extension,
  fixture,
  wrapKeyEntry,
  xWingPublicKey,
  type Entry,
} from "./fixtures.ts";

type Options = NonNullable<Parameters<typeof fixture>[0]>;
const validate = async (options: Options = {}) =>
  validatePublicKeyPackage((await fixture(options)).event, ACCOUNT, NOW);
type Result = Awaited<ReturnType<typeof validate>>;
const failed = (result: Result) =>
  result.checks.filter((c) => c.status === "fail").map((c) => c.id);
const statusOf = (result: Result, id: string) =>
  result.checks.find((c) => c.id === id)?.status;
const byte = Uint8Array.of(1);

describe("post-quantum suite 0x0020", () => {
  const suite = 0x20;
  const supportedSuites = [1, 0x20];

  it("fully verifies a package and its SHA-384 reference", async () => {
    const { event, reference } = await fixture({ suite, supportedSuites });
    const result = await validatePublicKeyPackage(event, ACCOUNT, NOW);
    expect(result.status).toBe("valid");
    expect(result.checks.every((c) => c.status === "pass")).toBe(true);
    expect(reference).toHaveLength(96);
    expect(result.keyPackageRef).toBe(reference);
    expect(result.supportedCiphersuites).toEqual(supportedSuites);
  });
  it("accepts a leaf that lists only the package's own suite", async () => {
    expect((await validate({ suite })).status).toBe("valid");
  });
  it("detects a tampered package signature", async () => {
    const { event, bytes } = await fixture({ suite });
    bytes[bytes.length - 100] ^= 1;
    const changed = finalizeEvent(
      { ...event, content: btoa(String.fromCharCode(...bytes)) },
      ACCOUNT_SECRET,
    );
    expect(
      failed(await validatePublicKeyPackage(changed, ACCOUNT, NOW)),
    ).toEqual(["package-signature", "reference"]);
  });
  it("detects a tampered leaf signature inside a re-signed package", async () => {
    const result = await validate({
      suite,
      modifyPackage: (kp) => {
        kp.leafNode.signature[0] ^= 1;
      },
    });
    expect(failed(result)).toEqual(["leaf-signature"]);
  });
  it("detects an identity proof for another key", async () => {
    const result = await validate({
      suite,
      proofMutation: (proof) => {
        proof[50] ^= 1;
      },
    });
    expect(failed(result)).toEqual(["account-proof"]);
  });
  it("rejects a reference cut to the SHA-256 length", async () => {
    const result = await validate({
      suite,
      modifyTags: (tags) =>
        tags.map((t) => (t[0] === "i" ? ["i", t[1].slice(0, 64)] : t)),
    });
    expect(failed(result)).toEqual(["reference"]);
  });
  it.each([
    [
      "an out-of-range ML-KEM coefficient",
      (key: Uint8Array) => key.fill(0xff, 0, 3),
    ],
    [
      "a low-order X25519 half",
      (key: Uint8Array) => key.fill(0, key.length - 32),
    ],
  ])("rejects init and leaf keys with %s", async (_, damage) => {
    const bad = () => damage(xWingPublicKey());
    for (const options of [
      {
        modifyPackage: (kp) => {
          kp.initKey = bad();
        },
      },
      {
        modifyLeaf: (leaf) => {
          leaf.hpkePublicKey = bad();
        },
      },
    ] satisfies Options[])
      expect(failed(await validate({ suite, ...options }))).toEqual([
        "encryption-keys",
      ]);
  });
  it("rejects wrong-length and reused encryption keys", async () => {
    expect(
      failed(
        await validate({
          suite,
          modifyPackage: (kp) => {
            kp.initKey = kp.initKey.subarray(1);
          },
        }),
      ),
    ).toEqual(["encryption-keys"]);
    expect(
      failed(
        await validate({
          suite,
          modifyPackage: (kp) => {
            kp.initKey = kp.leafNode.hpkePublicKey;
          },
        }),
      ),
    ).toEqual(["encryption-keys"]);
  });
});

describe("component placement", () => {
  const ENTRY = (id: number): Entry => [id, byte];

  it.each([0x0001, 0x0002, 0x0000, 0x0003, 0x0005, 0x800a, 0x8012, 0x9abc])(
    "treats entry %i in the package dictionary as opaque",
    async (id) => {
      const result = await validate({ packageEntries: [ENTRY(id)] });
      expect(result.status).toBe("valid");
      expect(result.checks.every((c) => c.status === "pass")).toBe(true);
    },
  );
  it.each([0x0000, 0x0003, 0x0004, 0x0005, 0x800a, 0x8012, 0x9abc])(
    "treats entry %i in the leaf dictionary as opaque",
    async (id) => {
      expect((await validate({ leafEntries: [ENTRY(id)] })).status).toBe(
        "valid",
      );
    },
  );
  it("accepts empty component and ephemeral lists in both dictionaries", async () => {
    const result = await validate({
      lastResort: true,
      packageEntries: [
        [1, Uint8Array.of(0)],
        [2, Uint8Array.of(0)],
      ],
    });
    expect(result.status).toBe("valid");
    expect(result.lastResort).toBe(true);
  });
  it("rejects a nonempty last-resort marker", async () => {
    const result = await validate({ packageEntries: [ENTRY(4)] });
    expect(failed(result)).toEqual(["components"]);
    expect(result.lastResort).toBe(false);
  });
  it.each([
    0x8001, 0x8002, 0x8003, 0x8004, 0x8005, 0x8006, 0x8007, 0x8008, 0x800b,
    0x800c, 0x8010,
  ])("rejects group state %i in either dictionary", async (id) => {
    for (const options of [
      { packageEntries: [ENTRY(id)] },
      { leafEntries: [ENTRY(id)] },
    ])
      expect(failed(await validate(options))).toEqual(["components"]);
  });
  it.each([0x8009, 0x8011])(
    "rejects identity proof %i in the package dictionary",
    async (id) => {
      expect(failed(await validate({ packageEntries: [ENTRY(id)] }))).toContain(
        "components",
      );
    },
  );
  it("rejects marker extensions carried as extension bodies", async () => {
    const result = await validate({
      modifyLeaf: (leaf) => {
        leaf.capabilities.extensions.push(0xf2f1);
        leaf.extensions.push(extension(0xf2f1, byte));
      },
    });
    expect(failed(result)).toEqual(["capabilities"]);
  });
  it("reports last resort as information", async () => {
    const result = await validate({ lastResort: true });
    expect(statusOf(result, "last-resort")).toBe("info");
    expect(
      result.checks.every((c) => ["pass", "info"].includes(c.status)),
    ).toBe(true);
  });
});

describe("filler values in capability tags", () => {
  const modifyLeaf: Options["modifyLeaf"] = (leaf) => {
    leaf.capabilities.extensions.push(0x9a9a);
    leaf.capabilities.proposals.push(0x4a4a);
  };
  it("lets a tag leave GREASE out, or list it", async () => {
    expect((await validate({ modifyLeaf })).status).toBe("valid");
    const omitted = await validate({
      modifyLeaf,
      modifyTags: (tags) =>
        tags.map((t) => t.filter((id) => !["0x9a9a", "0x4a4a"].includes(id))),
    });
    expect(omitted.status).toBe("valid");
  });
  it("still rejects a missing real capability or an unsigned claim", async () => {
    const missing = await validate({
      modifyLeaf: (leaf) => {
        leaf.capabilities.extensions.push(0xf2d1);
      },
      modifyTags: (tags) => tags.map((t) => t.filter((id) => id !== "0xf2d1")),
    });
    expect(failed(missing)).toEqual(["advertisements"]);
    const claimed = await validate({
      modifyTags: (tags) =>
        tags.map((t) => (t[0] === "mls_extensions" ? [...t, "0x9a9a"] : t)),
    });
    expect(failed(claimed)).toEqual(["advertisements"]);
  });
});

describe("account identity proof v3 in a package", () => {
  const components = [...COMPONENTS, 0x8011];
  const same = (proof: Uint8Array) => proof;

  it.each([1, 0x20])("verifies alongside v2 for suite %i", async (suite) => {
    const result = await validate({ suite, components, v3: same });
    expect(result.status).toBe("valid");
    expect(statusOf(result, "account-proof")).toBe("pass");
    expect(statusOf(result, "account-proof-v3")).toBe("pass");
  });
  it("is not mentioned when a package does not use it", async () => {
    expect(statusOf(await validate(), "account-proof-v3")).toBeUndefined();
  });
  it("invalidates a package that advertises it without carrying it, or the reverse", async () => {
    expect(failed(await validate({ components }))).toEqual([
      "account-proof-v3",
    ]);
    expect(failed(await validate({ v3: same }))).toEqual(["account-proof-v3"]);
  });
  it("invalidates a package whose post-quantum signature is wrong", async () => {
    const v3 = (proof: Uint8Array) => {
      proof[2000] ^= 1;
      return proof;
    };
    expect(failed(await validate({ components, v3 }))).toEqual([
      "account-proof-v3",
    ]);
  });
  it("does not replace the required v2 proof", async () => {
    const result = await validate({
      components: components.filter((id) => id !== 0x8009),
      v3: same,
    });
    expect(failed(result)).toEqual(
      expect.arrayContaining(["components", "account-proof"]),
    );
  });
});

describe("invite wrap key in a package", () => {
  const components = [...COMPONENTS, 0x8014];
  const carried = (): Entry => [0x8014, wrapKeyEntry()];

  it("verifies an advertised and carried key", async () => {
    const result = await validate({ components, packageEntries: [carried()] });
    expect(result.status).toBe("valid");
    expect(statusOf(result, "wrap-key")).toBe("pass");
  });
  it("accepts a valid key that is not advertised", async () => {
    expect((await validate({ packageEntries: [carried()] })).status).toBe(
      "valid",
    );
  });
  it("rejects an advertised key that is missing", async () => {
    expect(failed(await validate({ components }))).toEqual(["wrap-key"]);
  });
  it("rejects a key in the leaf, even next to a correct one", async () => {
    for (const packageEntries of [[], [carried()]])
      expect(
        failed(
          await validate({
            components,
            packageEntries,
            leafEntries: [carried()],
          }),
        ),
      ).toEqual(["wrap-key"]);
  });
  it("rejects a malformed key", async () => {
    expect(
      failed(await validate({ components, packageEntries: [[0x8014, byte]] })),
    ).toEqual(["wrap-key"]);
  });
  it("could not verify a key of an unknown KEM", async () => {
    const result = await validate({
      components,
      packageEntries: [[0x8014, wrapKeyEntry(new Uint8Array(32), 0x0020)]],
    });
    expect(result.status).toBe("unverified");
    expect(failed(result)).toEqual([]);
  });
});
