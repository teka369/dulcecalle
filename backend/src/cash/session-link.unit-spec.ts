import { openingBasisFromPrevious } from "./session-link";
import { sessionExpected } from "./carry-rules";

describe("cash session opening basis", () => {
  it("keeps the initial basis unknown when the business has no prior close", () => {
    expect(openingBasisFromPrevious(null)).toEqual({
      openingFloat: 0n,
      openingFloatKnown: false,
      carriedEfectivo: 0n,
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
    ).toEqual({ openingFloat: 80000n, openingFloatKnown: true, carriedEfectivo: 0n });
  });

  it("inherits a calculated expected cash balance after a known assumed close", () => {
    expect(
      openingBasisFromPrevious({
        closeMode: "assumed",
        closingCount: null,
        expectedEfectivo: 46000n,
        openingFloatKnown: true,
      }),
    ).toEqual({ openingFloat: 0n, openingFloatKnown: true, carriedEfectivo: 46000n });
  });

  it("does not turn an assumed close from an unknown base into a known balance", () => {
    expect(
      openingBasisFromPrevious({
        closeMode: "assumed",
        closingCount: null,
        expectedEfectivo: 12000n,
        openingFloatKnown: false,
      }),
    ).toEqual({ openingFloat: 0n, openingFloatKnown: false, carriedEfectivo: 0n });
  });

  it("does not infer a physical balance from an assumed close with no snapshot", () => {
    expect(
      openingBasisFromPrevious({
        closeMode: "assumed",
        closingCount: null,
        expectedEfectivo: null,
        openingFloatKnown: true,
      }),
    ).toEqual({ openingFloat: 0n, openingFloatKnown: false, carriedEfectivo: 0n });
  });

  it("keeps a negative assumed expected amount in carriedEfectivo, not openingFloat", () => {
    expect(
      openingBasisFromPrevious({
        closeMode: "assumed",
        closingCount: null,
        expectedEfectivo: -12000n,
        openingFloatKnown: true,
      }),
    ).toEqual({ openingFloat: 0n, openingFloatKnown: true, carriedEfectivo: -12000n });
  });
});

describe("expected cash with an unknown physical base", () => {
  it("keeps the cash amount unknown while still calculating Nequi independently", () => {
    const expected = sessionExpected({
      sessionId: "session-unknown",
      openingFloat: 0n,
      openingFloatKnown: false,
      carriedEfectivo: 0n,
      moves: [
        { amount: 12000n, direction: "in", method: "Efectivo", sessionId: "session-unknown", pendingForSessionId: null },
        { amount: 7000n, direction: "in", method: "Nequi", sessionId: "session-unknown", pendingForSessionId: null },
      ],
    });

    expect(expected).toEqual({
      efectivo: 12000n,
      efectivoKnown: false,
      nequi: 7000n,
    });
  });

  it("calculates cash normally when the opening base is known", () => {
    const expected = sessionExpected({
      sessionId: "session-known",
      openingFloat: 80000n,
      openingFloatKnown: true,
      carriedEfectivo: 0n,
      moves: [
        { amount: 20000n, direction: "in", method: "Efectivo", sessionId: "session-known", pendingForSessionId: null },
        { amount: 5000n, direction: "out", method: "Efectivo", sessionId: "session-known", pendingForSessionId: null },
        { amount: 10000n, direction: "in", method: "Nequi", sessionId: "session-known", pendingForSessionId: null },
      ],
    });

    expect(expected).toEqual({
      efectivo: 95000n,
      efectivoKnown: true,
      nequi: 10000n,
    });
  });
});
