import { describe, expect, it } from "vitest";
import { formatRand, initials, sentence } from "./format";

describe("format helpers", () => {
  it("formats cents as rand", () => {
    expect(formatRand(12_345)).toBe("R123.45");
  });

  it("formats initials and readable labels", () => {
    expect(initials("Table Five")).toBe("TF");
    expect(sentence("ready_for_collection")).toBe("Ready for collection");
  });
});
