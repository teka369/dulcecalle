import { createHash } from "crypto";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import * as back from "./day-color";

/**
 * B6 — one util, two copies (the backend deploys from backend/ alone). This spec runs in
 * CI's "Full backend suite" job (npm test) with the whole repo checked out, and FAILS when:
 *  - the front file is missing or not byte-identical (sha256) to this copy;
 *  - either copy disagrees with the shared fixture (src/domain/day-color/day-color.fixture.json).
 */
const FRONT = join(__dirname, "../../../src/domain/day-color/day-color.ts");
const FIXTURE = join(__dirname, "../../../src/domain/day-color/day-color.fixture.json");
const sha = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");

type Fixture = {
  dates: { date: string; index: number; short: string; chip: string; group: string; hex: string }[];
  instants: { at: string; timeZone: string; key: string }[];
};

describe("B6 day color util — front/back sync", () => {
  it("front copy and shared fixture exist (repo checkout)", () => {
    expect(existsSync(FRONT)).toBe(true);
    expect(existsSync(FIXTURE)).toBe(true);
  });

  it("both copies are byte-identical (sha256)", () => {
    expect(sha(join(__dirname, "day-color.ts"))).toBe(sha(FRONT));
  });

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const front = require(FRONT) as typeof back;
  const fx = JSON.parse(readFileSync(FIXTURE, "utf8")) as Fixture;

  it("fixture is not trivially empty", () => {
    expect(fx.dates.length).toBeGreaterThanOrEqual(20);
    expect(fx.instants.length).toBeGreaterThanOrEqual(8);
  });

  for (const [name, impl] of [["backend", back], ["front", front]] as const) {
    it(name + " copy matches the shared fixture (dates)", () => {
      for (const d of fx.dates) {
        expect({
          date: d.date,
          index: impl.dayColorIndex(d.date),
          short: impl.dayShort(d.date),
          chip: impl.dayChipLabel(d.date),
          group: impl.dayGroupLabel(d.date),
          hex: impl.dayColor(d.date).hex,
        }).toEqual(d);
      }
    });
    it(name + " copy matches the shared fixture (time zone edges)", () => {
      for (const t of fx.instants) expect(impl.businessDateKey(new Date(t.at), t.timeZone)).toBe(t.key);
    });
  }

  it("consecutive days differ across 1970", () => {
    let prev = back.dayColorIndex("1969-06-01");
    for (let ms = Date.UTC(1969, 5, 2); ms < Date.UTC(1971, 5, 1); ms += 86_400_000) {
      const cur = back.dayColorIndex(new Date(ms).toISOString().slice(0, 10));
      expect(cur).toBe((prev + 1) % 7);
      prev = cur;
    }
  });
});
