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
    label: "Profile Metadata",
    description:
      "Checks your Nostr address and looks for unusual extra profile fields",
    createLoader: createProfileMetadataLoader,
    Component: ProfileMetadataContent,
  },
  {
    name: "follow-list-relays",
    label: "Follow List Relays",
    description: "Checks for embedded relay data in your kind:3 follow list",
    createLoader: createFollowListRelaysLoader,
    Component: FollowListRelaysContent,
  },
  {
    name: "relay-lists",
    label: "Relay Lists",
    description:
      "Checks whether your relays for chat invitations and posts work",
    createLoader: createRelayListsLoader,
    timeoutMs: RELAY_LIST_TIMEOUT_MS,
    Component: RelayListsContent,
  },
  {
    name: "other-relay-lists",
    label: "Other Relay Lists",
    description: "Checks your favorite and search relays",
    createLoader: createOtherRelayListsLoader,
    timeoutMs: RELAY_LIST_TIMEOUT_MS,
    Component: OtherRelayListsContent,
  },
  {
    name: "metadata-broadcast",
    label: "Metadata Broadcast",
    description:
      "Checks whether relays have the latest copy of your profile and lists",
    createLoader: createMetadataBroadcastLoader,
    Component: MetadataBroadcastContent,
  },
  {
    name: "blossom-servers",
    label: "Blossom Servers",
    description: "Checks whether your Blossom servers respond to HTTP GET /",
    createLoader: createBlossomServersLoader,
    Component: BlossomServersContent,
  },
  {
    name: "key-packages",
    label: "Marmot KeyPackages",
    description:
      "We check whether people can invite this account to encrypted Marmot chats.",
    createLoader: createKeyPackagesLoader,
    Component: KeyPackagesContent,
  },
  {
    name: "marmot-legacy-cleanup",
    label: "Legacy Marmot Cleanup",
    description: "Finds obsolete kind 443 and 10051 events for deletion",
    createLoader: createLegacyCleanupLoader,
    Component: LegacyCleanupContent,
  },
];

export default REPORT_SECTIONS;
