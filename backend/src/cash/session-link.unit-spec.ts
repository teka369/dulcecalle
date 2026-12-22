import { openingBasisFromPrevious } from "./session-link";

describe("cash session opening basis", () => {
  it("keeps the initial basis unknown when the business has no prior close", () => {
    expect(openingBasisFromPrevious(null)).toEqual({
      openingFloat: 0n,
      openingFloatKnown: false,
    });
  });

  it("inherits a physical count even when the previous session began unknown", () => {
    expect(
      openingBasisFromPrevious({
        closeMode: "counted",
        closingCount: 80000n,
        expectedEfectivo: null,
        openingFloatKnown: false,
      }),
    ).toEqual({ openingFloat: 80000n, openingFloatKnown: true });
  });

  it("inherits a calculated expected cash balance after a known assumed close", () => {
    expect(
      openingBasisFromPrevious({
        closeMode: "assumed",
        closingCount: null,
        expectedEfectivo: 46000n,
        openingFloatKnown: true,
      }),
    ).toEqual({ openingFloat: 46000n, openingFloatKnown: true });
  });

  it("does not turn an assumed close from an unknown base into a known balance", () => {
    expect(
      openingBasisFromPrevious({
        closeMode: "assumed",
        closingCount: null,
        expectedEfectivo: 12000n,
        openingFloatKnown: false,
      }),
    ).toEqual({ openingFloat: 0n, openingFloatKnown: false });
  });

  it("does not infer a physical balance from an assumed close with no snapshot", () => {
    expect(
      openingBasisFromPrevious({
        closeMode: "assumed",
        closingCount: null,
        expectedEfectivo: null,
        openingFloatKnown: true,
      }),
    ).toEqual({ openingFloat: 0n, openingFloatKnown: false });
  });
});
