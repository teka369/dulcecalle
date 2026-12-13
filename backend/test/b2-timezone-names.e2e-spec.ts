import { canonicalTimezone, isIanaTimezone } from "../src/shared/timezone";

/** BUG-57-3: keep the IANA name the user chose; Intl only validates and fixes capitalization. */
describe("BUG-57-3 timezone names", () => {
  it("keeps current IANA names that Intl would swap for older ones", () => {
    expect(canonicalTimezone("America/Argentina/Buenos_Aires")).toBe("America/Argentina/Buenos_Aires");
    expect(canonicalTimezone("Asia/Kolkata")).toBe("Asia/Kolkata");
    expect(canonicalTimezone("Europe/Kyiv")).toBe("Europe/Kyiv");
  });

  it("fixes capitalization only", () => {
    expect(canonicalTimezone("america/argentina/buenos_aires")).toBe("America/Argentina/Buenos_Aires");
    expect(canonicalTimezone("ASIA/KOLKATA")).toBe("Asia/Kolkata");
    expect(canonicalTimezone("  europe/kyiv ")).toBe("Europe/Kyiv");
    expect(canonicalTimezone("America/bogota")).toBe("America/Bogota");
    expect(canonicalTimezone("utc")).toBe("UTC");
  });

  it("keeps a legacy alias the user chose as typed (no swap either way)", () => {
    expect(canonicalTimezone("Asia/Calcutta")).toBe("Asia/Calcutta");
    expect(canonicalTimezone("Europe/Kiev")).toBe("Europe/Kiev");
  });

  it("rejects offsets, abbreviations and junk (bare tzdata links such as EST included)", () => {
    for (const bad of ["GMT", "Japan", "PST8PDT"]) expect(isIanaTimezone(bad)).toBe(false);
    for (const bad of ["UTC+5", "GMT-5", "EST", "Mars/Olympus", "america/nowhere", "Bogota", ""]) {
      expect({ bad, ok: isIanaTimezone(bad) }).toEqual({ bad, ok: false });
    }
  });
});
