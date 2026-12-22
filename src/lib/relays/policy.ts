// ---------------------------------------------------------------------------
// Relay URL policy, matching what Marmot clients accept.
//
// A relay that Marmot clients refuse to dial is unusable in a list no matter
// how healthy it is, so this check runs before any network probe.
// ---------------------------------------------------------------------------

import { isMarmotRelayUrl } from "../../pages/reports/marmot-diagnostics.ts";

export type RelayPolicy = "allowed" | "retired" | "invalid" | "unsafe";

const RETIRED_HOSTS = ["relay.nostr.band"];

function parse(url: string): URL | null {
  // The URL parser would repair "wss:host", which Marmot clients ignore.
  if (!/^wss?:\/\//i.test(url.trim())) return null;
  try {
    const parsed = new URL(url.trim());
    return (parsed.protocol === "wss:" || parsed.protocol === "ws:") &&
      parsed.hostname
      ? parsed
      : null;
  } catch {
    return null;
  }
}

/** One spelling per relay: normalized case and port, no bare root slash. */
export function canonicalRelay(url: string): string {
  const parsed = parse(url);
  if (!parsed) return url.trim();
  return parsed.pathname === "/" && !parsed.search && !parsed.hash
    ? parsed.href.replace(/\/$/, "")
    : parsed.href;
}

function isPublicIpv4(host: string): boolean {
  const [a, b, c] = host.split(".").map(Number);
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113)
  );
}

function isPublicIpv6(host: string): boolean {
  // The URL parser compresses IPv4-mapped addresses to ::ffff:hhhh:hhhh.
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
  if (mapped) {
    const [high, low] = [parseInt(mapped[1], 16), parseInt(mapped[2], 16)];
    return isPublicIpv4([high >> 8, high & 255, low >> 8, low & 255].join("."));
  }
  const [first, second] = host
    .split(":")
    .map((part) => (part === "" ? 0 : parseInt(part, 16)));
  // Global unicast is 2000::/3, minus protocol, documentation and 6to4 ranges.
  if (first < 0x2000 || first > 0x3fff || first === 0x2002) return false;
  return !(first === 0x2001 && (second < 0x0200 || second === 0x0db8));
}

export function relayPolicy(url: string): RelayPolicy {
  const parsed = parse(url);
  if (!parsed || !isMarmotRelayUrl(url.trim())) return "invalid";
  const host = parsed.hostname.replace(/\.$/, "").toLowerCase();
  if (RETIRED_HOSTS.includes(host)) return "retired";
  if (parsed.protocol === "ws:") return "unsafe";
  if (host.startsWith("["))
    return isPublicIpv6(host.slice(1, -1)) ? "allowed" : "unsafe";
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host))
    return isPublicIpv4(host) ? "allowed" : "unsafe";
  if (
    host.endsWith(".onion") ||
    host === "localhost" ||
    host.endsWith(".localhost")
  )
    return "unsafe";
  return "allowed";
}
