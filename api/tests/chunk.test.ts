import { describe, expect, it } from "vitest";
import { chunkPages } from "../src/chunk.js";

describe("chunkPages", () => {
  it("never crosses a page boundary, so citations keep exact page numbers", () => {
    const chunks = chunkPages([
      { page: 1, text: "Alpha paragraph." },
      { page: 2, text: "Beta paragraph." },
    ]);
    expect(chunks.map((c) => c.page)).toEqual([1, 2]);
    expect(chunks.map((c) => c.idx)).toEqual([0, 1]);
  });

  it("respects the max size", () => {
    const text = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} says something useful.`).join(" ");
    for (const c of chunkPages([{ page: null, text }], 300)) expect(c.content.length).toBeLessThanOrEqual(300);
  });

  it("splits long tables between rows and repeats the header in each piece", () => {
    const rows = Array.from({ length: 40 }, (_, i) => `| item-${i} | ${i * 10} | USD |`);
    const table = ["| Name | Qty | Unit |", ...rows].join("\n");
    const chunks = chunkPages([{ page: 3, text: table }], 300);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.content.startsWith("| Name | Qty | Unit |")).toBe(true);
      expect(c.content.length).toBeLessThanOrEqual(300);
    }
    // No row is cut in half.
    for (const c of chunks) for (const l of c.content.split("\n")) expect(l.endsWith("|")).toBe(true);
  });

  it("hard-splits text with no separators instead of looping or dropping it", () => {
    const chunks = chunkPages([{ page: null, text: "x".repeat(2000) }], 800);
    expect(chunks.map((c) => c.content.length)).toEqual([800, 800, 400]);
  });
});
