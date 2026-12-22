// ---------------------------------------------------------------------------
// NIP-05 address parsing and lookup
//
// The profile's `nip05` value and the server's answer are both untrusted, so
// the address is reduced to a plain https host before anything is fetched and
// the response is size, time and shape limited.
// ---------------------------------------------------------------------------

import { Observable } from "rxjs";
import { NIP05_TIMEOUT_MS } from "./timeouts.ts";

export const NIP05_MAX_BYTES = 1024 * 1024;

export type Nip05Address = {
  /** Lowercase local part; `_` for a bare domain. */
  name: string;
  /** Lowercase ASCII host. */
  domain: string;
};

export type Nip05Unavailable =
  "unreachable" | "timeout" | "http" | "bad-response";

export type Nip05Result =
  | { status: "none" }
  | { status: "checking"; address: Nip05Address }
  | { status: "malformed" }
  | { status: "verified"; address: Nip05Address }
  /** The server lists the name with another account's key. */
  | { status: "mismatch"; address: Nip05Address }
  /** The server answered but does not list the name. */
  | { status: "missing"; address: Nip05Address }
  /** The server lists the name, but not with a hex key. */
  | { status: "bad-entry"; address: Nip05Address }
  /** Nothing was learned. Never treat this as a problem with the address. */
  | {
      status: "unavailable";
      address: Nip05Address;
      reason: Nip05Unavailable;
      httpStatus?: number;
    };

/** Results the account owner should act on. */
export type Nip05Problem = Extract<
  Nip05Result,
  { status: "malformed" | "mismatch" | "missing" | "bad-entry" }
>;

export function isNip05Problem(result: Nip05Result): result is Nip05Problem {
  return ["malformed", "mismatch", "missing", "bad-entry"].includes(
    result.status,
  );
}

const LOCAL_NAMES = /(^|\.)(localhost|local|internal|home\.arpa)$/;
const HOST_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/** Returns the ASCII host for a public domain name, or null. */
function publicHost(domain: string): string | null {
  // Anything that could add userinfo, a port, a path or an IPv6 literal.
  if (/[\s/\\:?#@%[\]]/.test(domain)) return null;
  let host: string;
  try {
    host = new URL(`https://${domain}/`).hostname;
  } catch {
    return null;
  }
  const labels = host.split(".");
  if (host.length > 253 || labels.length < 2) return null;
  if (!labels.every((label) => HOST_LABEL.test(label))) return null;
  // The URL parser turns every IPv4 spelling into dotted decimal.
  if (/^\d+$/.test(labels[labels.length - 1])) return null;
  return LOCAL_NAMES.test(host) ? null : host;
}

/** `null` means the value is not a usable address. */
export function parseNip05(value: string): Nip05Address | null {
  const parts = value.trim().split("@");
  if (parts.length > 2) return null;
  const [name, domain] = parts.length === 2 ? parts : ["_", parts[0]];
  if (!/^[a-z0-9\-_.]+$/i.test(name)) return null;
  const host = publicHost(domain);
  return host === null ? null : { name: name.toLowerCase(), domain: host };
}

/** `_@domain` is shown as the bare domain, as NIP-05 asks. */
export function formatNip05({ name, domain }: Nip05Address): string {
  return name === "_" ? domain : `${name}@${domain}`;
}

export function nip05Url({ name, domain }: Nip05Address): string {
  return `https://${domain}/.well-known/nostr.json?name=${encodeURIComponent(name)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Compares the server's JSON answer with the account being checked. */
export function matchNip05Response(
  json: unknown,
  address: Nip05Address,
  pubkey: string,
): Nip05Result {
  if (!isRecord(json) || !isRecord(json.names))
    return { status: "unavailable", address, reason: "bad-response" };

  const names = json.names;
  // Own keys only: "constructor" is a legal name.
  const key = Object.hasOwn(names, address.name)
    ? address.name
    : Object.keys(names).find((k) => k.toLowerCase() === address.name);
  if (key === undefined) return { status: "missing", address };

  const listed = names[key];
  if (typeof listed !== "string" || !/^[0-9a-f]{64}$/i.test(listed))
    return { status: "bad-entry", address };
  return listed.toLowerCase() === pubkey.toLowerCase()
    ? { status: "verified", address }
    : { status: "mismatch", address };
}

/** Reads a body as text, or returns null once it exceeds the limit. */
async function readLimited(
  response: Response,
  maxBytes: number,
): Promise<string | null> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

async function lookUp(
  address: Nip05Address,
  pubkey: string,
  signal: AbortSignal,
): Promise<Nip05Result> {
  const unavailable = (
    reason: Nip05Unavailable,
    httpStatus?: number,
  ): Nip05Result => ({ status: "unavailable", address, reason, httpStatus });

  let text: string | null;
  try {
    const response = await fetch(nip05Url(address), {
      signal,
      mode: "cors",
      // NIP-05 says redirects MUST be ignored. The browser reports a redirect
      // exactly like a CORS or network failure, so all three are one result.
      redirect: "error",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
    });
    if (!response.ok) return unavailable("http", response.status);
    text = await readLimited(response, NIP05_MAX_BYTES);
  } catch {
    return unavailable("unreachable");
  }

  if (text === null) return unavailable("bad-response");
  try {
    return matchNip05Response(JSON.parse(text), address, pubkey);
  } catch {
    return unavailable("bad-response");
  }
}

/** Emits `checking`, then one final result. Unsubscribing aborts the request. */
export function checkNip05(
  value: unknown,
  pubkey: string,
): Observable<Nip05Result> {
  return new Observable<Nip05Result>((subscriber) => {
    const finish = (result: Nip05Result) => {
      subscriber.next(result);
      subscriber.complete();
    };

    if (value === undefined || value === null)
      return finish({ status: "none" });
    if (typeof value === "string" && value.trim() === "")
      return finish({ status: "none" });
    const address = typeof value === "string" ? parseNip05(value) : null;
    if (!address) return finish({ status: "malformed" });

    subscriber.next({ status: "checking", address });
    const controller = new AbortController();
    const deadline = setTimeout(() => {
      finish({ status: "unavailable", address, reason: "timeout" });
    }, NIP05_TIMEOUT_MS);
    lookUp(address, pubkey, controller.signal).then(finish);

    return () => {
      clearTimeout(deadline);
      controller.abort();
    };
  });
}
