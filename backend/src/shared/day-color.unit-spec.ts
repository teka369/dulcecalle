import { readFileSync, existsSync } from "fs";
import { join } from "path";
import { businessDateKey, dayColor, dayColorIndex, dayGroupLabel, DAY_PALETTE } from "./day-color";

describe("B6 day color util (backend copy of the shared file)", () => {
  it("same values as the front tests", () => {
    expect(dayColorIndex("1970-01-01")).toBe(0);
    expect(dayColorIndex("1969-12-31")).toBe(6);
    expect(dayColorIndex("1900-01-01")).toBe(4);
    expect(dayColorIndex("2026-12-14")).toBe(4);
    expect(dayColorIndex(new Date("2026-12-14T00:00:00Z"))).toBe(4);
    expect(dayColor("2026-12-14").hex).toBe("#9E7D1F");
    expect(dayGroupLabel("2026-12-14")).toBe("Lun 14 dic");
    expect(DAY_PALETTE).toHaveLength(7);
  });

  it("consecutive days differ across 1970", () => {
    let prev = dayColorIndex("1969-06-01");
    for (let ms = Date.UTC(1969, 5, 2); ms < Date.UTC(1971, 5, 1); ms += 86_400_000) {
      const cur = dayColorIndex(new Date(ms).toISOString().slice(0, 10));
      expect(cur).toBe((prev + 1) % 7);
      prev = cur;
    }
  });

  it("time zone edges", () => {
    expect(businessDateKey(new Date("2026-12-14T04:59:59Z"), "America/Bogota")).toBe("2026-12-13");
    expect(businessDateKey(new Date("2026-12-14T05:00:00Z"), "America/Bogota")).toBe("2026-12-14");
    expect(businessDateKey(new Date("2026-12-13T14:59:59Z"), "Asia/Tokyo")).toBe("2026-12-13");
    expect(businessDateKey(new Date("2026-12-13T15:00:00Z"), "Asia/Tokyo")).toBe("2026-12-14");
  });

  it("is byte-identical to the front file (one util)", () => {
    const frontPath = join(__dirname, "../../../src/domain/day-color/day-color.ts");
    if (!existsSync(frontPath)) return; // backend deployed alone: the front file is not there
    expect(readFileSync(join(__dirname, "day-color.ts"), "utf8")).toBe(readFileSync(frontPath, "utf8"));
  });
});
