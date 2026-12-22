import { EventStore } from "applesauce-core";
import { describe, expect, it } from "vitest";
import { shortValue } from "../profile-value.ts";
import { supersedeStored } from "../supersede.ts";
import { NOW, PUBKEY, signed } from "./signed-events.ts";

describe("supersedeStored", () => {
  const stored = (event = signed(0, NOW)) => {
    const store = new EventStore();
    store.add(event);
    return (kind: number, identifier: string) =>
      store.getReplaceable(kind, PUBKEY, identifier);
  };
  const template = (
    kind: number,
    created_at: number,
    tags: string[][] = [],
  ) => ({
    kind,
    created_at,
    tags,
    content: "",
  });

  it("dates an edit after a stored event from the same second or the future", () => {
    expect(supersedeStored(template(0, NOW), stored()).created_at).toBe(
      NOW + 1,
    );
    expect(supersedeStored(template(0, NOW - 500), stored()).created_at).toBe(
      NOW + 1,
    );
  });

  it("keeps the date when nothing newer is stored", () => {
    expect(supersedeStored(template(0, NOW + 5), stored()).created_at).toBe(
      NOW + 5,
    );
    expect(supersedeStored(template(3, NOW), stored()).created_at).toBe(NOW);
    expect(supersedeStored(template(5, NOW), stored()).created_at).toBe(NOW);
  });

  it("only compares addressable events with the same identifier", () => {
    const get = stored(signed(30443, NOW, { tags: [["d", "a"]] }));
    const at = (d: string) =>
      supersedeStored(template(30443, NOW, [["d", d]]), get).created_at;
    expect(at("a")).toBe(NOW + 1);
    expect(at("b")).toBe(NOW);
  });
});

describe("shortValue", () => {
  it("shortens long values", () => {
    expect(shortValue("abcdef", 3)).toBe("abc…");
    expect(shortValue({ a: 1 })).toBe('{"a":1}');
    expect(shortValue(null)).toBe("null");
  });

  it("survives values nested too deeply to print", () => {
    const deep = JSON.parse("[".repeat(50_000) + "]".repeat(50_000));
    expect(shortValue(deep)).toBe("…");
  });
});
