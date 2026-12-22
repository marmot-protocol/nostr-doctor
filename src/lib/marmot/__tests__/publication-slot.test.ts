import { describe, expect, it } from "vitest";
import { deriveSuiteSlot } from "../publication-slot.ts";

describe("derived suite slots", () => {
  it("matches the published vector", () => {
    expect(deriveSuiteSlot("11".repeat(32), 0x0020)).toBe(
      "065cc2a7849248d2be4b28e06b083a9806350804eab30a9f928b463851e014a2",
    );
  });
  it("separates suites and refuses noncanonical primary slots", () => {
    expect(deriveSuiteSlot("11".repeat(32), 0x0021)).not.toBe(
      deriveSuiteSlot("11".repeat(32), 0x0020),
    );
    for (const slot of ["", "11", "A1".repeat(32), "11".repeat(33)])
      expect(deriveSuiteSlot(slot, 0x0020)).toBeUndefined();
  });
});
