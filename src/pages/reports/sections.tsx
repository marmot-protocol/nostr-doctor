// ---------------------------------------------------------------------------
// REPORT_SECTIONS — ordered registry of all diagnostic accordion sections.
// ---------------------------------------------------------------------------

import { RELAY_LIST_TIMEOUT_MS } from "../../lib/timeouts.ts";
import type { ReportSectionDefinition } from "./accordion-types.ts";

import { createLoader as createProfileMetadataLoader } from "./profile-metadata/loader.ts";
import { ReportContent as ProfileMetadataContent } from "./profile-metadata/page.tsx";

import { createLoader as createRelayListsLoader } from "./relay-lists/loader.ts";
import { ReportContent as RelayListsContent } from "./relay-lists/page.tsx";

import { createLoader as createOtherRelayListsLoader } from "./other-relay-lists/loader.ts";
import { ReportContent as OtherRelayListsContent } from "./other-relay-lists/page.tsx";

import { createLoader as createFollowListRelaysLoader } from "./follow-list-relays/loader.ts";
import { ReportContent as FollowListRelaysContent } from "./follow-list-relays/page.tsx";

import { createLoader as createMetadataBroadcastLoader } from "./metadata-broadcast/loader.ts";
import { ReportContent as MetadataBroadcastContent } from "./metadata-broadcast/page.tsx";

import { createLoader as createBlossomServersLoader } from "./blossom-servers/loader.ts";
import { ReportContent as BlossomServersContent } from "./blossom-servers/page.tsx";

import { createLoader as createKeyPackagesLoader } from "./key-packages/loader.ts";
import { ReportContent as KeyPackagesContent } from "./key-packages/page.tsx";

import { createLoader as createLegacyCleanupLoader } from "./marmot-legacy-cleanup/loader.ts";
import LegacyCleanupContent from "./marmot-legacy-cleanup/page.tsx";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const REPORT_SECTIONS: ReportSectionDefinition<any>[] = [
  {
    name: "profile-metadata",
    label: "Profile",
    description: "Your Nostr address and extra fields",
    createLoader: createProfileMetadataLoader,
    Component: ProfileMetadataContent,
  },
  {
    name: "follow-list-relays",
    label: "Follow list",
    description: "Relay data left by older apps",
    createLoader: createFollowListRelaysLoader,
    Component: FollowListRelaysContent,
  },
  {
    name: "relay-lists",
    label: "Relays",
    description:
      "Where chat invites arrive and apps find your profile and posts",
    createLoader: createRelayListsLoader,
    timeoutMs: RELAY_LIST_TIMEOUT_MS,
    Component: RelayListsContent,
  },
  {
    name: "other-relay-lists",
    label: "Other relays",
    description: "Favorites and search",
    createLoader: createOtherRelayListsLoader,
    timeoutMs: RELAY_LIST_TIMEOUT_MS,
    Component: OtherRelayListsContent,
  },
  {
    name: "metadata-broadcast",
    label: "Latest copies",
    description: "Whether relays have your newest profile and lists",
    createLoader: createMetadataBroadcastLoader,
    Component: MetadataBroadcastContent,
  },
  {
    name: "blossom-servers",
    label: "Media servers",
    description: "Whether they respond",
    createLoader: createBlossomServersLoader,
    Component: BlossomServersContent,
  },
  {
    name: "key-packages",
    label: "Chat devices",
    description: "Whether people can invite you to encrypted conversations",
    createLoader: createKeyPackagesLoader,
    Component: KeyPackagesContent,
  },
  {
    name: "marmot-legacy-cleanup",
    label: "Old chat data",
    description: "Leftover invite info from earlier app versions",
    createLoader: createLegacyCleanupLoader,
    Component: LegacyCleanupContent,
  },
];

export default REPORT_SECTIONS;
