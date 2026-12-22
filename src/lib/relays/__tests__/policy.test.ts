import { describe, expect, it } from "vitest";
import { parseRelayLimits } from "../nip11.ts";
import { canonicalRelay, relayPolicy } from "../policy.ts";

describe("relayPolicy", () => {
  it.each([
    ["wss://relay.example.com", "allowed"],
    ["wss://relay.example.com:8443/path", "allowed"],
    ["wss://8.8.8.8", "allowed"],
    ["wss://[2606:4700::1111]", "allowed"],
    ["wss://relay.nostr.band", "retired"],
    ["wss://RELAY.nostr.band./", "retired"],
    ["https://relay.example.com", "invalid"],
    ["relay.example.com", "invalid"],
    ["", "invalid"],
    ["wss:relay.example.com", "invalid"],
    ["wss://user:pass@relay.example.com", "invalid"],
    ["wss://relay.example.com/#part", "invalid"],
    [`wss://relay.example.com/${"a".repeat(512)}`, "invalid"],
    ["ws://relay.example.com", "unsafe"],
    ["wss://localhost:7777", "unsafe"],
    ["wss://abc.onion", "unsafe"],
    ["wss://10.0.0.1", "unsafe"],
    ["wss://172.20.0.1", "unsafe"],
    ["wss://192.168.1.10", "unsafe"],
    ["wss://100.64.0.1", "unsafe"],
    ["wss://0x7f000001", "unsafe"],
    ["wss://[::1]", "unsafe"],
    ["wss://[fd00::1]", "unsafe"],
    ["wss://[::ffff:192.168.0.1]", "unsafe"],
    ["wss://[2001:db8::1]", "unsafe"],
  ])("%s is %s", (url, policy) => expect(relayPolicy(url)).toBe(policy));
});

it("gives one spelling per relay", () => {
  expect(canonicalRelay(" WSS://Relay.Example.com:443/ ")).toBe(
    "wss://relay.example.com",
  );
  expect(canonicalRelay("wss://relay.example.com/inbox")).toBe(
    "wss://relay.example.com/inbox",
  );
  expect(canonicalRelay(" not a url ")).toBe("not a url");
  expect(canonicalRelay("wss:relay.example.com")).toBe("wss:relay.example.com");
});

describe("parseRelayLimits", () => {
  it("uses the smaller size cap and allows for the message wrapper", () => {
    expect(
      parseRelayLimits({
        limitation: { max_message_length: 65_546, max_content_length: 70_000 },
      })?.maxEventBytes,
    ).toBe(65_536);
  });
  it("ignores values of the wrong type instead of guessing", () => {
    expect(
      parseRelayLimits({
        limitation: {
          max_message_length: "10",
          min_pow_difficulty: -1,
          auth_required: "yes",
        },
      }),
    ).toEqual({
      maxEventBytes: undefined,
      minPow: undefined,
      authRequired: false,
      paymentRequired: false,
      restrictedWrites: false,
    });
    expect(parseRelayLimits("<html>")).toBeNull();
  });
});
