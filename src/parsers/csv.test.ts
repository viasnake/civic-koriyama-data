import { describe, expect, it } from "vitest";
import { parseCsv, parseCsvBuffer } from "./csv";

describe("parseCsv", () => {
  it("preserves headers, quoted values, missing columns and UTF-8 BOM", () => {
    const bytes = new TextEncoder().encode("\uFEFFname,address,notes\r\nLibrary,\"1, Main St\", open \r\nHall,2 Main St\r\n\r\n");
    expect(parseCsvBuffer(bytes.buffer as ArrayBuffer)).toEqual([
      { name: "Library", address: "1, Main St", notes: "open" },
      { name: "Hall", address: "2 Main St" },
    ]);
  });

  it("does not replace the object prototype when a CSV has repeated special headers", () => {
    const [row] = parseCsv("__proto__,name,__proto__,constructor\r\nfirst,Library,second,ordinary\r\n");
    expect(row?.name).toBe("Library");
    expect(Object.getPrototypeOf(row)).toBe(Object.prototype);
    expect(Object.prototype).not.toHaveProperty("first");
    expect(Object.prototype).not.toHaveProperty("second");
  });
});
