import {
  includeNameValueTag,
  includeSingletonTag,
} from "applesauce-core/operations";
import { setDeleteEvents } from "applesauce-core/operations/delete";
import { factory } from "../factory.ts";

const KEY_PACKAGE_KIND = "30443";

/** Ask relays to drop one exact publication; its slot can be used again. */
export function buildKeyPackageDeletion(id: string) {
  return factory.build(
    { kind: 5 },
    setDeleteEvents([id]),
    includeNameValueTag(["k", KEY_PACKAGE_KIND]),
  );
}

/** Ask relays to drop everything published in one slot up to now. */
export function buildSlotDeletion(pubkey: string, slot: string) {
  return factory.build(
    { kind: 5 },
    includeSingletonTag(["a", `${KEY_PACKAGE_KIND}:${pubkey}:${slot}`]),
    includeSingletonTag(["k", KEY_PACKAGE_KIND]),
  );
}
