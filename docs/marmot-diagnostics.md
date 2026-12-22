# Marmot diagnostic coverage

Reviewed against Marmot commit
[`2f213a42850c67d60b731e7b6a6c2161bdc13956`](https://github.com/marmot-protocol/marmot/tree/2f213a42850c67d60b731e7b6a6c2161bdc13956)
on 2026-12-22. Doctor checks public account configuration and invitation material.
It does not need a private account key to validate public KeyPackages.

## What Doctor verifies

| Surface                | Checks and interpretation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Publication relays     | Refreshes signed kind 10002 NIP-65 lists. Uses unmarked and `write` entries, excludes `read` entries, and searches lookup relays as a fallback. An account that lists no write relays is also searched on the default relays.                                                                                                                                                                                                                                                                                                                                                                        |
| Inbox relays           | Refreshes signed kind 10050 lists with `relay` tags. These are NIP-17 inboxes, not private group-message relays.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Relay URLs             | Applies the same address policy as Marmot clients: secure public `wss` addresses only. Retired, insecure, local and malformed relays cannot be used. Relay lists are never rewritten without a reviewed, signed edit. A list counts as missing, and is only created or replaced, when relays that should hold it have answered in full.                                                                                                                                                                                                                                                              |
| Relay observations     | One failed browser connection never means offline. A relay is offline when this browser cannot connect and every active NIP-66 monitor has been silent about it for a day. A relay that monitors still reach is shown as unchecked, not offline. NIP-11 limits are advertised values, so a missing document raises no warning.                                                                                                                                                                                                                                                                       |
| Gift wraps             | A kind 1059 request shows only whether an inbox relay lets anyone see that the account receives messages. Message contents and delivery are not inferred.                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Signed publications    | Kind 30443, account author and Nostr signature. Ignores cached/fake verification marks used by local draft previews.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Public tags            | Requires canonical padded base64; exactly one `d`, `i` and version tag; a 32-byte lowercase-hex slot; canonical distinct id lists; and `0x8009` advertised. The length of `i` must match the suite: 64 hex digits for `0x0001`, 96 for `0x0020`. Obsolete `encoding` and `relays` tags are ignored. The `client` tag is display text only: one tag of 1 to 64 UTF-8 bytes, otherwise treated as absent; it never affects validity.                                                                                                                                                                   |
| MLS framing            | Exactly one complete MLS 1.0 `MLSMessage` with `mls_key_package` wire format. Re-encoding must preserve every byte; truncated data, trailing bytes, noncanonical lengths, bare structs and private bundles fail.                                                                                                                                                                                                                                                                                                                                                                                     |
| MLS signatures         | Verifies both LeafNode and KeyPackage signatures with MLS `SignWithLabel` for the RFC 9420 suites `0x0001` to `0x0007` and Marmot's post-quantum suite `0x0020` (ML-DSA-44, empty context, SHA-384). Marmot chats use only `0x0001` and `0x0020`, so a valid package of another RFC 9420 suite is shown as unusable for invites. Any other suite is reported as "could not verify".                                                                                                                                                                                                                  |
| Public keys            | Validates encodings, curve points and signing-key formats; rejects low-order or unusable keys and identical init and leaf keys. For `0x0020`, the 1,216-byte MLKEM768-X25519 key must have every ML-KEM coefficient below 3329 and a usable X25519 half.                                                                                                                                                                                                                                                                                                                                             |
| Account identity       | BasicCredential contains the raw, valid 32-byte x-only secp256k1 account identity and matches the Nostr author.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Identity proof v2      | Correct LeafNode dictionary location, support entry, 104-byte proof and signer identity. Reconstructs the exact local kind 450 template through applesauce and verifies the account's BIP-340 signature over that exact MLS key/ciphersuite binding. No arbitrary proof-age limit. Never publishes the proof template.                                                                                                                                                                                                                                                                               |
| Identity proof v3      | Checked when the signed leaf advertises or carries `0x8011`; both must be true. Requires 3,836 bytes and verifies the kind 490 Nostr signature and the ML-DSA-44 signature with context `marmot.account-identity-proof.v3`, both bound to the exact leaf key and suite. Any failure makes the package invalid. This proof does not replace the required v2 proof.                                                                                                                                                                                                                                    |
| KeyPackageRef          | Recomputes the reference over the inner KeyPackage and compares it with `i`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Lifetime               | Inclusive current validity and maximum duration 7,261,200 seconds (84 days + 1 hour). Warns within seven days of expiry. NIP-40 relay expiration is checked separately.                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Capabilities           | MLS 1.0, actual suite, BasicCredential, extension `0x0006`, proposal `0x0008`, and component `0x8009`; validates extension placement and decoded/public advertisement consistency. Rejects default MLS extension/proposal types incorrectly advertised as non-default capabilities. Unknown/GREASE values remain extensible.                                                                                                                                                                                                                                                                         |
| Component dictionaries | Requires canonical TLS vectors and sorted unique ids. Rejects group state components (`0x8001` to `0x8008`, `0x800b`, `0x800c`, `0x8010`) in both dictionaries, and rejects identity proofs and a nonempty `0x0004` in the KeyPackage dictionary. Ids `0x0000`, `0x0002`, `0x0003`, `0x0005`, withdrawn `0x800a` and unassigned ids are opaque and never invalidate a package, as are `0x0001` in the KeyPackage dictionary and `0x0004` in the LeafNode.                                                                                                                                            |
| Invite wrap key        | Component `0x8014` in the KeyPackage dictionary. Must be canonically encoded, with the same key checks as above on the MLKEM768-X25519 key. Fails when advertised but missing, when malformed, or when present in the LeafNode dictionary. An unknown KEM is reported as "could not verify".                                                                                                                                                                                                                                                                                                         |
| Last-resort packages   | Recognizes an empty `0x0004` in the KeyPackage dictionary and shows it as information, not a warning; it does not relax lifetime or identity checks.                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Devices                | A slot with suite `S` joins a primary `0x0001` slot as one device when it equals SHA-256(`marmot-kp-slot-suite`, primary slot, `S` as big-endian `uint16`) and the valid primary leaf lists `S`; otherwise it is shown as its own device. A device with a fresh, valid `0x0020` package is labeled post-quantum ready. A device counts as ready for invites only with a fresh, valid `0x0001` package. Pairing groups packages for display and counting; it does not authenticate a physical device.                                                                                                 |
| Freshness and limit    | A package published more than 2,592,000 seconds (30 days) ago remains valid but is not counted as ready for invites. Devices with a fresh `0x0001` package come first, then single-use before last-resort, then newest; devices beyond the first 20 are marked because one Commit can add at most 20 devices per account.                                                                                                                                                                                                                                                                            |
| Revision inventory     | Shows every observed revision, including broken newer ones. Selects the newest verified active candidate in each `(pubkey, kind, d)` slot, breaking timestamp ties by lower event id; replaced revisions are collapsed.                                                                                                                                                                                                                                                                                                                                                                              |
| Deletion requests      | Uses valid same-author kind 5 evidence. Exact `e` targets have no timestamp bound; `a` targets apply through the request timestamp and also cover the slots derived from the named primary slot. Requests do not prove relay erasure. Removing a device sends one request per slot, primary and derived, each with one `a` and one `k` tag; removing any other package sends one request with its exact event id. A derived slot the primary supports is always named, even if no package was seen there. At least one of the account's own relays has to accept a request before it counts as sent. |
| Legacy data            | Kinds 443 and 10051 are fetched only by the dedicated Legacy Marmot Cleanup section. Current relay and KeyPackage reports never fetch or assess legacy data.                                                                                                                                                                                                                                                                                                                                                                                                                                         |

Warnings cover missing support for admin policy, Nostr group routing and group
lifecycle; near expiry; incomplete retrieval; publication coverage gaps; and
devices beyond the 20-device limit. They report compatibility or maintenance
concerns without equating every optional feature with malformed MLS; a group
requiring a missing capability still cannot add that package. Stale or expired
packages of other devices are mentioned without turning a healthy account into a
warning. Fetching from every relay is not a Marmot interoperability requirement.

The public `app_components` tag advertises Marmot components and need not equal
the entire signed MLS support list. Every advertised id must appear in the
signed LeafNode support list, and the tag must include `0x8009`; upstream
component `0x0001` may be omitted from the tag but must remain in the signed
list. The `mls_extensions` and `mls_proposals` tags must match the signed
capabilities, except that GREASE filler values may be omitted from the tags, as
MDK does. Component structure and identity proofs are validated independently;
group compatibility uses the signed support list.

Doctor is stricter or looser than the spec or MDK in four cases. The spec leaves
`0x8014` in a LeafNode opaque to receivers; Doctor rejects it because MDK
refuses it. Under the spec, an unknown wrap key KEM makes a candidate unusable;
Doctor reports "could not verify" and does not count the package as ready. MDK
requires the `app_components` tag to equal the signed private-use ids, whereas
the spec only calls the tag an advertisement, so Doctor accepts a subset. The
spec tells inviters to ignore `e` deletions when selecting; Doctor and MDK both
exclude the exact package an account asked to delete.

The final section outcome distinguishes verified public candidates, invalid
publications, and incomplete checks. Unverified packages never become green
because a request timed out. Cleanup does not claim to rotate a package or erase
private keys.

## Legacy cleanup

The dedicated cleanup section searches signed kind 443 and 10051 events on lookup
and NIP-65 write relays, then follows valid relay URLs in every legacy list found
there, including older revisions. It preserves events received before a timeout,
deduplicates by event id, and flags incomplete searches. No legacy MLS decoding or
legacy relay-health checks are performed.

“Delete all legacy data” submits NIP-09 requests for all observed legacy events.
Requests use exact `e` targets and `k` tags, with at most 100 ids per source-relay
batch. The current 30443 packages and 10050 inbox list are never cleanup targets.
Standard event-reference relay hints survive draft/referral serialization, so
signed-out users can queue cleanup and later publish it to the old source relays.
Rejected or missing source-relay acknowledgements are errors; retries attempt only
failed batches. A successful request does not establish erasure, and cleanup does
not guarantee discovery of every historical copy across the network.

## Implementation and limits

The implementation uses pinned `ts-mls@2.0.0` for MLS parsing, canonical
serialization, signature domain separation and reference hashing; Noble 2.4
curves and hashes; and `@noble/post-quantum@0.7.1` for ML-DSA-44. A small patch
in `patches/` exposes existing upstream functions through a narrow
`ts-mls/diagnostics` entrypoint without changing any upstream parser or
cryptographic algorithm. The exact dependency and patch are locked, and changes
require the regression and vector checks below. This integration is not an
independent security audit.

Marmot's draft-10 component dictionary and identity-proof rules are a local
validation layer over MLS. See `src/lib/marmot/`. Full group state is never
created just to inspect a package.

At most two browser workers run concurrently, with a five-second budget per
package and a 64 KiB decoded input limit. Worker failure, unsupported ciphersuites,
resource limits, and unfinished validation produce **unverified** results. These
are Doctor limits, not protocol-invalidity claims. The normal report deadline can
leave some packages unverified; it retains completed checks and partial network
results. List discovery bypasses the loader cache; an empty shared-loader
completion is inconclusive because that loader can suppress upstream errors.
Discovery does not prove global freshness or complete relay retention.

Public validation cannot establish private `init_key` possession or deletion,
actual Welcome decryption/acceptance, client runtime health, successful publication
to every relay, compatibility with a particular private group's full membership
and policies, convergence, or restart durability. Group kind 445 routing uses
private authenticated group state. Kind 444 rumors require NIP-59 unwrapping.
Authorization-proof kinds 450, 451, 452 and 490 are local templates, not relay probes.
Doctor neither asks for private keys nor sends test invitations to establish
these properties.

## Sources and regression evidence

- [Nostr transport](https://github.com/marmot-protocol/marmot/blob/2f213a42850c67d60b731e7b6a6c2161bdc13956/transports/nostr.md)
- [KeyPackage validity and lifecycle](https://github.com/marmot-protocol/marmot/blob/2f213a42850c67d60b731e7b6a6c2161bdc13956/foundation/key-packages.md)
- [Identity proof v2](https://github.com/marmot-protocol/marmot/blob/2f213a42850c67d60b731e7b6a6c2161bdc13956/app-components/account-identity-proof-v2.md)
- [Identity proof v3](https://github.com/marmot-protocol/marmot/blob/2f213a42850c67d60b731e7b6a6c2161bdc13956/app-components/account-identity-proof-v3.md)
- [Invite wrap key](https://github.com/marmot-protocol/marmot/blob/2f213a42850c67d60b731e7b6a6c2161bdc13956/app-components/nostr-welcome-wrap-key-v1.md)
- [Component model](https://github.com/marmot-protocol/marmot/blob/2f213a42850c67d60b731e7b6a6c2161bdc13956/app-components/README.md)
- [Registries](https://github.com/marmot-protocol/marmot/blob/2f213a42850c67d60b731e7b6a6c2161bdc13956/foundation/registries.md)
- [RFC 9420](https://www.rfc-editor.org/rfc/rfc9420.html), especially sections 7.2, 7.3 and 10.1
- [MLS extensions draft 10](https://www.ietf.org/archive/id/draft-ietf-mls-extensions-10.html)
- [MLS Working Group public vectors](https://github.com/mlswg/mls-implementations/blob/cfd450286d1bfd9cd2519b95c80f9771f94a5b1a/test-vectors/passive-client-welcome.json)

`pnpm test` runs Vitest. The suite covers valid signed packages across the seven
RFC 9420 suites and `0x0020`, independent MLS Working Group signatures and
reference hashes, and the published v2, v3, wrap key and slot derivation
vectors. It also covers tampered signatures and proofs, wrong identities,
malformed dictionaries, each opaque and rejected component rule, invalid
lifetimes and keys, unknown suites and tag mismatch; revision selection, device
pairing, deletion coverage, freshness and the 20-device limit; and relay
failures and authentication, partial rendering, worker concurrency and
cancellation, and final summary classification. Tests use no network except the
existing live-relay tests, which depend on external relay availability and may
be intermittent.
