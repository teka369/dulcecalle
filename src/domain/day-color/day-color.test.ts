import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DAY_COLOR_COUNT,
  DAY_PALETTE,
  businessDateKey,
  dayChipLabel,
  dayColor,
  dayColorIndex,
  dayGroupLabel,
  daysSinceEpoch,
  dayShort,
} from "./day-color";
import fixture from "./day-color.fixture.json";

const WEEKDAY = ["Do", "Lu", "Ma", "Mi", "Ju", "Vi", "Sá"];
const key = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const DAY = 86_400_000;

function lum(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

describe("B6 day color util", () => {
  it("index = daysSinceEpoch mod 7, epoch Thursday = 0, so a color always falls on the same weekday", () => {
    expect(dayColorIndex("1970-01-01")).toBe(0);
    expect(DAY_COLOR_COUNT).toBe(7);
    for (let i = 0; i < 7 * 60; i++) {
      const k = key(Date.UTC(2026, 0, 1) + i * DAY);
      const wd = WEEKDAY[new Date(k + "T00:00:00Z").getUTCDay()];
      expect(dayShort(k)).toBe(wd);
      expect(dayColor(k).weekday).toBe(new Date(k + "T00:00:00Z").getUTCDay());
    }
    expect([dayColorIndex("2026-12-10"), dayColorIndex("2026-12-13"), dayColorIndex("2026-12-14"), dayColorIndex("2026-12-16")]).toEqual([0, 3, 4, 6]);
  });

  it("consecutive days always differ, over 12 years crossing 1970 and leap years", () => {
    let prev = dayColorIndex("1964-01-01");
    for (let ms = Date.UTC(1964, 0, 2); ms < Date.UTC(2036, 0, 1); ms += DAY) {
      const cur = dayColorIndex(key(ms));
      expect(cur).not.toBe(prev);
      expect(cur).toBe((prev + 1) % 7);
      prev = cur;
    }
  });

  it("is deterministic and accepts a DATE column (Date at UTC midnight)", () => {
    for (const k of ["2026-12-14", "1999-02-28", "1850-06-01"]) {
      expect(dayColorIndex(k)).toBe(dayColorIndex(k));
      expect(dayColorIndex(new Date(k + "T00:00:00Z"))).toBe(dayColorIndex(k));
      expect(dayColorIndex(k + "T05:00:00.000Z")).toBe(dayColorIndex(k));
    }
    expect(() => dayColorIndex("14/12/2026")).toThrow();
  });

  it("dates before 1970 (negative day counts) stay in 0..6 and keep the weekday rule", () => {
    expect(daysSinceEpoch("1969-12-31")).toBe(-1);
    expect(dayColorIndex("1969-12-31")).toBe(6); // miércoles
    expect(dayColorIndex("1969-12-25")).toBe(0); // jueves
    expect(dayColorIndex("1900-01-01")).toBe(4); // lunes
    expect(dayShort("1900-01-01")).toBe("Lu");
    expect(dayColorIndex("1600-02-29")).toBeGreaterThanOrEqual(0);
    expect(dayShort("1600-02-29")).toBe(WEEKDAY[new Date("1600-02-29T00:00:00Z").getUTCDay()]);
  });

  it("time zone edges: the business date comes from the business TZ, not the device", () => {
    // Bogotá is UTC-5: 23:59 on Sunday 13 vs 00:00 on Monday 14.
    expect(businessDateKey(new Date("2026-12-14T04:59:59Z"), "America/Bogota")).toBe("2026-12-13");
    expect(businessDateKey(new Date("2026-12-14T05:00:00Z"), "America/Bogota")).toBe("2026-12-14");
    expect(dayColorIndex(businessDateKey(new Date("2026-12-14T04:59:59Z"), "America/Bogota"))).toBe(3);
    expect(dayColorIndex(businessDateKey(new Date("2026-12-14T05:00:00Z"), "America/Bogota"))).toBe(4);
    // Tokyo is UTC+9.
    expect(businessDateKey(new Date("2026-12-13T14:59:59Z"), "Asia/Tokyo")).toBe("2026-12-13");
    expect(businessDateKey(new Date("2026-12-13T15:00:00Z"), "Asia/Tokyo")).toBe("2026-12-14");
    // Los Angeles is UTC-8 in December.
    expect(businessDateKey(new Date("2026-12-14T07:59:59Z"), "America/Los_Angeles")).toBe("2026-12-13");
    expect(businessDateKey(new Date("2026-12-14T08:00:00Z"), "America/Los_Angeles")).toBe("2026-12-14");
    // Same instant, different business day → different color.
    const instant = new Date("2026-12-14T03:00:00Z");
    expect(dayColorIndex(businessDateKey(instant, "America/Bogota"))).not.toBe(dayColorIndex(businessDateKey(instant, "Asia/Tokyo")));
    // Instants as epoch ms, and before 1970.
    expect(businessDateKey(Date.parse("1969-12-31T23:30:00Z"), "America/Bogota")).toBe("1969-12-31");
    expect(businessDateKey(Date.parse("1970-01-01T04:59:59Z"), "America/Bogota")).toBe("1969-12-31");
    expect(dayColorIndex(businessDateKey(Date.parse("1970-01-01T05:00:00Z"), "America/Bogota"))).toBe(0);
  });

  it("labels: chip «Lu» / «Lu 14» and group header «Lun 14 dic»", () => {
    expect(dayShort("2026-12-14")).toBe("Lu");
    expect(dayChipLabel("2026-12-14")).toBe("Lu 14");
    expect(dayGroupLabel("2026-12-14")).toBe("Lun 14 dic");
    expect(dayGroupLabel("2026-03-01")).toBe("Dom 1 mar");
  });

  it("palette: design §8.1 order and hex (ochre #9E7D1F on Monday), 7 distinct colors", () => {
    expect(DAY_PALETTE.map((c) => c.short)).toEqual(["Ju", "Vi", "Sá", "Do", "Lu", "Ma", "Mi"]);
    expect(DAY_PALETTE.map((c) => c.hex)).toEqual(["#B4572A", "#3F73C8", "#3D8B4F", "#C2467C", "#9E7D1F", "#1E8E8E", "#7A5BC4"]);
    expect(new Set(DAY_PALETTE.map((c) => c.hex)).size).toBe(7);
    DAY_PALETTE.forEach((c, i) => expect(c.index).toBe(i));
  });

  it("palette contrast ≥ 3:1 against the six app backgrounds (light and dark)", () => {
    const bgs = ["#F7F7F5", "#FFFFFF", "#EFEFEC", "#0E1013", "#171A1F", "#20242B"];
    for (const c of DAY_PALETTE) for (const bg of bgs) expect(contrast(c.hex, bg), c.name + " on " + bg).toBeGreaterThanOrEqual(3);
  });

  it("globals.css carries the same 7 colors as CSS variables", () => {
    const css = readFileSync(join(__dirname, "../../app/globals.css"), "utf8");
    for (const c of DAY_PALETTE) expect(css.toLowerCase()).toContain("--day-" + c.index + ": " + c.hex.toLowerCase());
  });

  it("front and back share ONE file: backend/src/shared/day-color.ts is identical", () => {
    const front = readFileSync(join(__dirname, "day-color.ts"), "utf8");
    const back = readFileSync(join(__dirname, "../../../backend/src/shared/day-color.ts"), "utf8");
    expect(back).toBe(front);
  });

  it("matches the shared front/back fixture (same outputs on fixed dates and TZ edges)", () => {
    for (const d of fixture.dates) {
      expect({ date: d.date, index: dayColorIndex(d.date), short: dayShort(d.date), chip: dayChipLabel(d.date), group: dayGroupLabel(d.date), hex: dayColor(d.date).hex }).toEqual(d);
    }
    for (const t of fixture.instants) expect(businessDateKey(new Date(t.at), t.timeZone)).toBe(t.key);
  });
});
