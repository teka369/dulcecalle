import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { HISTORY_ACTION_LABEL, historyActionLabel } from "./history-labels";

describe("B2 registration history labels", () => {
  it("labels every action the server writes, in Spanish", () => {
    const src = readFileSync("backend/src/identity/registration.service.ts", "utf8");
    const actions = new Set<string>();
    for (const m of src.matchAll(/action: "([a-z_]+)"/g)) actions.add(m[1]!);
    for (const m of src.matchAll(/action: [\w.]+ \? "([a-z_]+)" : "([a-z_]+)"/g)) {
      actions.add(m[1]!);
      actions.add(m[2]!);
    }
    expect(actions.size).toBeGreaterThanOrEqual(8);
    for (const a of actions) expect(HISTORY_ACTION_LABEL[a], a).toBeTruthy();
  });
  it("never shows the raw code", () => {
    expect(historyActionLabel("email_verified")).toBe("Correo confirmado");
    expect(historyActionLabel("algo_nuevo")).toBe("Otro evento");
  });
});
